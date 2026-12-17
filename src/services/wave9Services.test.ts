import { describe, expect, it, vi } from "vitest";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
import { generateMlDsa65Bundle, hexToBytes, sha256Bytes, signMlDsa65Digest } from "@/adapters/crypto";
import * as stellarRpc from "@/adapters/stellarRpc";
import { buildApprovalPreimage } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import { defaultSavedVaults } from "@/domain/storageAdapter";
import { makeMockVaultState } from "@/domain/testFixtures";
import { verifyColdApprovalPacket } from "./coldApprovalRelay";
import { clearSolvencyAttestCache, runLiveSolvencyVerification } from "./solvencyService";
import * as vaultReader from "./vaultReader";

describe("Wave 9 Vellum OS 5.0 — Cold ML-DSA-65 Service Verification ([20.1])", () => {
  it("verifies air-gapped ML-DSA-65 packets & blocks tampering, wrong manifest, wrong vault, or expired ledger", async () => {
    const pq = await generateMlDsa65Bundle();
    const v = makeMockVaultState({
      vaultId: defaultSavedVaults()[0].vaultId,
      ledger: { sequence: 6_285_000, closeTimeSec: 1_765_900_000, closeTimeMs: "1765900000000", protocolVersion: 30, oldestLedger: 6_150_000 },
      config: { ...makeMockVaultState().config, cfoPqPkHashHex: pq.pkHashHex },
      cfoSigners: [{ signerHashHex: pq.pkHashHex, kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null }],
      disbursements: [{
        id: 0,
        proposer: makeMockVaultState().config.proposer,
        items: [{ laneId: 101, assetCode: "XLM", assetAddress: makeMockVaultState().config.xlmSac, to: makeMockVaultState().config.auditor, amountStroops: "100000000" }],
        manifestHashHex: "ab".repeat(32),
        totalUsdCents: 1200,
        createdTs: 1_765_900_000,
        executableAfterTs: 1_765_900_045,
        expiresAtTs: 1_766_500_000,
        status: "Pending",
        approvalWeight: 0,
        pqApproved: false,
        approvalKind: null,
      }],
    });
    const disb = v.disbursements[0];
    const expiryLedger = v.ledger.sequence + 300;
    const pre = await buildApprovalPreimage(v.vaultId, disb.id, expiryLedger, TESTNET_PASSPHRASE);
    const sigBytes = signMlDsa65Digest(await sha256Bytes(pre), pq.secretKeyHex);
    const validPacketObj = {
      schema: "vellum.cold-approval.v1" as const,
      network: "testnet" as const,
      vaultId: v.vaultId,
      disbursementId: disb.id,
      manifestHashHex: disb.manifestHashHex,
      expiryLedger,
      pqPublicKeyHex: pq.publicKeyHex,
      pqPkHashHex: pq.pkHashHex,
      pqSignatureHex: Buffer.from(sigBytes).toString("hex"),
    };

    const verified = await verifyColdApprovalPacket(JSON.stringify(validPacketObj), { vault: v, disb, network: "testnet" });
    expect(verified.disbursementId).toBe(disb.id);

    const flippedChar = validPacketObj.pqSignatureHex[0] === "a" ? "b" : "a";
    await expect(
      verifyColdApprovalPacket(
        JSON.stringify({ ...validPacketObj, pqSignatureHex: flippedChar + validPacketObj.pqSignatureHex.slice(1) }),
        { vault: v, disb, network: "testnet" },
      ),
    ).rejects.toThrow(/Invalid FIPS 204 ML-DSA-65/);

    await expect(
      verifyColdApprovalPacket(
        JSON.stringify({ ...validPacketObj, manifestHashHex: "ff".repeat(32) }),
        { vault: v, disb, network: "testnet" },
      ),
    ).rejects.toThrow(/Manifest SHA-256 mismatch/);

    await expect(
      verifyColdApprovalPacket(
        JSON.stringify({ ...validPacketObj, expiryLedger: v.ledger.sequence - 1 }),
        { vault: v, disb, network: "testnet" },
      ),
    ).rejects.toThrow(/expired/i);

    const stranger = await generateMlDsa65Bundle();
    const sPre = await buildApprovalPreimage(v.vaultId, disb.id, expiryLedger, TESTNET_PASSPHRASE);
    const sSig = signMlDsa65Digest(await sha256Bytes(sPre), stranger.secretKeyHex);
    await expect(
      verifyColdApprovalPacket(
        JSON.stringify({
          ...validPacketObj,
          pqPublicKeyHex: stranger.publicKeyHex,
          pqPkHashHex: stranger.pkHashHex,
          pqSignatureHex: Buffer.from(sSig).toString("hex"),
        }),
        { vault: v, disb, network: "testnet" },
      ),
    ).rejects.toThrow(/not an active CFO root signer/);
    expect(hexToBytes(pq.pkHashHex)).toHaveLength(32);
  });

  it("memoizes immutable factory attestations across repeat runLiveSolvencyVerification calls while refreshing live SAC state", async () => {
    clearSolvencyAttestCache();
    const v = makeMockVaultState({ vaultId: defaultSavedVaults()[0].vaultId, sacXlmStroops: "10000000000", sacUsdcStroops: "2000000000" });
    v.lanes = [{ ...v.lanes[0], xlmBalanceStroops: "10000000000", usdcBalanceStroops: "2000000000" }];
    v.totalAllocXlmStroops = "10000000000";
    v.totalAllocUsdcStroops = "2000000000";
    const loadSpy = vi.spyOn(vaultReader, "loadVaultState").mockResolvedValue(v);
    const simSpy = vi.spyOn(stellarRpc, "simulateReadOnlyOnNetwork").mockImplementation(async (_net, _cid, fn) => ({
      ok: true,
      value: fn === "is_vault" ? true : hexToBytes(deployment.vaultWasmHash),
      minResourceFee: 100,
    }));
    try {
      const r1 = await runLiveSolvencyVerification(v.vaultId, "testnet");
      expect(r1.factoryVerified).toBe(true);
      expect(simSpy).toHaveBeenCalledTimes(2);
      const r2 = await runLiveSolvencyVerification(v.vaultId, "testnet");
      expect(r2.factoryVerified).toBe(true);
      expect(simSpy).toHaveBeenCalledTimes(2);
      expect(loadSpy).toHaveBeenCalledTimes(2);

      // Unverified factory results must NOT cache permanently
      clearSolvencyAttestCache();
      simSpy.mockImplementation(async (_net, _cid, fn) => ({
        ok: true,
        value: fn === "is_vault" ? false : hexToBytes(deployment.vaultWasmHash),
        minResourceFee: 100,
      }));
      const r3 = await runLiveSolvencyVerification(v.vaultId, "testnet");
      expect(r3.factoryVerified).toBe(false);
      await runLiveSolvencyVerification(v.vaultId, "testnet");
      expect(simSpy).toHaveBeenCalledTimes(6);
    } finally {
      loadSpy.mockRestore();
      simSpy.mockRestore();
      clearSolvencyAttestCache();
    }
  });
});
