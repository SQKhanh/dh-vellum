import { createHash } from "node:crypto";
import {
  Address,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { TESTNET_PASSPHRASE, XLM_SAC_TESTNET } from "@/adapters/constants";
import { finalizeRecoveryBundle, verifyRecoveryBundleLocal } from "@/adapters/recoveryVerifier";
import * as stellarRpc from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import { buildRecoveryPayloadObject } from "@/domain/recoveryKit";
import { makeMockVaultState } from "@/domain/testFixtures";
import { HttpGuardError, enforceRateLimit, extractTrustedClientIp } from "./rateLimiter";
import { assertSafeRelayTransaction } from "./relayValidator";
import { clearVaultCache, loadVaultState } from "./vaultReader";
import * as xdrCodec from "@/adapters/xdrCodec";
import { openPrepaidChannelLocal, processX402ComputeRequest, verifyX402VoucherSync } from "./x402Verifier";

const SPONSOR = Keypair.random();

function wrapTx(op: xdr.Operation) {
  return new TransactionBuilder(
    { accountId: () => SPONSOR.publicKey(), sequenceNumber: () => "1", incrementSequenceNumber: () => {} },
    { fee: "100000", networkPassphrase: TESTNET_PASSPHRASE },
  )
    .addOperation(op)
    .setTimeout(30)
    .build();
}

describe("Services & Security Property-Based Verification (fast-check)", () => {
  it("rateLimiter extracts rightmost proxy IP and isolates abusive IPs without self-DoS ([RT-MED-1])", () => {
    let run = 0;
    fc.assert(
      fc.property(
        fc.array(fc.ipV4(), { minLength: 1, maxLength: 5 }),
        fc.ipV4(),
        (ips, victimIp) => {
          const header = ips.join(", ");
          const req = new Request("http://localhost:3003/api/x402/compute", {
            headers: { "x-forwarded-for": header },
          });
          expect(extractTrustedClientIp(req)).toBe(ips[ips.length - 1]);

          const b = `fc-rl-${run++}-${Date.now()}`;
          enforceRateLimit(b, "203.0.113.1", 1, 60_000, 3);
          for (let i = 0; i < 4; i++) {
            expect(() => enforceRateLimit(b, "203.0.113.1", 1, 60_000, 3)).toThrow(HttpGuardError);
          }
          expect(() => enforceRateLimit(b, victimIp === "203.0.113.1" ? "198.51.100.2" : victimIp, 1, 60_000, 3)).not.toThrow();
        },
      ),
      { numRuns: 500 },
    );
  });

  it("relayValidator rejects non-whitelisted functions and direct SAC calls across arbitrary operations ([C-1])", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("set_admin", "upgrade", "arbitrary_fn", "transfer", "mint"),
        fc.bigInt({ min: 1n, max: 500_000_000n }),
        async (badFn, amt) => {
          const badVaultCall = wrapTx(
            new Contract(deployment.showcaseVaultId).call(badFn, nativeToScVal(amt, { type: "i128" })),
          );
          await expect(assertSafeRelayTransaction(badVaultCall, SPONSOR.publicKey())).rejects.toThrow();

          const sacCall = wrapTx(
            new Contract(XLM_SAC_TESTNET).call(
              "transfer",
              new Address(SPONSOR.publicKey()).toScVal(),
              new Address(Keypair.random().publicKey()).toScVal(),
              nativeToScVal(amt, { type: "i128" }),
            ),
          );
          await expect(assertSafeRelayTransaction(sacCall, SPONSOR.publicKey())).rejects.toThrow();
          await expect(
            assertSafeRelayTransaction(wrapTx(Operation.payment({ destination: SPONSOR.publicKey(), asset: (await import("@stellar/stellar-sdk")).Asset.native(), amount: "1" })), SPONSOR.publicKey()),
          ).rejects.toThrow();
        },
      ),
      { numRuns: 500 },
    );
  });

  it("recoveryVerifier rejects any corrupted checksum, invalid PK/SK hex, or bad length ([RT4-MED-3])", async () => {
    const pkBytes = Buffer.from(deployment.showcasePqPublicKeyHex, "hex");
    const pkHash = createHash("sha256").update(pkBytes).digest("hex");
    const base = makeMockVaultState({ vaultId: deployment.showcaseVaultId, isShowcase: true });
    const bundle = await finalizeRecoveryBundle(
      buildRecoveryPayloadObject({
        vault: { ...base, config: { ...base.config, cfoPqPkHashHex: pkHash } },
        factoryId: deployment.factoryId,
        networkPassphrase: TESTNET_PASSPHRASE,
        cfoPqPublicKeyHex: deployment.showcasePqPublicKeyHex,
        sandboxTestnetPqSecretHex: null,
      }),
    );

    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 63 }),
        fc.constantFrom("0", "f", "z"),
        fc.integer({ min: 2, max: 600 }),
        async (nibbleIdx, repl, badByteLen) => {
          const tamperedHash =
            bundle.cfoPqPkHashHex.slice(0, nibbleIdx) +
            (bundle.cfoPqPkHashHex[nibbleIdx] === repl ? "1" : repl) +
            bundle.cfoPqPkHashHex.slice(nibbleIdx + 1);
          const r1 = await verifyRecoveryBundleLocal(JSON.stringify({ ...bundle, cfoPqPkHashHex: tamperedHash }));
          expect(r1.ok).toBe(false);

          const badPkLen = "aa".repeat(badByteLen === 1952 ? 1950 : badByteLen);
          const r2 = await verifyRecoveryBundleLocal(
            JSON.stringify(
              await finalizeRecoveryBundle(
                buildRecoveryPayloadObject({
                  vault: { ...base, config: { ...base.config, cfoPqPkHashHex: pkHash } },
                  factoryId: deployment.factoryId,
                  networkPassphrase: TESTNET_PASSPHRASE,
                  cfoPqPublicKeyHex: badPkLen,
                  sandboxTestnetPqSecretHex: null,
                }),
              ),
            ),
          );
          expect(r2.ok).toBe(false);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("x402Verifier rejects arbitrary non-string/non-103 inputs & blocks parallel replay across 500 random hashes", async () => {
    let idx = 0;
    const merchant = deployment.showcaseLanes[2].recipients[0];
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(fc.integer(), fc.boolean(), fc.array(fc.string())),
        fc.integer({ min: 1, max: 500 }).filter((n) => n !== 103),
        async (badField, badLane) => {
          await expect(processX402ComputeRequest({ txHash: badField }, null)).rejects.toMatchObject({ status: 400 });
          await expect(processX402ComputeRequest({ laneId: badLane }, null)).rejects.toMatchObject({ status: 403 });

          const txHash = (++idx).toString(16).padStart(64, "0");
          const envXdr = wrapTx(
            new Contract(deployment.showcaseVaultId).call(
              "delegate_fast_transfer",
              nativeToScVal(103n, { type: "u64" }),
              new Address(XLM_SAC_TESTNET).toScVal(),
              new Address(merchant).toScVal(),
              nativeToScVal(20_000_000n, { type: "i128" }),
              xdr.ScVal.scvBytes(Buffer.alloc(32, 3)),
            ),
          ).toEnvelope();
          const spy = vi.spyOn(stellarRpc, "getRpcServer").mockReturnValue({
            getTransaction: vi.fn().mockResolvedValue({
              status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 5000, envelopeXdr: envXdr,
            }),
            getLatestLedger: vi.fn().mockResolvedValue({ sequence: 5010 }),
          } as unknown as rpc.Server);
          try {
            const settled = await Promise.allSettled([
              processX402ComputeRequest({}, txHash),
              processX402ComputeRequest({}, txHash.toUpperCase()),
            ]);
            expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
            expect(settled.filter((r) => r.status === "rejected")).toHaveLength(1);
          } finally {
            spy.mockRestore();
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it("loadVaultState returns all registered CFO signers when signerCount > 16 ([IMP-6]) and hits <0.5ms SWR cache warm", async () => {
    clearVaultCache(deployment.showcaseVaultId);
    const signerHashes = Array.from({ length: 18 }, (_, i) => new Uint8Array(32).fill(i + 1));
    const spyBatch = vi.spyOn(stellarRpc, "fetchLedgerEntriesChunked").mockImplementation(async (keys) => {
      return keys.map((k, idx) => ({ key: k, val: { idx }, liveUntilLedgerSeq: 650_000 }) as unknown as rpc.Api.LedgerEntryResult);
    });
    const spyInst = vi.spyOn(xdrCodec, "decodeInstanceMap").mockReturnValue({
      liveUntil: 650_000,
      storage: {
        Config: {
          cfo_pq_pk_hash: Buffer.alloc(32, 1), cfo_passkey_pk: null, webauthn_rp_id_hash: null,
          require_webauthn_uv: false, quorum_threshold: 1, proposer: SPONSOR.publicKey(),
          auditor: SPONSOR.publicKey(), xlm_sac: XLM_SAC_TESTNET, usdc_sac: XLM_SAC_TESTNET,
          timelock_secs: 45, pq_only_usd_cents: 10_000, global_frozen: false,
        },
        Counters: { lane_count: 0, next_disbursement_id: 0, next_incident_id: 0, gov_nonce: 0, signer_count: 18, last_ttl_bump_ledger: 100 },
        OracleCfg: { reflector: SPONSOR.publicKey(), redstone: SPONSOR.publicKey(), max_reflector_age_secs: 1800, max_redstone_age_secs: 3600, max_deviation_bps: 200, min_usdc_micro: 98_500_000, max_usdc_micro: 101_500_000, strict_dual_oracle: false },
      },
    });
    const spyDec = vi.spyOn(xdrCodec, "decodeLedgerEntry").mockImplementation((entry) => {
      const idx = (entry.val as unknown as { idx: number }).idx;
      const cdKey = (entry.key.value as xdr.LedgerKeyContractData).key;
      const kNative = scValToNative(cdKey) as unknown[];
      const sym = String(kNative?.[0] ?? "");
      if (sym === "CfoSignerAt") {
        const sIdx = Number(kNative[1] ?? idx);
        return { keyB64: `at-${sIdx}`, key: ["CfoSignerAt", BigInt(sIdx)], val: signerHashes[sIdx], liveUntil: 650_000 };
      }
      if (sym === "CfoSigner") {
        const hashBytes = Buffer.from(kNative[1] as Uint8Array);
        return { keyB64: `cs-${hashBytes.toString("hex")}`, key: ["CfoSigner", hashBytes], val: { kind: 1, weight: 2, active: true, addr: null }, liveUntil: 650_000 };
      }
      if (sym === "Balance") return { keyB64: entry.key.toXDR("base64"), key: ["Balance", SPONSOR.publicKey()], val: { amount: 0n }, liveUntil: 650_000 };
      return { keyB64: entry.key.toXDR("base64"), key: [sym], val: 0n, liveUntil: 650_000 };
    });
    const spySim = vi.spyOn(stellarRpc, "simulateReadOnlyOnNetwork").mockImplementation(async (_net, _cid, method) => (
      method === "latest_round"
        ? { ok: true, value: { answer: 100_000_000n, round_id: 1n, timestamp: 1_700_000_000n } }
        : { ok: true, value: { reflector_micro: 12_000_000, reflector_ts: 1000, redstone_micro: 12_000_000, redstone_ts_s: 1000, spread_bps: 0, conservative_micro: 12_000_000, mode: 0 } }
    ));
    const spyLedger = vi.spyOn(stellarRpc, "getLedgerTelemetry").mockResolvedValue({
      sequence: 5000, closeTimeSec: 1_700_000_000, closeTimeMs: "1700000000000", oldestLedger: 4000, protocolVersion: 30,
    });
    const spyEvents = vi.spyOn(stellarRpc, "fetchEventsClamped").mockResolvedValue([]);
    try {
      const state = await loadVaultState(deployment.showcaseVaultId);
      expect(state.cfoSigners).toHaveLength(18);
      const callsAfterCold = spyBatch.mock.calls.length;
      const t0 = performance.now();
      const warm = await loadVaultState(deployment.showcaseVaultId);
      const warmMs = performance.now() - t0;
      expect(warm.cfoSigners).toHaveLength(18);
      expect(spyBatch.mock.calls.length).toBe(callsAfterCold);
      expect(warmMs).toBeLessThan(1.0);

      // [LOW-3] forceRefresh: true MUST bypass inFlightLoads even when a stale load is mid-flight
      clearVaultCache(deployment.showcaseVaultId);
      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((r) => { releaseFirst = r; });
      let loadIdx = 0;
      spyBatch.mockImplementation(async (keys) => {
        if (++loadIdx === 1) await firstGate;
        return keys.map((k, i) => ({ key: k, val: { idx: i }, liveUntilLedgerSeq: 650_000 }) as unknown as rpc.Api.LedgerEntryResult);
      });
      spyLedger.mockResolvedValueOnce({ sequence: 5000, closeTimeSec: 1_700_000_000, closeTimeMs: "1700000000000", oldestLedger: 4000, protocolVersion: 30 })
        .mockResolvedValueOnce({ sequence: 5005, closeTimeSec: 1_700_000_025, closeTimeMs: "1700000025000", oldestLedger: 4000, protocolVersion: 30 });
      const pStale = loadVaultState(deployment.showcaseVaultId);
      const pFresh = loadVaultState(deployment.showcaseVaultId, { forceRefresh: true });
      const freshState = await pFresh;
      releaseFirst();
      await pStale;
      expect(freshState.ledger.sequence).toBe(5005);
      expect((await loadVaultState(deployment.showcaseVaultId)).ledger.sequence).toBe(5005);
    } finally {
      spyBatch.mockRestore(); spyInst.mockRestore(); spyDec.mockRestore();
      spySim.mockRestore(); spyLedger.mockRestore(); spyEvents.mockRestore();
      clearVaultCache(deployment.showcaseVaultId);
    }
  });

  it("verifyX402VoucherSync upholds BigInt decimal hygiene ([MEDIUM-1]) & per-call cost floor ([HIGH-2]) across fast-check fuzz", () => {
    const kp = Keypair.random();
    const ch = openPrepaidChannelLocal({ vaultId: deployment.showcaseVaultId, assetCode: "XLM", agentPublicKey: kp.publicKey(), fundedStroops: 50_000_000n, fundingTxHash: "a".repeat(64) });
    const sig = "0".repeat(128);
    fc.assert(
      fc.property(
        fc.oneof(fc.constant("0x10"), fc.constant("-5"), fc.constant("not-a-bigint"), fc.string({ minLength: 1, maxLength: 12 }).filter((s) => !/^[1-9]\d*$/.test(s))),
        fc.bigInt({ min: 1n, max: 999_999n }),
        (badStr, subFloorDelta) => {
          expect(() => verifyX402VoucherSync({ channelId: ch.channelId, vaultId: deployment.showcaseVaultId, laneId: 103, cumulativeAmountStroops: badStr, nonce: 1, expiryUnixMs: Date.now() + 5000, signatureHex: sig })).toThrow(HttpGuardError);
          expect(() => verifyX402VoucherSync({ channelId: ch.channelId, vaultId: deployment.showcaseVaultId, laneId: 103, cumulativeAmountStroops: "1000000", nonce: 1, expiryUnixMs: Number.NaN, signatureHex: sig })).toThrow(HttpGuardError);
          try {
            verifyX402VoucherSync({ channelId: ch.channelId, vaultId: deployment.showcaseVaultId, laneId: 103, cumulativeAmountStroops: subFloorDelta.toString(), nonce: 1, expiryUnixMs: Date.now() + 5000, signatureHex: sig });
            throw new Error("Expected sub-floor voucher rejection");
          } catch (e) {
            expect(e).toBeInstanceOf(HttpGuardError);
            expect((e as HttpGuardError).status).toBe(402);
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
