import { createHash } from "node:crypto";
import {
  Address,
  Contract,
  Keypair,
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
import { processX402ComputeRequest } from "./x402Verifier";

describe("x402Verifier live HTTP 402 payment gateway ([MINOR-6])", () => {
  it("issues an HTTP 402 challenge header and JSON terms when txHash is absent", async () => {
    const res = await processX402ComputeRequest({}, null);
    expect(res.status).toBe(402);
    expect(res.headerValue).toBe(
      `stellar:testnet/${deployment.showcaseVaultId}/lane:103/XLM:2.0`,
    );
    expect(res.payload.protocol).toBe("x402-stellar-soroban-v1");
    expect(res.payload.amountStroops).toBe("20000000");
    expect(res.payload.verifyEndpoint).toBe("/api/x402/compute");
  });

  it("rejects unauthorized non-contract vaultId with HTTP 403", async () => {
    await expect(
      processX402ComputeRequest({ vaultId: "CINVALIDVAULTID" }, null),
    ).rejects.toMatchObject({ status: 403 } satisfies Partial<HttpGuardError>);
  });

  it("rejects malformed settlement transaction hashes with HTTP 400", async () => {
    await expect(
      processX402ComputeRequest({ txHash: "not-a-valid-hash" }, null),
    ).rejects.toMatchObject({ status: 400 } satisfies Partial<HttpGuardError>);
  });

  it("verifies a real delegate_fast_transfer XDR envelope and blocks replay ([MINOR-6])", async () => {
    const recipient = deployment.showcaseLanes[2].recipients[0];
    const source = Keypair.random();
    const acct = {
      accountId: () => source.publicKey(),
      sequenceNumber: () => "10",
      incrementSequenceNumber: () => {},
    };
    const tx = new TransactionBuilder(acct, {
      fee: "100000",
      networkPassphrase: TESTNET_PASSPHRASE,
    })
      .addOperation(
        new Contract(deployment.showcaseVaultId).call(
          "delegate_fast_transfer",
          nativeToScVal(103n, { type: "u64" }),
          new Address(XLM_SAC_TESTNET).toScVal(),
          new Address(recipient).toScVal(),
          nativeToScVal(20_000_000n, { type: "i128" }),
          xdr.ScVal.scvBytes(Buffer.alloc(32, 7)),
        ),
      )
      .setTimeout(30)
      .build();

    const spy = vi.spyOn(stellarRpc, "getRpcServer").mockReturnValue({
      getTransaction: vi.fn().mockResolvedValue({
        status: rpc.Api.GetTransactionStatus.SUCCESS,
        ledger: 4999,
        envelopeXdr: tx.toEnvelope(),
      }),
    } as unknown as rpc.Server);

    const txHash = "a".repeat(64);
    try {
      const ok = await processX402ComputeRequest({ laneId: 103, assetCode: "XLM" }, txHash);
      expect(ok.status).toBe(200);
      expect(ok.headerValue).toBe(`x402-verified:${txHash}`);
      expect(ok.payload.verifiedOnChain).toBe(true);
      expect(ok.payload.computeUnitsGranted).toBe(12_000);

      await expect(
        processX402ComputeRequest({ laneId: 103, assetCode: "XLM" }, txHash),
      ).rejects.toMatchObject({ status: 409 } satisfies Partial<HttpGuardError>);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Showcase Recovery Kit ML-DSA-65 public key linkage ([MINOR-6])", () => {
  it("populates 1952-byte showcasePqPublicKeyHex so Showcase pqHashMatched is true with zero secrets", async () => {
    const pkBytes = Buffer.from(deployment.showcasePqPublicKeyHex, "hex");
    expect(pkBytes.length).toBe(1952);
    const pkHashHex = createHash("sha256").update(pkBytes).digest("hex");

    const base = makeMockVaultState({
      vaultId: deployment.showcaseVaultId,
      isShowcase: true,
    });
    const showcaseVault = {
      ...base,
      config: { ...base.config, cfoPqPkHashHex: pkHashHex },
    };

    const res = await generateAndVerifyRecoveryBundle(showcaseVault, null);
    expect(res.bundle.cfoPqPublicKeyHex).toBe(deployment.showcasePqPublicKeyHex);
    expect(res.bundle.sandboxTestnetPqSecretHex).toBeNull();
    expect(res.verification.ok).toBe(true);
    expect(res.verification.checksumOk).toBe(true);
    expect(res.verification.pqHashMatched).toBe(true);
    expect(res.verification.selfSignVerified).toBe(false);
  });
});
