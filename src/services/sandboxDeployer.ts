import { createHash, randomBytes } from "node:crypto";
import { Address, Asset, Contract, Operation, StrKey, Transaction, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { REDSTONE_ADAPTER_TESTNET, REFLECTOR_CEX_TESTNET, TESTNET_PASSPHRASE, USDC_ISSUER_TESTNET, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { hexToBytes } from "@/adapters/crypto";
import { getRpcServer } from "@/adapters/stellarRpc";
import { laneInitToScVal, oracleCfgToScVal } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import { isPlainRecord, SAFE_RX } from "@/domain/storageAdapter";
import { HttpGuardError } from "./rateLimiter";
import { registerVerifiedVault } from "./relayValidator";
import { fetchAccountBalances, getSandboxSponsor, prepareTxWithSponsor, submitAndConfirmTx } from "./serverSponsor";

export interface WizardLaneSpec { label: string; singleTxCapUsdCents: number; dailyCapUsdCents: number; maxTxPerDay: number }
export interface DeploySandboxInput {
  cfoPqPkHashHex: string; cfoPasskeyPkHex: string | null; proposerPublicKey: string; delegate1PublicKey: string; delegate2PublicKey: string;
  auditorPublicKey: string; depositorPublicKey?: string; cosignerPublicKey?: string; vendor1PublicKey: string; vendor2PublicKey: string;
  quorumThreshold?: number; timelockSecs?: number; pqOnlyUsdCents?: number; laneSpecs?: WizardLaneSpec[];
}

const REQ_KEYS = ["proposerPublicKey", "delegate1PublicKey", "delegate2PublicKey", "auditorPublicKey", "vendor1PublicKey", "vendor2PublicKey"] as const;
const checkBound = (v: unknown, name: string, min: number, max: number) => {
  if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)) throw new HttpGuardError(400, `${name} must be finite within ${min}..${max}`);
};

export function assertValidDeployInput(raw: unknown): DeploySandboxInput {
  if (!isPlainRecord(raw)) throw new HttpGuardError(400, "Deploy payload must be a JSON object");
  if (typeof raw.cfoPqPkHashHex !== "string" || !SAFE_RX.hex64.test(raw.cfoPqPkHashHex)) throw new HttpGuardError(400, "Invalid CFO ML-DSA-65 digest");
  if (raw.cfoPasskeyPkHex !== null && (typeof raw.cfoPasskeyPkHex !== "string" || !/^04[0-9a-fA-F]{128}$/.test(raw.cfoPasskeyPkHex))) throw new HttpGuardError(400, "Invalid P-256 pk");
  for (const k of REQ_KEYS) if (typeof raw[k] !== "string" || !StrKey.isValidEd25519PublicKey(raw[k] as string)) throw new HttpGuardError(400, `Invalid Stellar role key: ${k}`);
  for (const opt of ["depositorPublicKey", "cosignerPublicKey"] as const) if (raw[opt] !== undefined && (typeof raw[opt] !== "string" || !StrKey.isValidEd25519PublicKey(raw[opt] as string))) throw new HttpGuardError(400, `Invalid optional key: ${opt}`);
  const d = raw as unknown as DeploySandboxInput;
  if (d.proposerPublicKey === d.auditorPublicKey) throw new HttpGuardError(400, "Proposer and Auditor must be distinct");
  if (d.delegate1PublicKey === d.proposerPublicKey || d.delegate1PublicKey === d.auditorPublicKey || d.delegate2PublicKey === d.proposerPublicKey || d.delegate2PublicKey === d.auditorPublicKey) throw new HttpGuardError(400, "Operational delegates must differ from Proposer and Auditor");
  checkBound(raw.quorumThreshold, "quorumThreshold", 1, 3); checkBound(raw.timelockSecs, "timelockSecs", 30, 86_400); checkBound(raw.pqOnlyUsdCents, "pqOnlyUsdCents", 100, 10_000_000);
  if (raw.laneSpecs !== undefined) {
    if (!Array.isArray(raw.laneSpecs) || raw.laneSpecs.length !== 3) throw new HttpGuardError(400, "Exactly 3 department lanes required");
    for (const s of raw.laneSpecs) {
      if (!isPlainRecord(s) || typeof s.label !== "string" || !s.label.trim()) throw new HttpGuardError(400, "Invalid laneSpec");
      checkBound(s.singleTxCapUsdCents, "laneSpecs.singleTxCapUsdCents", 100, 50_000_000); checkBound(s.dailyCapUsdCents, "laneSpecs.dailyCapUsdCents", 100, 200_000_000); checkBound(s.maxTxPerDay, "laneSpecs.maxTxPerDay", 1, 100);
    }
  }
  return d;
}

export async function deployIsolatedSandboxServer(rawBody: DeploySandboxInput, trustedRpId = "localhost") {
  if (!deployment.factoryId) throw new HttpGuardError(500, "VaultFactory address not configured");
  const body = assertValidDeployInput(rawBody);
  const [sponsor, srv] = [await getSandboxSponsor(2300), getRpcServer()];
  const [, latest, bal] = await Promise.all([srv.getAccount(sponsor.publicKey()), srv.getLatestLedger(), fetchAccountBalances(sponsor.publicKey())]);
  const accts: Array<[string, string]> = [[body.proposerPublicKey, "5"], [body.delegate1PublicKey, "5"], [body.delegate2PublicKey, "5"], [body.vendor1PublicKey, "8"], [body.vendor2PublicKey, "8"], ...(body.depositorPublicKey ? [[body.depositorPublicKey, "150"] as [string, string]] : []), ...(body.cosignerPublicKey ? [[body.cosignerPublicKey, "5"] as [string, string]] : [])];
  const [needSwap, usdcAsset] = [bal.usdc < 15, new Asset("USDC", USDC_ISSUER_TESTNET)];

  const submitClassic = async (withUsdcSwap: boolean) => {
    const b = new TransactionBuilder(await srv.getAccount(sponsor.publicKey()), { fee: "100000", networkPassphrase: TESTNET_PASSPHRASE });
    for (const [destination, startingBalance] of accts) b.addOperation(Operation.createAccount({ destination, startingBalance }));
    if (withUsdcSwap && !bal.hasUsdcTrust) b.addOperation(Operation.changeTrust({ asset: usdcAsset, source: sponsor.publicKey() }));
    if (withUsdcSwap && needSwap) b.addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "500", destination: sponsor.publicKey(), destAsset: usdcAsset, destAmount: "15.0000000", path: [], source: sponsor.publicKey() }));
    const tx = b.setTimeout(90).build(); tx.sign(sponsor);
    await submitAndConfirmTx(tx, false);
  };
  let usdcReady = !needSwap;
  if (needSwap) { try { await submitClassic(true); usdcReady = true; } catch { await submitClassic(false); usdcReady = false; } } else await submitClassic(false);

  const [expiry, x402M, l103Recips] = [latest.sequence + 50_000, deployment.showcaseLanes?.[2]?.recipients?.[0], [body.vendor1PublicKey, body.vendor2PublicKey]];
  if (x402M && StrKey.isValidEd25519PublicKey(x402M) && !l103Recips.includes(x402M)) l103Recips.push(x402M);
  const spec = (idx: number, fbLabel: string, fbSingle: number, fbDaily: number, fbMax: number) => {
    const s = body.laneSpecs?.[idx]; if (!s) return { label: fbLabel, singleTxCapUsdCents: fbSingle, dailyCapUsdCents: fbDaily, maxTxPerDay: fbMax };
    const singleTxCapUsdCents = Math.min(50_000_000, Math.max(100, Math.round(s.singleTxCapUsdCents)));
    return { label: s.label.replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 28) || fbLabel, singleTxCapUsdCents, dailyCapUsdCents: Math.min(200_000_000, Math.max(singleTxCapUsdCents, Math.round(s.dailyCapUsdCents))), maxTxPerDay: Math.min(100, Math.max(1, Math.round(s.maxTxPerDay))) };
  };
  const lanes = xdr.ScVal.scvVec([
    laneInitToScVal({ laneId: 101, ...spec(0, "Engineering", 1000, 3000, 5), delegate: body.delegate1PublicKey, expiresAtLedger: expiry, autoTrip: true, frozen: false }, [body.vendor1PublicKey]),
    laneInitToScVal({ laneId: 102, ...spec(1, "Operations", 2500, 15000, 10), delegate: body.delegate2PublicKey, expiresAtLedger: expiry, autoTrip: true, frozen: false }, [body.vendor1PublicKey, body.vendor2PublicKey]),
    laneInitToScVal({ laneId: 103, ...spec(2, "AI Compute", 5000, 25000, 10), delegate: body.delegate2PublicKey, expiresAtLedger: expiry, autoTrip: true, frozen: false }, l103Recips),
  ]);
  const deposits: Array<[bigint, string, bigint]> = [[101n, XLM_SAC_TESTNET, 2_000_000_000n], [102n, XLM_SAC_TESTNET, 8_000_000_000n], [103n, XLM_SAC_TESTNET, 2_500_000_000n], ...(usdcReady ? [[101n, USDC_SAC_TESTNET, 50_000_000n] as [bigint, string, bigint], [102n, USDC_SAC_TESTNET, 100_000_000n] as [bigint, string, bigint]] : [])];
  const ocfg = oracleCfgToScVal({ reflector: REFLECTOR_CEX_TESTNET, redstone: REDSTONE_ADAPTER_TESTNET, maxReflectorAgeSecs: 1800, maxRedstoneAgeSecs: 3600, maxDeviationBps: 200, minUsdcMicro: 98_500_000, maxUsdcMicro: 101_500_000, strictDualOracle: false });

  const prep = await prepareTxWithSponsor(new Contract(deployment.factoryId).call(
    "create_and_fund_vault", new Address(sponsor.publicKey()).toScVal(), xdr.ScVal.scvBytes(Uint8Array.from(randomBytes(32))), xdr.ScVal.scvBytes(hexToBytes(body.cfoPqPkHashHex)),
    body.cfoPasskeyPkHex ? xdr.ScVal.scvBytes(hexToBytes(body.cfoPasskeyPkHex)) : xdr.ScVal.scvVoid(), xdr.ScVal.scvBytes(Uint8Array.from(createHash("sha256").update(trustedRpId).digest())),
    xdr.ScVal.scvBool(false), nativeToScVal(Math.min(3, Math.max(1, Math.round(body.quorumThreshold ?? 1))), { type: "u32" }), new Address(body.proposerPublicKey).toScVal(),
    new Address(body.auditorPublicKey).toScVal(), new Address(XLM_SAC_TESTNET).toScVal(), new Address(USDC_SAC_TESTNET).toScVal(), ocfg,
    nativeToScVal(BigInt(Math.min(86_400, Math.max(30, Math.round(body.timelockSecs ?? 45)))), { type: "u64" }), nativeToScVal(BigInt(Math.min(10_000_000, Math.max(100, Math.round(body.pqOnlyUsdCents ?? 10_000)))), { type: "i128" }),
    lanes, xdr.ScVal.scvVec(deposits.map(([l, a, amt]) => xdr.ScVal.scvVec([nativeToScVal(l, { type: "u64" }), new Address(a).toScVal(), nativeToScVal(amt, { type: "i128" })]))),
  ), undefined, sponsor);
  const deployed = await submitAndConfirmTx(TransactionBuilder.fromXDR(prep.txXdrBase64, TESTNET_PASSPHRASE) as Transaction, true, sponsor);
  const vaultId = String(deployed.returnValue);
  registerVerifiedVault(vaultId);
  return { ok: true as const, vaultId, txHash: deployed.hash, seedTxHashes: [deployed.hash], usdcSeeded: usdcReady };
}
