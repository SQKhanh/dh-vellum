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
import {
  formatCloseChannelMessage, formatOpenChannelMessage, formatOpenChannelMetaHex,
  formatVoucherMessage, processX402ComputeRequest,
} from "./x402Verifier";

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

const mockRpc = (ledger: number, env: xdr.TransactionEnvelope, seq = 5000) =>
  vi.spyOn(stellarRpc, "getRpcServer").mockReturnValue({
    getTransaction: vi.fn().mockResolvedValue({ status: rpc.Api.GetTransactionStatus.SUCCESS, ledger, envelopeXdr: env }),
    getLatestLedger: vi.fn().mockResolvedValue({ sequence: seq }),
  } as unknown as rpc.Server);

describe("x402Verifier live HTTP 402 payment gateway ([MINOR-6] + Red-Team #5 & #6)", () => {
  it("issues a server-pinned HTTP 402 challenge header and JSON terms", async () => {
    const res = await processX402ComputeRequest({}, null);
    expect(res.status).toBe(402);
    expect(res.headerValue).toBe(`stellar:testnet/${deployment.showcaseVaultId}/lane:103/XLM:2.0`);
    expect(res.payload.recipient).toBe(GATEWAY_MERCHANT);
    expect(res.payload.amountStroops).toBe("20000000");
  });

  it("rejects unauthorized vaultId, malformed txHash, recipient override, and non-103 lanes", async () => {
    await expect(processX402ComputeRequest({ vaultId: "CINVALIDVAULTID" }, null)).rejects.toMatchObject({ status: 403 });
    await expect(processX402ComputeRequest({ txHash: "not-a-valid-hash" }, null)).rejects.toMatchObject({ status: 400 });
    await expect(processX402ComputeRequest({ recipient: Keypair.random().publicKey() }, null)).rejects.toMatchObject({ status: 403 });
    await expect(processX402ComputeRequest({ laneId: 101 }, null)).rejects.toMatchObject({ status: 403 });
  });

  it("enforces paidTo == server merchant, lane == 103, 1 operation, and freshness", async () => {
    for (const [h, env, ledger, status] of [
      ["1".repeat(64), buildFastPayEnvelope({ to: Keypair.random().publicKey() }), 4999, 402],
      ["2".repeat(64), buildFastPayEnvelope({ laneId: 101n }), 4999, 402],
      ["3".repeat(64), buildFastPayEnvelope({}), 4200, 402],
      ["4".repeat(64), buildFastPayEnvelope({ extraOp: true }), 4999, 400],
    ] as const) {
      const spy = mockRpc(ledger, env);
      try { await expect(processX402ComputeRequest({}, h)).rejects.toMatchObject({ status }); } finally { spy.mockRestore(); }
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

  it("blocks open_channel front-run hijacking ([HIGH-1]), 1-stroop micro-vouchers ([HIGH-2]), bad BigInt/NaN ([MEDIUM-1]), & unsigned close ([LOW-1])", async () => {
    const [agentKp, attackerKp] = [Keypair.random(), Keypair.random()];
    const signOpen = (tok: string, kp = agentKp) => Buffer.from(kp.sign(Buffer.from(formatOpenChannelMessage({ challengeToken: tok, vaultId: deployment.showcaseVaultId, agentPublicKey: kp.publicKey() }), "utf8"))).toString("hex");
    const signClose = (channelId: string, nonce: number, expiry: number, kp = agentKp) =>
      Buffer.from(kp.sign(Buffer.from(formatCloseChannelMessage({ channelId, nonce, expiryUnixMs: expiry }), "utf8"))).toString("hex");

    const ch = await processX402ComputeRequest({}, null);
    const chTok = String(ch.payload.challengeToken);
    const boundMeta = Buffer.from(formatOpenChannelMetaHex(chTok, agentKp.publicKey()), "hex");
    const fundingHash = "f".repeat(64);
    const stealHash = "0".repeat(64);

    const spy = vi.spyOn(stellarRpc, "getRpcServer").mockReturnValue({
      getTransaction: vi.fn().mockResolvedValue({
        status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 5000, envelopeXdr: buildFastPayEnvelope({ amount: 100_000_000n, metaBytes: boundMeta }),
      }),
      getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5005 }),
    } as unknown as rpc.Server);
    let channelId = "";
    try {
      // Missing challengeToken or signature -> 400
      await expect(processX402ComputeRequest({ mode: "open_channel", agentPublicKey: agentKp.publicKey() }, stealHash)).rejects.toMatchObject({ status: 400 });
      // Attacker attempting to front-run public funding TX using attackerKp -> 402 metadata mismatch!
      await expect(processX402ComputeRequest({ mode: "open_channel", agentPublicKey: attackerKp.publicKey(), challengeToken: chTok, signatureHex: signOpen(chTok, attackerKp) }, stealHash)).rejects.toMatchObject({ status: 402 });
      // Tampered open signature -> 403!
      await expect(processX402ComputeRequest({ mode: "open_channel", agentPublicKey: agentKp.publicKey(), challengeToken: chTok, signatureHex: signOpen(chTok, attackerKp) }, fundingHash)).rejects.toMatchObject({ status: 403 });

      // Valid bound open_channel -> 200
      const openRes = await processX402ComputeRequest({ mode: "open_channel", agentPublicKey: agentKp.publicKey(), challengeToken: chTok, signatureHex: signOpen(chTok, agentKp) }, fundingHash);
      expect(openRes.status).toBe(200);
      channelId = String(openRes.payload.channelId);
      // Duplicate funding TX reuse -> 409
      await expect(processX402ComputeRequest({ mode: "open_channel", agentPublicKey: agentKp.publicKey(), challengeToken: chTok, signatureHex: signOpen(chTok, agentKp) }, fundingHash)).rejects.toMatchObject({ status: 409 });
    } finally {
      spy.mockRestore();
    }

    const exp = Date.now() + 60_000;
    const signV = (cumStroops: bigint, nonce: number, expiry = exp, kp = agentKp) => {
      const msg = formatVoucherMessage({ channelId, vaultId: deployment.showcaseVaultId, laneId: 103, merchant: GATEWAY_MERCHANT, cumulativeAmountStroops: cumStroops, nonce, expiryUnixMs: expiry });
      return Buffer.from(kp.sign(Buffer.from(msg, "utf8"))).toString("hex");
    };

    // [MEDIUM-1] Bad BigInt / hex 0x10 / negative / NaN expiry MUST reject cleanly with HTTP 400 (never 500 or coercion!)
    for (const badCum of ["not-a-bigint", "0x10", "-100", "0", "1.5"]) {
      await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: badCum, nonce: 1, expiryUnixMs: exp, signatureHex: signV(1_000_000n, 1) })).rejects.toMatchObject({ status: 400 });
    }
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "1000000", nonce: 1, expiryUnixMs: Number.NaN, signatureHex: signV(1_000_000n, 1) })).rejects.toMatchObject({ status: 400 });

    // [HIGH-2] 1-stroop micro-voucher amplification (< 1_000_000n XLM floor) MUST reject cleanly (402)!
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "1", nonce: 1, expiryUnixMs: exp, signatureHex: signV(1n, 1) })).rejects.toMatchObject({ status: 402 });

    // Execute 50 rapid floor-compliant micro-vouchers off-chain; verify median latency stays < 0.5ms!
    const latencies: number[] = [];
    for (let n = 1; n <= 50; n++) {
      const cum = BigInt(n) * 1_000_000n;
      const r = await processX402ComputeRequest({
        mode: "voucher", channelId, cumulativeAmountStroops: cum.toString(), nonce: n, expiryUnixMs: exp, signatureHex: signV(cum, n),
      });
      expect(r.status).toBe(200);
      latencies.push((r.payload.receipt as { verifyMs: number }).verifyMs);
    }
    expect([...latencies].sort((a, b) => a - b)[25]).toBeLessThan(0.5);

    // Replay nonce 50 -> 409, tampered key -> 403, overspend > 100M -> 402, expired -> 402
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "51000000", nonce: 50, expiryUnixMs: exp, signatureHex: signV(51_000_000n, 50) })).rejects.toMatchObject({ status: 409 });
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "51000000", nonce: 51, expiryUnixMs: exp, signatureHex: signV(51_000_000n, 51, exp, Keypair.random()) })).rejects.toMatchObject({ status: 403 });
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "102000000", nonce: 51, expiryUnixMs: exp, signatureHex: signV(102_000_000n, 51) })).rejects.toMatchObject({ status: 402 });
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "51000000", nonce: 51, expiryUnixMs: Date.now() - 10, signatureHex: signV(51_000_000n, 51, Date.now() - 10) })).rejects.toMatchObject({ status: 402 });

    // [LOW-1] Close channel requires agent Ed25519 signature + nonce > lastNonce
    await expect(processX402ComputeRequest({ mode: "close_channel", channelId })).rejects.toMatchObject({ status: 400 });
    await expect(processX402ComputeRequest({ mode: "close_channel", channelId, nonce: 51, expiryUnixMs: exp, signatureHex: signClose(channelId, 51, exp, attackerKp) })).rejects.toMatchObject({ status: 403 });
    await expect(processX402ComputeRequest({ mode: "close_channel", channelId, nonce: 50, expiryUnixMs: exp, signatureHex: signClose(channelId, 50, exp) })).rejects.toMatchObject({ status: 409 });
    const closed = await processX402ComputeRequest({ mode: "close_channel", channelId, nonce: 51, expiryUnixMs: exp, signatureHex: signClose(channelId, 51, exp) });
    expect(closed.status).toBe(200);
    await expect(processX402ComputeRequest({ mode: "voucher", channelId, cumulativeAmountStroops: "51000000", nonce: 52, expiryUnixMs: exp, signatureHex: signV(51_000_000n, 52) })).rejects.toMatchObject({ status: 404 });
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
