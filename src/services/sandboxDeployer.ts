import { createHash, randomBytes } from "node:crypto";
import { Address, Asset, Contract, Operation, StrKey, Transaction, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { REDSTONE_ADAPTER_TESTNET, REFLECTOR_CEX_TESTNET, TESTNET_PASSPHRASE, USDC_ISSUER_TESTNET, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { hexToBytes } from "@/adapters/crypto";
import { getRpcServer } from "@/adapters/stellarRpc";
import { laneInitToScVal, oracleCfgToScVal } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import { HttpGuardError } from "./rateLimiter";
import { registerVerifiedVault } from "./relayValidator";
import { fetchAccountBalances, getSandboxSponsor, prepareTxWithSponsor, submitAndConfirmTx } from "./serverSponsor";

export interface WizardLaneSpec {
  label: string;
  singleTxCapUsdCents: number;
  dailyCapUsdCents: number;
  maxTxPerDay: number;
}

export interface DeploySandboxInput {
  cfoPqPkHashHex: string; cfoPasskeyPkHex: string | null; proposerPublicKey: string;
  delegate1PublicKey: string; delegate2PublicKey: string; auditorPublicKey: string;
  depositorPublicKey?: string; cosignerPublicKey?: string; vendor1PublicKey: string; vendor2PublicKey: string;
  quorumThreshold?: number; timelockSecs?: number; pqOnlyUsdCents?: number; laneSpecs?: WizardLaneSpec[];
}

export function assertValidDeployInput(raw: unknown): DeploySandboxInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpGuardError(400, "Deploy payload must be a JSON object");
  }
  const b = raw as Record<string, unknown>;
  if (typeof b.cfoPqPkHashHex !== "string" || !/^[0-9a-fA-F]{64}$/.test(b.cfoPqPkHashHex)) {
    throw new HttpGuardError(400, "Invalid CFO ML-DSA-65 digest");
  }
  if (b.cfoPasskeyPkHex !== null && (typeof b.cfoPasskeyPkHex !== "string" || !/^04[0-9a-fA-F]{128}$/.test(b.cfoPasskeyPkHex))) {
    throw new HttpGuardError(400, "Invalid P-256 pk");
  }
  const reqKeys = ["proposerPublicKey", "delegate1PublicKey", "delegate2PublicKey", "auditorPublicKey", "vendor1PublicKey", "vendor2PublicKey"] as const;
  for (const k of reqKeys) {
    if (typeof b[k] !== "string" || !StrKey.isValidEd25519PublicKey(b[k] as string)) {
      throw new HttpGuardError(400, `Invalid Stellar role key: ${k}`);
    }
  }
  for (const optKey of ["depositorPublicKey", "cosignerPublicKey"] as const) {
    if (b[optKey] !== undefined && (typeof b[optKey] !== "string" || !StrKey.isValidEd25519PublicKey(b[optKey] as string))) {
      throw new HttpGuardError(400, `Invalid optional key: ${optKey}`);
    }
  }
  const d = b as unknown as DeploySandboxInput;
  if (d.proposerPublicKey === d.auditorPublicKey) throw new HttpGuardError(400, "Proposer and Auditor must be distinct");
  if (d.delegate1PublicKey === d.proposerPublicKey || d.delegate1PublicKey === d.auditorPublicKey || d.delegate2PublicKey === d.proposerPublicKey || d.delegate2PublicKey === d.auditorPublicKey) {
    throw new HttpGuardError(400, "Operational delegates must differ from Proposer and Auditor");
  }
  const checkBound = (val: unknown, name: string, min: number, max: number) => {
    if (val === undefined) return;
    if (typeof val !== "number" || !Number.isFinite(val) || val < min || val > max) {
      throw new HttpGuardError(400, `${name} must be finite within ${min}..${max}`);
    }
  };
  checkBound(b.quorumThreshold, "quorumThreshold", 1, 3);
  checkBound(b.timelockSecs, "timelockSecs", 30, 86_400);
  checkBound(b.pqOnlyUsdCents, "pqOnlyUsdCents", 100, 10_000_000);
  if (b.laneSpecs !== undefined) {
    if (!Array.isArray(b.laneSpecs) || b.laneSpecs.length !== 3) throw new HttpGuardError(400, "Exactly 3 department lanes required");
    for (const s of b.laneSpecs) {
      if (!s || typeof s !== "object" || Array.isArray(s)) throw new HttpGuardError(400, "Invalid laneSpec item");
      const r = s as Record<string, unknown>;
      if (typeof r.label !== "string" || !r.label.trim()) throw new HttpGuardError(400, "Invalid laneSpec label");
      checkBound(r.singleTxCapUsdCents, "laneSpecs.singleTxCapUsdCents", 100, 50_000_000);
      checkBound(r.dailyCapUsdCents, "laneSpecs.dailyCapUsdCents", 100, 200_000_000);
      checkBound(r.maxTxPerDay, "laneSpecs.maxTxPerDay", 1, 100);
    }
  }
  return d;
}

export async function deployIsolatedSandboxServer(rawBody: DeploySandboxInput, trustedRpId = "localhost") {
  if (!deployment.factoryId) throw new HttpGuardError(500, "VaultFactory address not configured");
  const body = assertValidDeployInput(rawBody);

  const sponsor = await getSandboxSponsor(2300);
  const srv = getRpcServer();
  const [acct, latest, bal] = await Promise.all([
    srv.getAccount(sponsor.publicKey()), srv.getLatestLedger(), fetchAccountBalances(sponsor.publicKey()),
  ]);

  // Block #1 (1 TX): Classic Multi-Op activating all role accounts + optional USDC trustline + SDEX swap!
  const accts: Array<[string, string]> = [
    [body.proposerPublicKey, "5"], [body.delegate1PublicKey, "5"], [body.delegate2PublicKey, "5"],
    [body.vendor1PublicKey, "8"], [body.vendor2PublicKey, "8"],
  ];
  if (body.depositorPublicKey) accts.push([body.depositorPublicKey, "150"]);
  if (body.cosignerPublicKey) accts.push([body.cosignerPublicKey, "5"]);

  const needSwap = bal.usdc < 15;
  const usdcAsset = new Asset("USDC", USDC_ISSUER_TESTNET);
  const buildClassicTx = async (withUsdcSwap: boolean) => {
    const a = await srv.getAccount(sponsor.publicKey());
    const b = new TransactionBuilder(a, { fee: "100000", networkPassphrase: TESTNET_PASSPHRASE });
    for (const [destination, startingBalance] of accts) b.addOperation(Operation.createAccount({ destination, startingBalance }));
    if (withUsdcSwap && !bal.hasUsdcTrust) b.addOperation(Operation.changeTrust({ asset: usdcAsset, source: sponsor.publicKey() }));
    if (withUsdcSwap && needSwap) {
      b.addOperation(Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(), sendMax: "500", destination: sponsor.publicKey(),
        destAsset: usdcAsset, destAmount: "15.0000000", path: [], source: sponsor.publicKey(),
      }));
    }
    const tx = b.setTimeout(90).build();
    tx.sign(sponsor);
    return tx;
  };

  let usdcReady = !needSwap;
  if (needSwap) {
    try {
      const tx1 = await buildClassicTx(true);
      await submitAndConfirmTx(tx1, false);
      usdcReady = true;
    } catch {
      const fallback = await buildClassicTx(false);
      await submitAndConfirmTx(fallback, false);
      usdcReady = false;
    }
  } else {
    const b = new TransactionBuilder(acct, { fee: "100000", networkPassphrase: TESTNET_PASSPHRASE });
    for (const [destination, startingBalance] of accts) b.addOperation(Operation.createAccount({ destination, startingBalance }));
    const tx1 = b.setTimeout(90).build();
    tx1.sign(sponsor);
    await submitAndConfirmTx(tx1, false);
  }

  // Block #2 (1 TX): VaultFactory::create_and_fund_vault deploys isolated vault AND deposits XLM+USDC atomically!
  const expiry = latest.sequence + 50_000;
  const ocfg = oracleCfgToScVal({
    reflector: REFLECTOR_CEX_TESTNET, redstone: REDSTONE_ADAPTER_TESTNET,
    maxReflectorAgeSecs: 1800, maxRedstoneAgeSecs: 3600, maxDeviationBps: 200,
    minUsdcMicro: 98_500_000, maxUsdcMicro: 101_500_000, strictDualOracle: false,
  });
  const x402Merchant = deployment.showcaseLanes?.[2]?.recipients?.[0];
  const l103Recips = [body.vendor1PublicKey, body.vendor2PublicKey];
  if (x402Merchant && StrKey.isValidEd25519PublicKey(x402Merchant) && !l103Recips.includes(x402Merchant)) l103Recips.push(x402Merchant);
  const spec = (idx: number, fallbackLabel: string, fallbackSingle: number, fallbackDaily: number, fallbackMax: number) => {
    const s = body.laneSpecs?.[idx];
    if (!s) return { label: fallbackLabel, singleTxCapUsdCents: fallbackSingle, dailyCapUsdCents: fallbackDaily, maxTxPerDay: fallbackMax };
    const label = s.label.replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 28) || fallbackLabel;
    const singleTxCapUsdCents = Math.min(50_000_000, Math.max(100, Math.round(s.singleTxCapUsdCents)));
    const dailyCapUsdCents = Math.min(200_000_000, Math.max(singleTxCapUsdCents, Math.round(s.dailyCapUsdCents)));
    const maxTxPerDay = Math.min(100, Math.max(1, Math.round(s.maxTxPerDay)));
    return { label, singleTxCapUsdCents, dailyCapUsdCents, maxTxPerDay };
  };
  const s0 = spec(0, "Engineering", 1000, 3000, 5);
  const s1 = spec(1, "Operations", 2500, 15000, 10);
  const s2 = spec(2, "AI Compute", 5000, 25000, 10);
  const lanes = xdr.ScVal.scvVec([
    laneInitToScVal({ laneId: 101, ...s0, delegate: body.delegate1PublicKey, expiresAtLedger: expiry, autoTrip: true, frozen: false }, [body.vendor1PublicKey]),
    laneInitToScVal({ laneId: 102, ...s1, delegate: body.delegate2PublicKey, expiresAtLedger: expiry, autoTrip: true, frozen: false }, [body.vendor1PublicKey, body.vendor2PublicKey]),
    laneInitToScVal({ laneId: 103, ...s2, delegate: body.delegate2PublicKey, expiresAtLedger: expiry, autoTrip: true, frozen: false }, l103Recips),
  ]);
  const quorum = Math.min(3, Math.max(1, Math.round(body.quorumThreshold ?? 1)));
  const timelock = BigInt(Math.min(86_400, Math.max(30, Math.round(body.timelockSecs ?? 45))));
  const pqFloor = BigInt(Math.min(10_000_000, Math.max(100, Math.round(body.pqOnlyUsdCents ?? 10_000))));
  const deposits: Array<[bigint, string, bigint]> = [
    [101n, XLM_SAC_TESTNET, 2_000_000_000n], [102n, XLM_SAC_TESTNET, 8_000_000_000n], [103n, XLM_SAC_TESTNET, 2_500_000_000n],
  ];
  if (usdcReady) deposits.push([101n, USDC_SAC_TESTNET, 50_000_000n], [102n, USDC_SAC_TESTNET, 100_000_000n]);
  const depScVal = xdr.ScVal.scvVec(deposits.map(([l, a, amt]) => xdr.ScVal.scvVec([nativeToScVal(l, { type: "u64" }), new Address(a).toScVal(), nativeToScVal(amt, { type: "i128" })])));

  const createOp = new Contract(deployment.factoryId).call(
    "create_and_fund_vault", new Address(sponsor.publicKey()).toScVal(), xdr.ScVal.scvBytes(Uint8Array.from(randomBytes(32))),
    xdr.ScVal.scvBytes(hexToBytes(body.cfoPqPkHashHex)),
    body.cfoPasskeyPkHex ? xdr.ScVal.scvBytes(hexToBytes(body.cfoPasskeyPkHex)) : xdr.ScVal.scvVoid(),
    xdr.ScVal.scvBytes(Uint8Array.from(createHash("sha256").update(trustedRpId).digest())),
    xdr.ScVal.scvBool(false), nativeToScVal(quorum, { type: "u32" }),
    new Address(body.proposerPublicKey).toScVal(), new Address(body.auditorPublicKey).toScVal(),
    new Address(XLM_SAC_TESTNET).toScVal(), new Address(USDC_SAC_TESTNET).toScVal(),
    ocfg, nativeToScVal(timelock, { type: "u64" }), nativeToScVal(pqFloor, { type: "i128" }), lanes, depScVal,
  );
  const prep = await prepareTxWithSponsor(createOp, undefined, sponsor);
  const deployed = await submitAndConfirmTx(TransactionBuilder.fromXDR(prep.txXdrBase64, TESTNET_PASSPHRASE) as Transaction, true, sponsor);
  const vaultId = String(deployed.returnValue);
  registerVerifiedVault(vaultId);
  return { ok: true as const, vaultId, txHash: deployed.hash, seedTxHashes: [deployed.hash], usdcSeeded: usdcReady };
}
