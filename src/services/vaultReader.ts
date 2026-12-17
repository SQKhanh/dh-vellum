import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { bytesToHex } from "@/adapters/crypto";
import {
  fetchEventsClamped,
  fetchLedgerEntriesChunked,
  getLedgerTelemetry,
  probeVaultLedgerPulse,
} from "@/adapters/stellarRpc";
import {
  buildContractKey,
  buildInstanceKey,
  decodeInstanceMap,
  decodeLedgerEntry,
} from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import type { TtlEntryView, VaultState } from "@/domain/types";
import { decodeVaultEvent, readChainlinkRefs, readOracleSnapshot, toNum } from "./oracleReader";
import {
  parseVaultDisbursements,
  parseVaultIncidents,
  parseVaultLanes,
  parseVaultSigners,
  valToHex,
  type DecodedTagCell,
} from "./vaultLedgerDecode";

interface CachedVaultRecord {
  ledgerSeq: number;
  fetchedAtMs: number;
  state: VaultState;
}

const vaultCache = new Map<string, CachedVaultRecord>();
const inFlightLoads = new Map<string, Promise<VaultState>>();

export function clearVaultCache(vaultId?: string, net?: "testnet" | "mainnet"): void {
  if (!vaultId) {
    vaultCache.clear();
  } else if (net) {
    vaultCache.delete(`${net}:${vaultId}`);
  } else {
    vaultCache.delete(`testnet:${vaultId}`);
    vaultCache.delete(`mainnet:${vaultId}`);
  }
}

const u64k = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });
const sym = xdr.ScVal.scvSymbol;

const laneKeys = (
  vaultId: string,
  id: number,
  xlmSac: string,
  usdcSac: string,
  day: number,
): xdr.LedgerKey[] => [
  buildContractKey(vaultId, [sym("LaneCfg"), u64k(id)]),
  buildContractKey(vaultId, [sym("LaneBal"), u64k(id), new Address(xlmSac).toScVal()]),
  buildContractKey(vaultId, [sym("LaneBal"), u64k(id), new Address(usdcSac).toScVal()]),
  buildContractKey(vaultId, [sym("DailySpend"), u64k(id), u64k(day)]),
  buildContractKey(vaultId, [sym("LaneRecipients"), u64k(id)]),
];

async function fetchFreshVaultState(
  vaultId: string,
  network: "testnet" | "mainnet" = "testnet",
): Promise<VaultState> {
  const [ledger, instEntries] = await Promise.all([
    getLedgerTelemetry(network),
    fetchLedgerEntriesChunked([buildInstanceKey(vaultId)], network),
  ]);
  if (instEntries.length === 0) {
    throw new Error(`Vault ContractInstance not found for ${vaultId}`);
  }
  const inst = decodeInstanceMap(instEntries[0]);
  const cfg = inst.storage.Config;
  const cnt = inst.storage.Counters;
  const ocfg = inst.storage.OracleCfg;
  if (!cfg || !cnt || !ocfg) {
    throw new Error(`Malformed VellumVault instance storage on ${vaultId}`);
  }

  const xlmSac = String(cfg.xlm_sac);
  const usdcSac = String(cfg.usdc_sac);
  const laneCount = toNum(cnt.lane_count);
  const nextDisb = toNum(cnt.next_disbursement_id);
  const nextInc = toNum(cnt.next_incident_id);
  const signerCount = toNum(cnt.signer_count);
  const day = Math.floor(ledger.closeTimeSec / 86_400);
  const disbStart = Math.max(0, nextDisb - 40);
  const incStart = Math.max(0, nextInc - 30);

  const xlmBalKey = buildContractKey(xlmSac, [sym("Balance"), new Address(vaultId).toScVal()]);
  const usdcBalKey = buildContractKey(usdcSac, [sym("Balance"), new Address(vaultId).toScVal()]);
  const xlmBalB64 = xlmBalKey.toXDR("base64");
  const usdcBalB64 = usdcBalKey.toXDR("base64");
  const specIds = laneCount > 0 ? [101, 102, 103] : [];

  const k2: xdr.LedgerKey[] = [
    buildContractKey(vaultId, [sym("TotalAlloc"), new Address(xlmSac).toScVal()]),
    buildContractKey(vaultId, [sym("TotalAlloc"), new Address(usdcSac).toScVal()]),
    xlmBalKey,
    usdcBalKey,
    ...Array.from({ length: laneCount }, (_, i) => buildContractKey(vaultId, [sym("LaneIndex"), u64k(i)])),
    ...Array.from({ length: signerCount }, (_, i) => buildContractKey(vaultId, [sym("CfoSignerAt"), u64k(i)])),
    ...Array.from({ length: nextDisb - disbStart }, (_, i) =>
      buildContractKey(vaultId, [sym("Disbursement"), u64k(disbStart + i)]),
    ),
    ...Array.from({ length: nextInc - incStart }, (_, i) =>
      buildContractKey(vaultId, [sym("Incident"), u64k(incStart + i)]),
    ),
    ...specIds.flatMap((id) => laneKeys(vaultId, id, xlmSac, usdcSac, day)),
  ];

  const [persEntries, xlmOracle, usdcOracle, chainlinkRefs, rawEvents] = await Promise.all([
    fetchLedgerEntriesChunked(k2, network),
    readOracleSnapshot(vaultId, xlmSac, "XLM", network),
    readOracleSnapshot(vaultId, usdcSac, "USDC", network),
    readChainlinkRefs(network),
    fetchEventsClamped([vaultId], ledger.oldestLedger, ledger.sequence, 120_000, network).catch(
      () => [],
    ),
  ]);

  const byTag = new Map<string, DecodedTagCell>();
  const sacBals = new Map<string, bigint>();
  const laneIds: number[] = [];
  const signerHashes: Uint8Array[] = [];

  const ingest = (list: Awaited<ReturnType<typeof fetchLedgerEntriesChunked>>) => {
    for (const raw of list) {
      const dec = decodeLedgerEntry(raw);
      const k = Array.isArray(dec.key) ? dec.key : [];
      const tag = String(k[0] ?? "");
      if (tag === "Balance") {
        const amt = BigInt((dec.val as { amount?: bigint | number | string } | null)?.amount ?? 0n);
        if (dec.keyB64 === usdcBalB64) {
          sacBals.set("USDC", amt);
        } else if (dec.keyB64 === xlmBalB64) {
          sacBals.set("XLM", amt);
        }
        continue;
      }
      const keySuffix = k
        .slice(1)
        .map((x) => (x instanceof Uint8Array ? bytesToHex(x) : String(x)))
        .join(":");
      byTag.set(`${tag}:${keySuffix}`, { val: dec.val, liveUntil: dec.liveUntil });
      if (tag === "LaneIndex") {
        laneIds.push(toNum(dec.val));
      }
      if (tag === "CfoSignerAt" && dec.val instanceof Uint8Array) {
        signerHashes.push(dec.val);
      }
    }
  };

  ingest(persEntries);
  const k3 = [
    ...signerHashes.map((h) => buildContractKey(vaultId, [sym("CfoSigner"), xdr.ScVal.scvBytes(h)])),
    ...laneIds
      .filter((id) => !specIds.includes(id))
      .flatMap((id) => laneKeys(vaultId, id, xlmSac, usdcSac, day)),
  ];
  if (k3.length > 0) {
    ingest(await fetchLedgerEntriesChunked(k3, network));
  }

  const totalAllocXlm = BigInt(
    (byTag.get(`TotalAlloc:${xlmSac}`)?.val as bigint | string | undefined) ?? 0,
  );
  const totalAllocUsdc = BigInt(
    (byTag.get(`TotalAlloc:${usdcSac}`)?.val as bigint | string | undefined) ?? 0,
  );
  const sacXlm = sacBals.get("XLM") ?? 0n;
  const sacUsdc = sacBals.get("USDC") ?? 0n;

  const lanes = parseVaultLanes(vaultId, laneIds, day, xlmSac, usdcSac, byTag);
  const cfoSigners = parseVaultSigners(signerHashes, byTag);
  const disbursements = parseVaultDisbursements(nextDisb, disbStart, xlmSac, usdcSac, byTag);
  const incidents = parseVaultIncidents(nextInc, incStart, byTag);

  const mkTtl = (
    label: string,
    keyType: "Instance" | "Persistent",
    live: number,
  ): TtlEntryView => {
    const rem = Math.max(0, live - ledger.sequence);
    return {
      label,
      keyType,
      liveUntilLedger: live,
      remainingLedgers: rem,
      estimatedDaysRemaining: Math.round(((rem * 5) / 86_400) * 10) / 10,
    };
  };

  const isShowcase = network === "testnet" && vaultId === deployment.showcaseVaultId;
  const state: VaultState = {
    vaultId,
    wasmHashHex: inst.wasmHashHex,
    isShowcase,
    config: {
      cfoPqPkHashHex: valToHex(cfg.cfo_pq_pk_hash),
      cfoPasskeyPkHex: cfg.cfo_passkey_pk ? valToHex(cfg.cfo_passkey_pk) : null,
      webauthnRpIdHashHex: cfg.webauthn_rp_id_hash ? valToHex(cfg.webauthn_rp_id_hash) : null,
      requireWebauthnUv: Boolean(cfg.require_webauthn_uv),
      quorumThreshold: Math.max(1, toNum(cfg.quorum_threshold)),
      proposer: String(cfg.proposer ?? ""),
      auditor: String(cfg.auditor ?? ""),
      xlmSac,
      usdcSac,
      timelockSecs: toNum(cfg.timelock_secs),
      pqOnlyUsdCents: toNum(cfg.pq_only_usd_cents),
      globalFrozen: Boolean(cfg.global_frozen),
    },
    oracleCfg: {
      reflector: String(ocfg.reflector ?? ""),
      redstone: String(ocfg.redstone ?? ""),
      maxReflectorAgeSecs: toNum(ocfg.max_reflector_age_secs),
      maxRedstoneAgeSecs: toNum(ocfg.max_redstone_age_secs),
      maxDeviationBps: toNum(ocfg.max_deviation_bps),
      minUsdcMicro: toNum(ocfg.min_usdc_micro),
      maxUsdcMicro: toNum(ocfg.max_usdc_micro),
      strictDualOracle: Boolean(ocfg.strict_dual_oracle),
    },
    govNonce: toNum(cnt.gov_nonce),
    lastTtlBumpLedger: toNum(cnt.last_ttl_bump_ledger),
    totalAllocXlmStroops: totalAllocXlm.toString(),
    totalAllocUsdcStroops: totalAllocUsdc.toString(),
    sacXlmStroops: sacXlm.toString(),
    sacUsdcStroops: sacUsdc.toString(),
    unallocatedXlmStroops: (sacXlm > totalAllocXlm ? sacXlm - totalAllocXlm : 0n).toString(),
    unallocatedUsdcStroops: (sacUsdc > totalAllocUsdc ? sacUsdc - totalAllocUsdc : 0n).toString(),
    cfoSigners,
    lanes,
    disbursements,
    incidents,
    xlmOracle,
    usdcOracle,
    chainlinkRefs,
    ledger,
    ttlEntries: [
      mkTtl("Vault Instance (Config / Counters)", "Instance", inst.liveUntil || ledger.sequence),
      ...lanes.map((l) =>
        mkTtl(`LaneCfg #${l.laneId}`, "Persistent", byTag.get(`LaneCfg:${l.laneId}`)?.liveUntil ?? ledger.sequence),
      ),
      ...disbursements.slice(0, 3).map((d) =>
        mkTtl(`Disbursement #${d.id}`, "Persistent", byTag.get(`Disbursement:${d.id}`)?.liveUntil ?? ledger.sequence),
      ),
    ],
    recentEvents: rawEvents.map((e) => decodeVaultEvent(vaultId, xlmSac, usdcSac, e)).reverse(),
    seedTxHashes: isShowcase ? deployment.seedTxHashes : {},
  };

  const prev = vaultCache.get(`${network}:${vaultId}`);
  if (!prev || ledger.sequence >= prev.ledgerSeq) {
    vaultCache.set(`${network}:${vaultId}`, {
      ledgerSeq: ledger.sequence,
      fetchedAtMs: Date.now(),
      state,
    });
  }
  return state;
}

export async function loadVaultState(
  vaultId: string,
  opts?: { forceRefresh?: boolean; network?: "testnet" | "mainnet" },
): Promise<VaultState> {
  const network = opts?.network ?? "testnet";
  const key = `${network}:${vaultId}`;
  if (!opts?.forceRefresh) {
    const cached = vaultCache.get(key);
    if (cached && Date.now() - cached.fetchedAtMs < 2_500) {
      return cached.state;
    }
    const inflight = inFlightLoads.get(key);
    if (inflight) {
      return inflight;
    }
  }
  const p = fetchFreshVaultState(vaultId, network).finally(() => {
    if (inFlightLoads.get(key) === p) {
      inFlightLoads.delete(key);
    }
  });
  inFlightLoads.set(key, p);
  return p;
}

export const checkVaultPulse = (
  vaultId: string,
  sinceLedger: number,
  network: "testnet" | "mainnet" = "testnet",
) => probeVaultLedgerPulse(vaultId, sinceLedger, network);
