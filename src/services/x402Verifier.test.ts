import { createHash } from "node:crypto";
import {
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { TESTNET_PASSPHRASE, XLM_SAC_TESTNET } from "@/adapters/constants";
import * as stellarRpc from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import { makeMockVaultState } from "@/domain/testFixtures";
import { HttpGuardError } from "./rateLimiter";
import { generateAndVerifyRecoveryBundle } from "./sandboxClient";
import { formatVoucherMessage, processX402ComputeRequest } from "./x402Verifier";

const GATEWAY_MERCHANT = deployment.showcaseLanes[2].recipients[0];

function buildFastPayEnvelope(params: {
  laneId?: bigint;
  to?: string;
  amount?: bigint;
  extraOp?: boolean;
  metaBytes?: Buffer;
}) {
  const source = Keypair.random();
  const acct = {
    accountId: () => source.publicKey(),
    sequenceNumber: () => "10",
    incrementSequenceNumber: () => {},
  };
  const builder = new TransactionBuilder(acct, {
    fee: "100000",
    networkPassphrase: TESTNET_PASSPHRASE,
  }).addOperation(
    new Contract(deployment.showcaseVaultId).call(
      "delegate_fast_transfer",
      nativeToScVal(params.laneId ?? 103n, { type: "u64" }),
      new Address(XLM_SAC_TESTNET).toScVal(),
      new Address(params.to ?? GATEWAY_MERCHANT).toScVal(),
      nativeToScVal(params.amount ?? 20_000_000n, { type: "i128" }),
      xdr.ScVal.scvBytes(params.metaBytes ?? Buffer.alloc(32, 7)),
    ),
  );
  if (params.extraOp) {
    builder.addOperation(
      Operation.payment({
        destination: GATEWAY_MERCHANT,
        asset: Asset.native(),
        amount: "1",
      }),
    );
  }
  return builder.setTimeout(30).build().toEnvelope();
}

describe("x402Verifier live HTTP 402 payment gateway ([MINOR-6] + Red-Team #5)", () => {
  it("issues a server-pinned HTTP 402 challenge header and JSON terms", async () => {
    const res = await processX402ComputeRequest({}, null);
    expect(res.status).toBe(402);
    expect(res.headerValue).toBe(
      `stellar:testnet/${deployment.showcaseVaultId}/lane:103/XLM:2.0`,
    );
    expect(res.payload.recipient).toBe(GATEWAY_MERCHANT);
    expect(res.payload.amountStroops).toBe("20000000");
  });

  it("rejects unauthorized non-contract vaultId, malformed txHash, recipient override, and non-103 lanes", async () => {
    await expect(
      processX402ComputeRequest({ vaultId: "CINVALIDVAULTID" }, null),
    ).rejects.toMatchObject({ status: 403 } satisfies Partial<HttpGuardError>);

    await expect(
      processX402ComputeRequest({ txHash: "not-a-valid-hash" }, null),
    ).rejects.toMatchObject({ status: 400 } satisfies Partial<HttpGuardError>);

    await expect(
      processX402ComputeRequest({ recipient: Keypair.random().publicKey() }, null),
    ).rejects.toMatchObject({ status: 403 } satisfies Partial<HttpGuardError>);

    await expect(
      processX402ComputeRequest({ laneId: 101 }, null),
    ).rejects.toMatchObject({ status: 403 } satisfies Partial<HttpGuardError>);
  });

  it("enforces paidTo == server merchant, lane == 103, 1 operation, and 720-ledger freshness ([HIGH-1])", async () => {
    const spy = vi.spyOn(stellarRpc, "getRpcServer");
    try {
      spy.mockReturnValue({
        getTransaction: vi.fn().mockResolvedValue({
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          ledger: 4999,
          envelopeXdr: buildFastPayEnvelope({ to: Keypair.random().publicKey() }),
        }),
        getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5000 }),
      } as unknown as rpc.Server);
      await expect(processX402ComputeRequest({}, "1".repeat(64))).rejects.toMatchObject({ status: 402 });

      spy.mockReturnValue({
        getTransaction: vi.fn().mockResolvedValue({
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          ledger: 4999,
          envelopeXdr: buildFastPayEnvelope({ laneId: 101n }),
        }),
        getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5000 }),
      } as unknown as rpc.Server);
      await expect(processX402ComputeRequest({}, "2".repeat(64))).rejects.toMatchObject({ status: 402 });

      spy.mockReturnValue({
        getTransaction: vi.fn().mockResolvedValue({
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          ledger: 4200,
          envelopeXdr: buildFastPayEnvelope({}),
        }),
        getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5000 }),
      } as unknown as rpc.Server);
      await expect(processX402ComputeRequest({}, "3".repeat(64))).rejects.toMatchObject({ status: 402 });

      spy.mockReturnValue({
        getTransaction: vi.fn().mockResolvedValue({
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          ledger: 4999,
          envelopeXdr: buildFastPayEnvelope({ extraOp: true }),
        }),
        getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5000 }),
      } as unknown as rpc.Server);
      await expect(processX402ComputeRequest({}, "4".repeat(64))).rejects.toMatchObject({ status: 400 });
    } finally {
      spy.mockRestore();
    }
  });

  it("blocks both sequential replay and concurrent parallel TOCTOU replay ([MEDIUM-1])", async () => {
    let releaseRpc!: () => void;
    const gate = new Promise<void>((r) => {
      releaseRpc = r;
    });
    const spy = vi.spyOn(stellarRpc, "getRpcServer").mockReturnValue({
      getTransaction: vi.fn().mockImplementation(async () => {
        await gate;
        return {
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          ledger: 4999,
          envelopeXdr: buildFastPayEnvelope({}),
        };
      }),
      getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5000 }),
    } as unknown as rpc.Server);

    const hashLower = "c".repeat(64);
    const hashUpper = "C".repeat(64);
    try {
      const p1 = processX402ComputeRequest({}, hashLower);
      const p2 = processX402ComputeRequest({}, hashUpper);
      releaseRpc();

      const results = await Promise.allSettled([p1, p2]);
      const okCount = results.filter((r) => r.status === "fulfilled").length;
      const conflictCount = results.filter(
        (r) => r.status === "rejected" && (r.reason as HttpGuardError)?.status === 409,
      ).length;
      expect(okCount).toBe(1);
      expect(conflictCount).toBe(1);

      await expect(processX402ComputeRequest({}, hashLower)).rejects.toMatchObject({ status: 409 });
    } finally {
      spy.mockRestore();
    }
  });

  it("cryptographically binds metadata_hash to issued challengeToken ([IMP-6])", async () => {
    const ch = await processX402ComputeRequest({}, null);
    const token = String(ch.payload.challengeToken);
    const reqMeta = Buffer.from(String(ch.payload.requiredMetaHashHex), "hex");

    const spy = vi.spyOn(stellarRpc, "getRpcServer");
    try {
      spy.mockReturnValue({
        getTransaction: vi.fn().mockResolvedValue({
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          ledger: 5000,
          envelopeXdr: buildFastPayEnvelope({}),
        }),
        getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5005 }),
      } as unknown as rpc.Server);
      await expect(processX402ComputeRequest({ challengeToken: token }, "d".repeat(64))).rejects.toMatchObject({ status: 402 });

      spy.mockReturnValue({
        getTransaction: vi.fn().mockResolvedValue({
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          ledger: 5000,
          envelopeXdr: buildFastPayEnvelope({ metaBytes: reqMeta }),
        }),
        getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5005 }),
      } as unknown as rpc.Server);
      const ok = await processX402ComputeRequest({ challengeToken: token }, "e".repeat(64));
      expect(ok.status).toBe(200);
    } finally {
      spy.mockRestore();
    }
  });

  it("supports V7 Prepaid Signed Voucher Channels at <0.5ms per call with monotonic replay/overspend/close guards", async () => {
    const agentKp = Keypair.random();
    const fundingHash = "f".repeat(64);
    const spy = vi.spyOn(stellarRpc, "getRpcServer").mockReturnValue({
      getTransaction: vi.fn().mockResolvedValue({
        status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 5000, envelopeXdr: buildFastPayEnvelope({ amount: 100_000_000n }),
      }),
      getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5005 }),
    } as unknown as rpc.Server);
    let channelId = "";
    try {
      const openRes = await processX402ComputeRequest({ mode: "open_channel", agentPublicKey: agentKp.publicKey() }, fundingHash);
      expect(openRes.status).toBe(200);
      channelId = String(openRes.payload.channelId);
      // Duplicate funding TX reuse rejected cleanly
      await expect(processX402ComputeRequest({ mode: "open_channel", agentPublicKey: agentKp.publicKey() }, fundingHash)).rejects.toMatchObject({ status: 409 });
    } finally {
      spy.mockRestore();
    }

    const exp = Date.now() + 60_000;
    const signV = (cumStroops: bigint, nonce: number, expiry = exp, kp = agentKp) => {
      const msg = formatVoucherMessage({ channelId, vaultId: deployment.showcaseVaultId, laneId: 103, merchant: GATEWAY_MERCHANT, cumulativeAmountStroops: cumStroops, nonce, expiryUnixMs: expiry });
      return Buffer.from(kp.sign(Buffer.from(msg, "utf8"))).toString("hex");
    };

    // Execute 50 rapid micro-vouchers off-chain; verify median latency is < 0.5ms (>10,000x faster than L1)!
    const latencies: number[] = [];
    for (let n = 1; n <= 50; n++) {
      const cum = BigInt(n) * 1_000_000n;
      const r = await processX402ComputeRequest({
        mode: "voucher", channelId, cumulativeAmountStroops: cum.toString(), nonce: n, expiryUnixMs: exp, signatureHex: signV(cum, n),
      });
      expect(r.status).toBe(200);
      latencies.push((r.payload.receipt as { verifyMs: number }).verifyMs);
    }
    const medianMs = [...latencies].sort((a, b) => a - b)[25];
    expect(medianMs).toBeLessThan(0.5);

    // Replay nonce 50 -> 409, tampered key -> 403, overspend > 100M -> 402, expired -> 402
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "51000000", nonce: 50, expiryUnixMs: exp, signatureHex: signV(51_000_000n, 50) })).rejects.toMatchObject({ status: 409 });
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "51000000", nonce: 51, expiryUnixMs: exp, signatureHex: signV(51_000_000n, 51, exp, Keypair.random()) })).rejects.toMatchObject({ status: 403 });
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "102000000", nonce: 51, expiryUnixMs: exp, signatureHex: signV(102_000_000n, 51) })).rejects.toMatchObject({ status: 402 });
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "51000000", nonce: 51, expiryUnixMs: Date.now() - 10, signatureHex: signV(51_000_000n, 51, Date.now() - 10) })).rejects.toMatchObject({ status: 402 });

    // Close channel -> any subsequent voucher rejected cleanly (410)
    const closed = await processX402ComputeRequest({ mode: "close_channel", channelId });
    expect(closed.status).toBe(200);
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "51000000", nonce: 51, expiryUnixMs: exp, signatureHex: signV(51_000_000n, 51) })).rejects.toMatchObject({ status: 410 });
  });
});

describe("Showcase Recovery Kit ML-DSA-65 public key linkage ([MINOR-6])", () => {
  it("populates 1952-byte showcasePqPublicKeyHex so Showcase pqHashMatched is true with zero secrets", async () => {
    const pkBytes = Buffer.from(deployment.showcasePqPublicKeyHex, "hex");
    expect(pkBytes.length).toBe(1952);
    const pkHashHex = createHash("sha256").update(pkBytes).digest("hex");
    const base = makeMockVaultState({ vaultId: deployment.showcaseVaultId, isShowcase: true });
    const res = await generateAndVerifyRecoveryBundle(
      { ...base, config: { ...base.config, cfoPqPkHashHex: pkHashHex } },
      null,
    );
    expect(res.bundle.cfoPqPublicKeyHex).toBe(deployment.showcasePqPublicKeyHex);
    expect(res.bundle.sandboxTestnetPqSecretHex).toBeNull();
    expect(res.verification.ok).toBe(true);
    expect(res.verification.checksumOk).toBe(true);
    expect(res.verification.pqHashMatched).toBe(true);
    expect(res.verification.selfSignVerified).toBe(false);
  });
});
