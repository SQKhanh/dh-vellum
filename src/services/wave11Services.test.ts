import { createHash } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
import { bytesToHex, generateMlDsa65Bundle, sha256Bytes, signMlDsa65Digest } from "@/adapters/crypto";
import type { CryptographicReceiptView } from "@/adapters/horizonHistory";
import { clearEventsWatermarkCache, fetchEventsClamped } from "@/adapters/stellarRpc";
import { buildApprovalPreimage } from "@/adapters/xdrCodec";
import { parseColdApprovalPacketStrict } from "@/domain/coldApprovalPacket";
import { buildBatchAllocationCertificatePayload } from "@/domain/receiptCertificate";
import { makeMockVaultState } from "@/domain/testFixtures";
import { canonicalJsonStringify } from "@/domain/workspaceBundle";
import { verifyColdApprovalPacket } from "./coldApprovalRelay";
import { signBatchAllocationCertificate } from "./receiptService";
import { depositorCtx } from "./txBuilder";

describe("Wave 11A Services & Adapters Security + Law 1/3/4 Verification", () => {
  it("HB-8: Incremental 7d event watermark cache executes 0 redundant RPCs at equal ledger & strictly 1 delta RPC on advance", async () => {
    clearEventsWatermarkCache();
    let getEventsCalls = 0;
    const mockSrv = {
      getEvents: vi.fn(async (req: { startLedger: number; endLedger: number }) => {
        getEventsCalls += 1;
        return { events: [{ id: `e-${req.endLedger}`, ledger: req.endLedger }] };
      }),
    } as never;
    const r1 = await fetchEventsClamped(["C" + "A".repeat(55)], 1000, 121_000, 120_000, "testnet", mockSrv);
    const callsCold = getEventsCalls;
    expect(callsCold).toBeGreaterThan(1);
    const rSame = await fetchEventsClamped(["C" + "A".repeat(55)], 1000, 121_000, 120_000, "testnet", mockSrv);
    expect(getEventsCalls).toBe(callsCold);
    expect(rSame.length).toBe(r1.length);
    const rDelta = await fetchEventsClamped(["C" + "A".repeat(55)], 1000, 121_050, 120_000, "testnet", mockSrv);
    expect(getEventsCalls).toBe(callsCold + 1);
    expect(rDelta.length).toBe(r1.length + 1);
  });

  it("HB-15 & IMP-18: enforces u32 approval bounds and blocks bit-flipped/expired/revoked/polluted ML-DSA-65 cold packets", async () => {
    const pq = await generateMlDsa65Bundle();
    const v = makeMockVaultState();
    await expect(buildApprovalPreimage(v.vaultId, 1, 0, TESTNET_PASSPHRASE)).rejects.toThrow(/expiryLedger/);
    await expect(buildApprovalPreimage(v.vaultId, 1, 0x1_0000_0000, TESTNET_PASSPHRASE)).rejects.toThrow(/expiryLedger/);

    v.config = { ...v.config, cfoPqPkHashHex: pq.pkHashHex };
    v.cfoSigners = [{ signerHashHex: pq.pkHashHex, kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null }];
    v.disbursements = [{
      id: 2, proposer: v.config.proposer,
      items: [{ laneId: 101, assetCode: "XLM", assetAddress: v.config.xlmSac, to: v.config.auditor, amountStroops: "100000000" }],
      manifestHashHex: "ab".repeat(32), totalUsdCents: 1200, createdTs: 1, executableAfterTs: 2, expiresAtTs: 99, status: "Pending", approvalWeight: 0, pqApproved: false, approvalKind: null,
    }];
    const pre = await buildApprovalPreimage(v.vaultId, 2, 6000, TESTNET_PASSPHRASE);
    const sigHex = bytesToHex(signMlDsa65Digest(await sha256Bytes(pre), pq.secretKeyHex));
    const basePkt = {
      schema: "vellum.cold-approval.v1" as const, network: "testnet" as const, vaultId: v.vaultId,
      disbursementId: 2, manifestHashHex: v.disbursements[0].manifestHashHex, expiryLedger: 6000,
      pqPublicKeyHex: pq.publicKeyHex, pqPkHashHex: pq.pkHashHex, pqSignatureHex: sigHex,
    };
    expect((await verifyColdApprovalPacket(JSON.stringify(basePkt), { vault: v, disb: v.disbursements[0], network: "testnet" })).disbursementId).toBe(2);

    const deepProto = JSON.stringify(basePkt).slice(0, -1) + `,"x":{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":{"constructor":{}}}}}}}}}}}`;
    expect(() => parseColdApprovalPacketStrict(deepProto)).toThrow(/unsafe/i);

    const revokedVault = { ...v, cfoSigners: [{ ...v.cfoSigners[0], active: false }] };
    await expect(verifyColdApprovalPacket(JSON.stringify(basePkt), { vault: revokedVault, disb: v.disbursements[0], network: "testnet" })).rejects.toThrow(/active CFO/i);

    const flipHex = (s: string, pos: number) => s.slice(0, pos) + (s[pos] === "0" ? "1" : "0") + s.slice(pos + 1);
    for (const pos of [0, 100, 3200, 6617]) {
      const badSig = { ...basePkt, pqSignatureHex: flipHex(sigHex, pos) };
      await expect(verifyColdApprovalPacket(JSON.stringify(badSig), { vault: v, disb: v.disbursements[0], network: "testnet" })).rejects.toThrow(/Invalid FIPS 204/i);
    }
    await expect(verifyColdApprovalPacket(JSON.stringify({ ...basePkt, expiryLedger: v.ledger.sequence }), { vault: v, disb: v.disbursements[0], network: "testnet" })).rejects.toThrow(/expired/i);
  });

  it("[MINOR-R14-2]: signBatchAllocationCertificate commits key-sorted canonical JSON SHA-256 digest", async () => {
    const receipt: CryptographicReceiptView = {
      txHash: "f".repeat(64), network: "testnet", successful: true, ledger: 6294000,
      createdAtIso: "2026-12-17T00:00:00Z", sourceAccount: "G" + "S".repeat(55), feeChargedStroops: "2000",
      memo: null, operations: [],
      transferItems: [
        { index: 0, assetCode: "XLM", from: "C" + "A".repeat(55), to: "G" + "1".repeat(55), amount: "10.0000000" },
        { index: 1, assetCode: "USDC", from: "C" + "A".repeat(55), to: "G" + "2".repeat(55), amount: "20.0000000" },
      ],
    };
    const signed = await signBatchAllocationCertificate(receipt);
    const unsignedPayload = buildBatchAllocationCertificatePayload(receipt, signed.exportedAtIso);
    const expected = createHash("sha256").update(canonicalJsonStringify(unsignedPayload)).digest("hex");
    expect(signed.integritySha256Hex).toBe(expected);
  });

  it("HB-32 (LOW-RT19-1): depositorCtx suppresses sandbox keypair when Freighter signs and throws when missing both", () => {
    const sb = Keypair.random();
    const freighter = Keypair.random().publicKey();
    const withFreighter = depositorCtx(sb.secret(), freighter);
    expect(withFreighter.from).toBe(freighter);
    expect(withFreighter.signers).toHaveLength(0);

    const withSandboxOnly = depositorCtx(sb.secret(), null);
    expect(withSandboxOnly.from).toBe(sb.publicKey());
    expect(withSandboxOnly.signers).toHaveLength(1);

    expect(() => depositorCtx(undefined, null)).toThrow(/Depositor secret or Freighter address is required/);
  });
});
