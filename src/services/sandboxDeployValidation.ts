import { StrKey } from "@stellar/stellar-sdk";
import { isPlainRecord, SAFE_RX } from "@/domain/storageAdapter";
import { HttpGuardError } from "./rateLimiter";

export interface WizardLaneSpec {
  label: string;
  singleTxCapUsdCents: number;
  dailyCapUsdCents: number;
  maxTxPerDay: number;
}

export interface DeploySandboxInput {
  cfoPqPkHashHex: string;
  cfoPasskeyPkHex: string | null;
  proposerPublicKey: string;
  delegate1PublicKey: string;
  delegate2PublicKey: string;
  auditorPublicKey: string;
  depositorPublicKey?: string;
  cosignerPublicKey?: string;
  vendor1PublicKey: string;
  vendor2PublicKey: string;
  quorumThreshold?: number;
  timelockSecs?: number;
  pqOnlyUsdCents?: number;
  laneSpecs?: WizardLaneSpec[];
}

const REQ_KEYS = [
  "proposerPublicKey",
  "delegate1PublicKey",
  "delegate2PublicKey",
  "auditorPublicKey",
  "vendor1PublicKey",
  "vendor2PublicKey",
] as const;

function checkBound(v: unknown, name: string, min: number, max: number) {
  if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)) {
    throw new HttpGuardError(400, `${name} must be finite within ${min}..${max}`);
  }
}

export function assertValidDeployInput(raw: unknown): DeploySandboxInput {
  if (!isPlainRecord(raw)) {
    throw new HttpGuardError(400, "Deploy payload must be a JSON object");
  }
  if (typeof raw.cfoPqPkHashHex !== "string" || !SAFE_RX.hex64.test(raw.cfoPqPkHashHex)) {
    throw new HttpGuardError(400, "Invalid CFO ML-DSA-65 digest");
  }
  if (
    raw.cfoPasskeyPkHex !== null &&
    (typeof raw.cfoPasskeyPkHex !== "string" || !/^04[0-9a-fA-F]{128}$/.test(raw.cfoPasskeyPkHex))
  ) {
    throw new HttpGuardError(400, "Invalid P-256 pk");
  }
  for (const k of REQ_KEYS) {
    if (typeof raw[k] !== "string" || !StrKey.isValidEd25519PublicKey(raw[k] as string)) {
      throw new HttpGuardError(400, `Invalid Stellar role key: ${k}`);
    }
  }
  for (const opt of ["depositorPublicKey", "cosignerPublicKey"] as const) {
    if (
      raw[opt] !== undefined &&
      (typeof raw[opt] !== "string" || !StrKey.isValidEd25519PublicKey(raw[opt] as string))
    ) {
      throw new HttpGuardError(400, `Invalid optional key: ${opt}`);
    }
  }
  const d = raw as unknown as DeploySandboxInput;
  if (d.proposerPublicKey === d.auditorPublicKey) {
    throw new HttpGuardError(400, "Proposer and Auditor must be distinct");
  }
  const roleCollision =
    d.delegate1PublicKey === d.proposerPublicKey ||
    d.delegate1PublicKey === d.auditorPublicKey ||
    d.delegate2PublicKey === d.proposerPublicKey ||
    d.delegate2PublicKey === d.auditorPublicKey;
  if (roleCollision) {
    throw new HttpGuardError(400, "Operational delegates must differ from Proposer and Auditor");
  }
  checkBound(raw.quorumThreshold, "quorumThreshold", 1, 3);
  checkBound(raw.timelockSecs, "timelockSecs", 30, 86_400);
  checkBound(raw.pqOnlyUsdCents, "pqOnlyUsdCents", 100, 10_000_000);
  if (raw.laneSpecs !== undefined) {
    if (!Array.isArray(raw.laneSpecs) || raw.laneSpecs.length !== 3) {
      throw new HttpGuardError(400, "Exactly 3 department lanes required");
    }
    for (const s of raw.laneSpecs) {
      if (!isPlainRecord(s) || typeof s.label !== "string" || !s.label.trim()) {
        throw new HttpGuardError(400, "Invalid laneSpec");
      }
      checkBound(s.singleTxCapUsdCents, "laneSpecs.singleTxCapUsdCents", 100, 50_000_000);
      checkBound(s.dailyCapUsdCents, "laneSpecs.dailyCapUsdCents", 100, 200_000_000);
      checkBound(s.maxTxPerDay, "laneSpecs.maxTxPerDay", 1, 100);
    }
  }
  return d;
}
