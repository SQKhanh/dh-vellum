import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { bytesToHex, encodeMuxedContractAddress } from "@/adapters/crypto";
import {
  fetchEventsClamped, fetchLedgerEntriesChunked, getLedgerTelemetry, probeVaultLedgerPulse,
} from "@/adapters/stellarRpc";
import { buildContractKey, buildInstanceKey, decodeInstanceMap, decodeLedgerEntry } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import { errorLabel } from "@/domain/policyMath";
import type {
  ApprovalKindLabel, CfoSignerView, DisbursementView, IncidentItem,
  ProposalStatus, SubAccountLane, TtlEntryView, VaultState,
} from "@/domain/types";
import { decodeVaultEvent, readChainlinkRefs, readOracleSnapshot, toNum } from "./oracleReader";

const SWR_WINDOW_MS = 2_500;
const STATUS_MAP: ProposalStatus[] = ["Pending", "Approved", "Executed", "Cancelled"];
const APPR_MAP: Record<number, ApprovalKindLabel> = {
  1: "ML-DSA-65", 2: "Sandbox P-256", 3: "WebAuthn P-256", 4: "Hardware Cosigner",
};
const SIGNER_MAP: Record<number, CfoSignerView["kind"]> = {
  1: "ML-DSA-65", 2: "P-256 / WebAuthn", 3: "Hardware Address",
};
const toHex = (v: unknown): string => {
  if (!v) return "";
  if (typeof v === "string") return v;
  if (v instanceof Uint8Array) return bytesToHex(v);
  if (Array.isArray(v)) return bytesToHex(Uint8Array.from(v as number[]));
  return "";
};

const vaultCache = new Map<string, { ledgerSeq: number; fetchedAtMs: number; state: VaultState }>();
const inFlightLoads = new Map<string, Promise<VaultState>>();

export function clearVaultCache(vaultId?: string, network?: "testnet" | "mainnet"): void {
  if (!vaultId) { vaultCache.clear(); return; }
  if (network) { vaultCache.delete(`${network}:${vaultId}`); return; }
  vaultCache.delete(`testnet:${vaultId}`);
  vaultCache.delete(`mainnet:${vaultId}`);
}

const u64k = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });
const sym = xdr.ScVal.scvSymbol;

function buildLaneKeys(keys: xdr.LedgerKey[], vaultId: string, id: number, xlmSac: string, usdcSac: string, day: number) {
  keys.push(
    buildContractKey(vaultId, [sym("LaneCfg"), u64k(id)]),
    buildContractKey(vaultId, [sym("LaneBal"), u64k(id), new Address(xlmSac).toScVal()]),
    buildContractKey(vaultId, [sym("LaneBal"), u64k(id), new Address(usdcSac).toScVal()]),
    buildContractKey(vaultId, [sym("DailySpend"), u64k(id), u64k(day)]),
    buildContractKey(vaultId, [sym("LaneRecipients"), u64k(id)]),
  );
}

async function fetchFreshVaultState(vaultId: string, network: "testnet" | "mainnet" = "testnet"): Promise<VaultState> {
  // Hop 1: Ledger telemetry + Vault ContractInstance (Config, Counters, OracleCfg, Instance TTL) in parallel
  const [ledger, instEntries] = await Promise.all([
    getLedgerTelemetry(network),
    fetchLedgerEntriesChunked([buildInstanceKey(vaultId)], network),
  ]);
  if (instEntries.length === 0) throw new Error(`Vault ContractInstance not found for ${vaultId}`);
  const inst = decodeInstanceMap(instEntries[0]);
  const [cfgRaw, cntRaw, ocfgRaw] = [inst.storage.Config, inst.storage.Counters, inst.storage.OracleCfg];
  if (!cfgRaw || !cntRaw || !ocfgRaw) throw new Error(`Malformed VellumVault instance storage on ${vaultId}`);

  const [xlmSac, usdcSac] = [String(cfgRaw.xlm_sac), String(cfgRaw.usdc_sac)];
  const [laneCount, nextDisb, nextInc, signerCount] = [
    toNum(cntRaw.lane_count), toNum(cntRaw.next_disbursement_id), toNum(cntRaw.next_incident_id), toNum(cntRaw.signer_count),
  ];
  const day = Math.floor(ledger.closeTimeSec / 86_400);
  const disbStart = Math.max(0, nextDisb - 40);
  const incStart = Math.max(0, nextInc - 30);

  // Hop 2: Single batched getLedgerEntries (alloc, SAC balances, LaneIndex, CfoSignerAt, Disbursements, Incidents + speculative lanes 101..103)
  // in parallel with Oracle snapshots, Chainlink refs, and contract events
  const xlmBalKey = buildContractKey(xlmSac, [sym("Balance"), new Address(vaultId).toScVal()]);
  const usdcBalKey = buildContractKey(usdcSac, [sym("Balance"), new Address(vaultId).toScVal()]);
  const [xlmBalB64, usdcBalB64] = [xlmBalKey.toXDR("base64"), usdcBalKey.toXDR("base64")];
  const k2: xdr.LedgerKey[] = [
    buildContractKey(vaultId, [sym("TotalAlloc"), new Address(xlmSac).toScVal()]),
    buildContractKey(vaultId, [sym("TotalAlloc"), new Address(usdcSac).toScVal()]),
    xlmBalKey,
    usdcBalKey,
  ];
  for (let i = 0; i < laneCount; i++) k2.push(buildContractKey(vaultId, [sym("LaneIndex"), u64k(i)]));
  for (let i = 0; i < signerCount; i++) k2.push(buildContractKey(vaultId, [sym("CfoSignerAt"), u64k(i)]));
  for (let id = disbStart; id < nextDisb; id++) k2.push(buildContractKey(vaultId, [sym("Disbursement"), u64k(id)]));
  for (let id = incStart; id < nextInc; id++) k2.push(buildContractKey(vaultId, [sym("Incident"), u64k(id)]));
  const specIds = laneCount > 0 ? [101, 102, 103] : [];
  for (const id of specIds) buildLaneKeys(k2, vaultId, id, xlmSac, usdcSac, day);

  const [persEntries, xlmOracle, usdcOracle, chainlinkRefs, rawEvents] = await Promise.all([
    fetchLedgerEntriesChunked(k2, network),
    readOracleSnapshot(vaultId, xlmSac, "XLM", network),
    readOracleSnapshot(vaultId, usdcSac, "USDC", network),
    readChainlinkRefs(network),
    fetchEventsClamped([vaultId], ledger.oldestLedger, ledger.sequence, 120_000, network).catch(() => []),
  ]);

  const byTag = new Map<string, { val: unknown; liveUntil: number }>();
  const sacBals = new Map<string, bigint>();
  const laneIds: number[] = [];
  const signerHashes: Uint8Array[] = [];

  const ingest = (list: Awaited<ReturnType<typeof fetchLedgerEntriesChunked>>) => {
    for (const raw of list) {
      const dec = decodeLedgerEntry(raw);
      const k = Array.isArray(dec.key) ? dec.key : [];
      const tag = String(k[0] ?? "");
      if (tag === "Balance") {
        const amt = (dec.val as { amount?: bigint | number | string } | null)?.amount ?? 0n;
        if (dec.keyB64 === usdcBalB64) sacBals.set("USDC", BigInt(amt));
        else if (dec.keyB64 === xlmBalB64) sacBals.set("XLM", BigInt(amt));
        continue;
      }
      const suffix = k.slice(1).map((x) => (x instanceof Uint8Array ? bytesToHex(x) : String(x))).join(":");
      byTag.set(`${tag}:${suffix}`, { val: dec.val, liveUntil: dec.liveUntil });
      if (tag === "LaneIndex") laneIds.push(toNum(dec.val));
      if (tag === "CfoSignerAt" && dec.val instanceof Uint8Array) signerHashes.push(dec.val);
    }
  };
  ingest(persEntries);

  // Hop 3 (only if custom lane IDs or CfoSigner hashes need dereferencing)
  const k3: xdr.LedgerKey[] = [];
  for (const h of signerHashes) k3.push(buildContractKey(vaultId, [sym("CfoSigner"), xdr.ScVal.scvBytes(h)]));
  for (const id of laneIds) if (!specIds.includes(id)) buildLaneKeys(k3, vaultId, id, xlmSac, usdcSac, day);
  if (k3.length > 0) ingest(await fetchLedgerEntriesChunked(k3, network));

  const totalAllocXlm = BigInt((byTag.get(`TotalAlloc:${xlmSac}`)?.val as bigint | string | undefined) ?? 0);
  const totalAllocUsdc = BigInt((byTag.get(`TotalAlloc:${usdcSac}`)?.val as bigint | string | undefined) ?? 0);
  const sacXlm = sacBals.get("XLM") ?? 0n;
  const sacUsdc = sacBals.get("USDC") ?? 0n;

  const lanes: SubAccountLane[] = laneIds.sort((a, b) => a - b).flatMap((id) => {
    const cfg = byTag.get(`LaneCfg:${id}`)?.val as Record<string, unknown> | undefined;
    if (!cfg) return [];
    const daily = byTag.get(`DailySpend:${id}:${day}`)?.val as Record<string, unknown> | undefined;
    const recips = (byTag.get(`LaneRecipients:${id}`)?.val as unknown[] | undefined) ?? [];
    return [{
      laneId: id, label: String(cfg.label ?? `Lane #${id}`), muxedAddress: encodeMuxedContractAddress(vaultId, id),
      delegate: String(cfg.delegate ?? ""), singleTxCapUsdCents: toNum(cfg.single_tx_cap_usd_cents),
      dailyCapUsdCents: toNum(cfg.daily_cap_usd_cents), dailySpentUsdCents: toNum(daily?.usd_cents),
      dailyTxCount: toNum(daily?.tx_count), maxTxPerDay: toNum(cfg.max_tx_per_day),
      expiresAtLedger: toNum(cfg.expires_at_ledger), autoTrip: Boolean(cfg.auto_trip), frozen: Boolean(cfg.frozen),
      xlmBalanceStroops: String(byTag.get(`LaneBal:${id}:${xlmSac}`)?.val ?? 0),
      usdcBalanceStroops: String(byTag.get(`LaneBal:${id}:${usdcSac}`)?.val ?? 0),
      allowedRecipients: recips.map(String),
    }];
  });

  const cfoSigners: CfoSignerView[] = signerHashes.flatMap((h) => {
    const hex = bytesToHex(h);
    const s = byTag.get(`CfoSigner:${hex}`)?.val as Record<string, unknown> | undefined;
    if (!s) return [];
    const kc = (toNum(s.kind) as 1 | 2 | 3) || 1;
    return [{ signerHashHex: hex, kindCode: kc, kind: SIGNER_MAP[kc] ?? "ML-DSA-65", weight: toNum(s.weight), active: Boolean(s.active), addr: s.addr ? String(s.addr) : null }];
  });

  const disbursements: DisbursementView[] = [];
  for (let id = nextDisb - 1; id >= disbStart; id--) {
    const d = byTag.get(`Disbursement:${id}`)?.val as Record<string, unknown> | undefined;
    if (!d) continue;
    const itemsRaw = (d.items as Array<Record<string, unknown>> | undefined) ?? [];
    const ak = toNum(d.approval_kind);
    disbursements.push({
      id, proposer: String(d.proposer ?? ""),
      items: itemsRaw.map((it) => ({
        laneId: toNum(it.lane_id), assetAddress: String(it.asset ?? xlmSac),
        assetCode: String(it.asset ?? "") === usdcSac ? "USDC" : "XLM", to: String(it.to ?? ""), amountStroops: String(it.amount ?? 0),
      })),
      manifestHashHex: toHex(d.manifest_hash), totalUsdCents: toNum(d.total_usd_cents_at_proposal),
      createdTs: toNum(d.created_ts), executableAfterTs: toNum(d.executable_after_ts), expiresAtTs: toNum(d.expires_at_ts),
      status: STATUS_MAP[toNum(d.status)] ?? "Pending", approvalWeight: toNum(d.approval_weight),
      pqApproved: Boolean(d.pq_approved), approvalKind: APPR_MAP[ak] ?? null,
    });
  }

  const incidents: IncidentItem[] = [];
  for (let id = nextInc - 1; id >= incStart; id--) {
    const inc = byTag.get(`Incident:${id}`)?.val as Record<string, unknown> | undefined;
    if (!inc) continue;
    const reasonCode = toNum(inc.reason_code);
    incidents.push({ id, laneId: toNum(inc.lane_id), actor: String(inc.actor ?? ""), assetAddress: String(inc.asset ?? ""), to: String(inc.to ?? ""), amountStroops: String(inc.amount ?? 0), reasonCode, reasonLabel: errorLabel(reasonCode), ts: toNum(inc.ts) });
  }

  const mkTtl = (label: string, keyType: "Instance" | "Persistent", live: number): TtlEntryView => {
    const rem = Math.max(0, live - ledger.sequence);
    return { label, keyType, liveUntilLedger: live, remainingLedgers: rem, estimatedDaysRemaining: Math.round(((rem * 5) / 86_400) * 10) / 10 };
  };
  const ttlEntries: TtlEntryView[] = [
    mkTtl("Vault Instance (Config / Counters)", "Instance", inst.liveUntil || ledger.sequence),
    ...lanes.map((l) => mkTtl(`LaneCfg #${l.laneId}`, "Persistent", byTag.get(`LaneCfg:${l.laneId}`)?.liveUntil ?? ledger.sequence)),
    ...disbursements.slice(0, 3).map((d) => mkTtl(`Disbursement #${d.id}`, "Persistent", byTag.get(`Disbursement:${d.id}`)?.liveUntil ?? ledger.sequence)),
  ];

  const isShowcase = network === "testnet" && vaultId === deployment.showcaseVaultId;
  const state: VaultState = {
    vaultId, wasmHashHex: inst.wasmHashHex, isShowcase,
    config: {
      cfoPqPkHashHex: toHex(cfgRaw.cfo_pq_pk_hash), cfoPasskeyPkHex: cfgRaw.cfo_passkey_pk ? toHex(cfgRaw.cfo_passkey_pk) : null,
      webauthnRpIdHashHex: cfgRaw.webauthn_rp_id_hash ? toHex(cfgRaw.webauthn_rp_id_hash) : null,
      requireWebauthnUv: Boolean(cfgRaw.require_webauthn_uv), quorumThreshold: Math.max(1, toNum(cfgRaw.quorum_threshold)),
      proposer: String(cfgRaw.proposer ?? ""), auditor: String(cfgRaw.auditor ?? ""), xlmSac, usdcSac,
      timelockSecs: toNum(cfgRaw.timelock_secs), pqOnlyUsdCents: toNum(cfgRaw.pq_only_usd_cents), globalFrozen: Boolean(cfgRaw.global_frozen),
    },
    oracleCfg: {
      reflector: String(ocfgRaw.reflector ?? ""), redstone: String(ocfgRaw.redstone ?? ""),
      maxReflectorAgeSecs: toNum(ocfgRaw.max_reflector_age_secs), maxRedstoneAgeSecs: toNum(ocfgRaw.max_redstone_age_secs),
      maxDeviationBps: toNum(ocfgRaw.max_deviation_bps), minUsdcMicro: toNum(ocfgRaw.min_usdc_micro),
      maxUsdcMicro: toNum(ocfgRaw.max_usdc_micro), strictDualOracle: Boolean(ocfgRaw.strict_dual_oracle),
    },
    govNonce: toNum(cntRaw.gov_nonce), lastTtlBumpLedger: toNum(cntRaw.last_ttl_bump_ledger),
    totalAllocXlmStroops: totalAllocXlm.toString(), totalAllocUsdcStroops: totalAllocUsdc.toString(),
    sacXlmStroops: sacXlm.toString(), sacUsdcStroops: sacUsdc.toString(),
    unallocatedXlmStroops: (sacXlm > totalAllocXlm ? sacXlm - totalAllocXlm : 0n).toString(),
    unallocatedUsdcStroops: (sacUsdc > totalAllocUsdc ? sacUsdc - totalAllocUsdc : 0n).toString(),
    cfoSigners, lanes, disbursements, incidents, xlmOracle, usdcOracle, chainlinkRefs, ledger, ttlEntries,
    recentEvents: rawEvents.map((e) => decodeVaultEvent(vaultId, xlmSac, usdcSac, e)).reverse(),
    seedTxHashes: isShowcase ? deployment.seedTxHashes : {},
  };
  const cacheKey = `${network}:${vaultId}`;
  const prev = vaultCache.get(cacheKey);
  if (!prev || ledger.sequence >= prev.ledgerSeq) vaultCache.set(cacheKey, { ledgerSeq: ledger.sequence, fetchedAtMs: Date.now(), state });
  return state;
}

export async function loadVaultState(vaultId: string, opts?: { forceRefresh?: boolean; network?: "testnet" | "mainnet" }): Promise<VaultState> {
  const network = opts?.network ?? "testnet";
  const cacheKey = `${network}:${vaultId}`;
  if (!opts?.forceRefresh) {
    const cached = vaultCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAtMs < SWR_WINDOW_MS) return cached.state;
    const existing = inFlightLoads.get(cacheKey);
    if (existing) return existing;
  }
  const p = fetchFreshVaultState(vaultId, network).finally(() => {
    if (inFlightLoads.get(cacheKey) === p) inFlightLoads.delete(cacheKey);
  });
  inFlightLoads.set(cacheKey, p);
  return p;
}

export async function checkVaultPulse(
  vaultId: string,
  sinceLedger: number,
  network: "testnet" | "mainnet" = "testnet",
): Promise<{ latestLedger: number; hasNewEvents: boolean }> {
  return probeVaultLedgerPulse(vaultId, sinceLedger, network);
}
