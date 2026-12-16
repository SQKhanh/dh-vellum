import { Keypair, Operation, nativeToScVal, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { TESTNET_PASSPHRASE, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { generateMlDsa65Bundle, sha256Bytes, signMlDsa65Digest } from "@/adapters/crypto";
import { finalizeRecoveryBundle, verifyRecoveryBundleLocal } from "@/adapters/recoveryVerifier";
import {
  addressSha256Bytes,
  buildApprovalPreimage,
  cfoSignerInputToScVal,
  disbursementItemsToScVal,
  govActionToScVal,
} from "@/adapters/xdrCodec";
import { tokensToStroops } from "@/domain/policyMath";
import { buildRecoveryPayloadObject } from "@/domain/recoveryKit";
import { makeMockVaultState } from "@/domain/testFixtures";
import {
  VellumAgentClient,
  buildCanonicalAgentInvoiceJson,
  buildX402PaymentChallenge,
  formatAgentCliSnippet,
} from "./agentSdk";
import { HttpGuardError, enforceRateLimit, scrubPublicError } from "./rateLimiter";
import { assertSafeRelayTransaction } from "./relayValidator";

const VAULT_ID = "CBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWC73";
const V1 = "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O";
const V2 = "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB";
const HASH32 = new Uint8Array(32).fill(7);

const makeLaneCfg = (laneId: number, delegate: string) => ({
  laneId, label: "Eng", delegate, singleTxCapUsdCents: 1000, dailyCapUsdCents: 3000,
  maxTxPerDay: 5, expiresAtLedger: 500000, autoTrip: true, frozen: false,
});

describe("xdrCodec V5 governance bindings", () => {
  it.each([
    ["UpsertLane", { type: "UpdateLanePolicy" as const, cfg: makeLaneCfg(101, V1) }],
    ["SetAddressRole", { type: "SetAllowedRecipient" as const, laneId: 101, addr: V1, allowed: true }],
    ["SetScalarPolicy", { type: "SetLaneFrozen" as const, laneId: 101, frozen: true }],
    ["SetScalarPolicy", { type: "SetGlobalFreeze" as const, frozen: true }],
    ["SetScalarPolicy", { type: "SetTimelockPolicy" as const, timelockSecs: 90, pqOnlyUsdCents: 20_000 }],
    ["SetAddressRole", { type: "SetProposer" as const, proposer: V1 }],
    ["SetAddressRole", { type: "SetAuditor" as const, auditor: V2 }],
    ["Bytes32Action", { type: "RotateCfoPqHash" as const, hash: HASH32 }],
    ["SetAuthPolicy", { type: "SetCfoPasskey" as const, pk: null }],
    ["MoveLaneBalance", { type: "ReconcileDeposit" as const, laneId: 101, asset: XLM_SAC_TESTNET, amount: 500n }],
    ["SetScalarPolicy", { type: "CancelProposal" as const, proposalId: 3 }],
    ["MoveLaneBalance", { type: "RebalanceLanes" as const, fromLane: 101, toLane: 102, asset: USDC_SAC_TESTNET, amount: 250n }],
    ["UpsertCfoSigner", { type: "UpsertCfoSigner" as const, input: { signerHash: HASH32, kind: 3 as const, weight: 1, active: true, addr: V1 } }],
    ["Bytes32Action", { type: "RemoveCfoSigner" as const, signerHash: HASH32 }],
    ["SetScalarPolicy", { type: "SetQuorumThreshold" as const, threshold: 2 }],
    ["SetAuthPolicy", { type: "SetWebAuthnPolicy" as const, rpIdHash: HASH32, requireUv: true }],
  ])("encodes governance variant %s into expected V5 ScVal enum vec", (symbol, action) => {
    const decoded = scValToNative(govActionToScVal(action)) as unknown[];
    expect(decoded[0]).toBe(symbol);
  });

  it("encodes DisbursementItems and CfoSignerRecord structs accurately", () => {
    const items = scValToNative(
      disbursementItemsToScVal([
        { laneId: 101, asset: XLM_SAC_TESTNET, to: V1, amount: 150_000_000n },
        { laneId: 102, asset: USDC_SAC_TESTNET, to: V2, amount: 25_000_000n },
      ]),
    ) as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(BigInt(items[0].lane_id as bigint)).toBe(101n);

    const signer = scValToNative(
      cfoSignerInputToScVal({ signerHash: HASH32, kind: 3, weight: 1, active: true, addr: V1 }),
    ) as Record<string, unknown>;
    expect(signer.weight).toBe(1);
    expect(signer.kind).toBe(3);
  });

  it("builds unique domain-separated approval preimages and 32B address hashes", async () => {
    const p1 = await buildApprovalPreimage(VAULT_ID, 0, 5000);
    const p2 = await buildApprovalPreimage(VAULT_ID, 1, 5000);
    expect(new TextDecoder().decode(p1.slice(0, 17))).toBe("vellum:approve:v1");
    expect(Buffer.from(p1).equals(Buffer.from(p2))).toBe(false);
    expect((await addressSha256Bytes(V1)).byteLength).toBe(32);
  });
});

describe("ML-DSA-65 crypto and offline recoveryVerifier", () => {
  it("generates 1952B FIPS 204 keys, signs, and verifies complete offline drill", async () => {
    const pq = await generateMlDsa65Bundle();
    expect(pq.publicKeyHex.length).toBe(1952 * 2);
    const digest = await sha256Bytes(new TextEncoder().encode("test-digest"));
    const sig = signMlDsa65Digest(digest, pq.secretKeyHex);
    expect(sig.byteLength).toBe(3309);

    const vault = makeMockVaultState({
      isShowcase: false,
      config: { ...makeMockVaultState().config, cfoPqPkHashHex: pq.pkHashHex },
    });
    const bundle = await finalizeRecoveryBundle(
      buildRecoveryPayloadObject({
        vault,
        factoryId: "CBHOWBGKWLYZO2NDOJTUAHGXNSLDCDB6YZ3KTTXSK53FSPNVTS4QI57E",
        networkPassphrase: TESTNET_PASSPHRASE,
        cfoPqPublicKeyHex: pq.publicKeyHex,
        sandboxTestnetPqSecretHex: pq.secretKeyHex,
      }),
    );
    const check = await verifyRecoveryBundleLocal(JSON.stringify(bundle));
    expect(check.ok).toBe(true);
    expect(check.selfSignVerified).toBe(true);
  });

  it("rejects bad JSON, bad schema, wrong key hash, and tampered checksums", async () => {
    expect((await verifyRecoveryBundleLocal("{")).ok).toBe(false);
    expect((await verifyRecoveryBundleLocal(JSON.stringify({ schema: "bad" }))).ok).toBe(false);
    const pq = await generateMlDsa65Bundle();
    const bundle = await finalizeRecoveryBundle(
      buildRecoveryPayloadObject({
        vault: makeMockVaultState({ isShowcase: false }),
        factoryId: "CFAC",
        networkPassphrase: TESTNET_PASSPHRASE,
        cfoPqPublicKeyHex: pq.publicKeyHex,
        sandboxTestnetPqSecretHex: pq.secretKeyHex,
      }),
    );
    expect((await verifyRecoveryBundleLocal(JSON.stringify(bundle))).pqHashMatched).toBe(false);
    expect((await verifyRecoveryBundleLocal(JSON.stringify({ ...bundle, govNonce: 999 }))).checksumOk).toBe(false);

    // [RT4-MED-3] Reject wrong secret key even when checksum is valid!
    const pqWrong = await generateMlDsa65Bundle();
    const validVault = makeMockVaultState({
      isShowcase: false,
      config: { ...makeMockVaultState().config, cfoPqPkHashHex: pq.pkHashHex },
    });
    const badSecretBundle = await finalizeRecoveryBundle(
      buildRecoveryPayloadObject({
        vault: validVault,
        factoryId: "CFAC",
        networkPassphrase: TESTNET_PASSPHRASE,
        cfoPqPublicKeyHex: pq.publicKeyHex,
        sandboxTestnetPqSecretHex: pqWrong.secretKeyHex,
      }),
    );
    const badDrill = await verifyRecoveryBundleLocal(JSON.stringify(badSecretBundle));
    expect(badDrill.ok).toBe(false);
    expect(badDrill.selfSignVerified).toBe(false);

    // [RT4-MED-3] Reject invalid PK byte length & malformed hex cleanly
    const shortPk = await finalizeRecoveryBundle(
      buildRecoveryPayloadObject({
        vault: makeMockVaultState({ isShowcase: false }),
        factoryId: "CFAC",
        networkPassphrase: TESTNET_PASSPHRASE,
        cfoPqPublicKeyHex: "deadbeef",
        sandboxTestnetPqSecretHex: null,
      }),
    );
    expect((await verifyRecoveryBundleLocal(JSON.stringify(shortPk))).ok).toBe(false);
    const nonHexPk = await finalizeRecoveryBundle(
      buildRecoveryPayloadObject({
        vault: makeMockVaultState({ isShowcase: false }),
        factoryId: "CFAC",
        networkPassphrase: TESTNET_PASSPHRASE,
        cfoPqPublicKeyHex: "zzzz",
        sandboxTestnetPqSecretHex: null,
      }),
    );
    expect((await verifyRecoveryBundleLocal(JSON.stringify(nonHexPk))).ok).toBe(false);
  });
});

describe("relayValidator, rateLimiter, and agentSdk", () => {
  it("blocks non-Soroban ops on public sponsor relay", async () => {
    const kp = Keypair.random();
    const badTx = new TransactionBuilder(
      { accountId: () => kp.publicKey(), sequenceNumber: () => "1", incrementSequenceNumber: () => {} },
      { fee: "10000000", networkPassphrase: TESTNET_PASSPHRASE },
    )
      .addOperation(
        Operation.createAccount({
          destination: V1,
          startingBalance: "10",
        }),
      )
      .setTimeout(30)
      .build();
    await expect(assertSafeRelayTransaction(badTx, kp.publicKey())).rejects.toBeInstanceOf(HttpGuardError);
  });

  it("enforces IP rate limits and scrubs sensitive keys/XDR from errors", () => {
    const bucket = `bucket-${Date.now()}`;
    expect(() => enforceRateLimit(bucket, "10.0.0.1", 2, 60_000)).not.toThrow();
    expect(() => enforceRateLimit(bucket, "10.0.0.1", 2, 60_000)).not.toThrow();
    expect(() => enforceRateLimit(bucket, "10.0.0.1", 2, 60_000)).toThrow(HttpGuardError);
    expect(scrubPublicError(new Error(`Error with key ${V1}`))).not.toContain(V1);
    expect(scrubPublicError(new Error("HostError: Error(Contract, #31)"))).toBe("Contract rejected execution (#31)");
  });

  it("validates VellumAgentClient pre-flight, HTTP 402 payloads, and CLI formatting", () => {
    const vault = makeMockVaultState();
    const client = new VellumAgentClient({ vaultId: VAULT_ID, laneId: 101, assetAddress: XLM_SAC_TESTNET });
    expect(client.runAgentPreFlight(vault, "XLM", V1, tokensToStroops("25"))?.route).toBe("FAST_PATH");
    expect(client.runAgentPreFlight(makeMockVaultState({ lanes: [] }), "XLM", V1, 100n)).toBeNull();
    expect(JSON.parse(buildCanonicalAgentInvoiceJson({ invoiceId: "1", vendor: V1, category: "AI API", memo: "m", laneId: 103 })).protocol).toBe("vellum-x402-v1");
    expect(buildX402PaymentChallenge({ vaultId: VAULT_ID, laneId: 103, assetCode: "USDC", assetAddress: USDC_SAC_TESTNET, recipient: V1, amountStroops: 10_000_000n }).statusCode).toBe(402);
    expect(formatAgentCliSnippet({ vaultId: VAULT_ID, laneId: 103, assetCode: "USDC", recipient: V1, amountDisplay: "1.5" })).toContain("--asset USDC");
    void nativeToScVal;
  });
});
