import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { bytesToHex, encodeMuxedContractAddress } from "@/adapters/crypto";
import { fetchEventsClamped, fetchLedgerEntriesChunked, getLedgerTelemetry, probeVaultLedgerPulse } from "@/adapters/stellarRpc";
import { buildContractKey, buildInstanceKey, decodeInstanceMap, decodeLedgerEntry } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import { errorLabel } from "@/domain/policyMath";
import type { ApprovalKindLabel, CfoSignerView, DisbursementView, IncidentItem, ProposalStatus, SubAccountLane, TtlEntryView, VaultState } from "@/domain/types";
import { decodeVaultEvent, readChainlinkRefs, readOracleSnapshot, toNum } from "./oracleReader";

const STATUS_MAP: ProposalStatus[] = ["Pending", "Approved", "Executed", "Cancelled"];
const APPR_MAP: Record<number, ApprovalKindLabel> = { 1: "ML-DSA-65", 2: "Sandbox P-256", 3: "WebAuthn P-256", 4: "Hardware Cosigner" };
const SIGNER_MAP: Record<number, CfoSignerView["kind"]> = { 1: "ML-DSA-65", 2: "P-256 / WebAuthn", 3: "Hardware Address" };
const toHex = (v: unknown) => (typeof v === "string" ? v : v instanceof Uint8Array ? bytesToHex(v) : Array.isArray(v) ? bytesToHex(Uint8Array.from(v as number[])) : "");
const [vaultCache, inFlightLoads] = [new Map<string, { ledgerSeq: number; fetchedAtMs: number; state: VaultState }>(), new Map<string, Promise<VaultState>>()];

export function clearVaultCache(vaultId?: string, net?: "testnet" | "mainnet"): void {
  if (!vaultId) vaultCache.clear();
  else if (net) vaultCache.delete(`${net}:${vaultId}`);
  else { vaultCache.delete(`testnet:${vaultId}`); vaultCache.delete(`mainnet:${vaultId}`); }
}

const [u64k, sym] = [(n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" }), xdr.ScVal.scvSymbol];
const laneKeys = (vaultId: string, id: number, xlmSac: string, usdcSac: string, day: number): xdr.LedgerKey[] => [
  buildContractKey(vaultId, [sym("LaneCfg"), u64k(id)]), buildContractKey(vaultId, [sym("LaneBal"), u64k(id), new Address(xlmSac).toScVal()]),
  buildContractKey(vaultId, [sym("LaneBal"), u64k(id), new Address(usdcSac).toScVal()]), buildContractKey(vaultId, [sym("DailySpend"), u64k(id), u64k(day)]), buildContractKey(vaultId, [sym("LaneRecipients"), u64k(id)]),
];

async function fetchFreshVaultState(vaultId: string, network: "testnet" | "mainnet" = "testnet"): Promise<VaultState> {
  const [ledger, instEntries] = await Promise.all([getLedgerTelemetry(network), fetchLedgerEntriesChunked([buildInstanceKey(vaultId)], network)]);
  if (instEntries.length === 0) throw new Error(`Vault ContractInstance not found for ${vaultId}`);
  const inst = decodeInstanceMap(instEntries[0]);
  const [cfg, cnt, ocfg] = [inst.storage.Config, inst.storage.Counters, inst.storage.OracleCfg];
  if (!cfg || !cnt || !ocfg) throw new Error(`Malformed VellumVault instance storage on ${vaultId}`);

  const [xlmSac, usdcSac] = [String(cfg.xlm_sac), String(cfg.usdc_sac)];
  const [laneCount, nextDisb, nextInc, signerCount] = [toNum(cnt.lane_count), toNum(cnt.next_disbursement_id), toNum(cnt.next_incident_id), toNum(cnt.signer_count)];
  const [day, disbStart, incStart] = [Math.floor(ledger.closeTimeSec / 86_400), Math.max(0, nextDisb - 40), Math.max(0, nextInc - 30)];
  const [xlmBalKey, usdcBalKey] = [buildContractKey(xlmSac, [sym("Balance"), new Address(vaultId).toScVal()]), buildContractKey(usdcSac, [sym("Balance"), new Address(vaultId).toScVal()])];
  const [xlmBalB64, usdcBalB64, specIds] = [xlmBalKey.toXDR("base64"), usdcBalKey.toXDR("base64"), laneCount > 0 ? [101, 102, 103] : []];
  const k2: xdr.LedgerKey[] = [
    buildContractKey(vaultId, [sym("TotalAlloc"), new Address(xlmSac).toScVal()]), buildContractKey(vaultId, [sym("TotalAlloc"), new Address(usdcSac).toScVal()]), xlmBalKey, usdcBalKey,
    ...Array.from({ length: laneCount }, (_, i) => buildContractKey(vaultId, [sym("LaneIndex"), u64k(i)])),
    ...Array.from({ length: signerCount }, (_, i) => buildContractKey(vaultId, [sym("CfoSignerAt"), u64k(i)])),
    ...Array.from({ length: nextDisb - disbStart }, (_, i) => buildContractKey(vaultId, [sym("Disbursement"), u64k(disbStart + i)])),
    ...Array.from({ length: nextInc - incStart }, (_, i) => buildContractKey(vaultId, [sym("Incident"), u64k(incStart + i)])),
    ...specIds.flatMap((id) => laneKeys(vaultId, id, xlmSac, usdcSac, day)),
  ];

  const [persEntries, xlmOracle, usdcOracle, chainlinkRefs, rawEvents] = await Promise.all([
    fetchLedgerEntriesChunked(k2, network), readOracleSnapshot(vaultId, xlmSac, "XLM", network), readOracleSnapshot(vaultId, usdcSac, "USDC", network),
    readChainlinkRefs(network), fetchEventsClamped([vaultId], ledger.oldestLedger, ledger.sequence, 120_000, network).catch(() => []),
  ]);
  const [byTag, sacBals, laneIds, signerHashes] = [new Map<string, { val: unknown; liveUntil: number }>(), new Map<string, bigint>(), [] as number[], [] as Uint8Array[]];
  const ingest = (list: Awaited<ReturnType<typeof fetchLedgerEntriesChunked>>) => {
    for (const raw of list) {
      const dec = decodeLedgerEntry(raw), k = Array.isArray(dec.key) ? dec.key : [], tag = String(k[0] ?? "");
      if (tag === "Balance") { const amt = BigInt((dec.val as { amount?: bigint | number | string } | null)?.amount ?? 0n); if (dec.keyB64 === usdcBalB64) sacBals.set("USDC", amt); else if (dec.keyB64 === xlmBalB64) sacBals.set("XLM", amt); continue; }
      byTag.set(`${tag}:${k.slice(1).map((x) => (x instanceof Uint8Array ? bytesToHex(x) : String(x))).join(":")}`, { val: dec.val, liveUntil: dec.liveUntil });
      if (tag === "LaneIndex") laneIds.push(toNum(dec.val));
      if (tag === "CfoSignerAt" && dec.val instanceof Uint8Array) signerHashes.push(dec.val);
    }
  };
  ingest(persEntries);
  const k3 = [...signerHashes.map((h) => buildContractKey(vaultId, [sym("CfoSigner"), xdr.ScVal.scvBytes(h)])), ...laneIds.filter((id) => !specIds.includes(id)).flatMap((id) => laneKeys(vaultId, id, xlmSac, usdcSac, day))];
  if (k3.length > 0) ingest(await fetchLedgerEntriesChunked(k3, network));

  const [totalAllocXlm, totalAllocUsdc, sacXlm, sacUsdc] = [
    BigInt((byTag.get(`TotalAlloc:${xlmSac}`)?.val as bigint | string | undefined) ?? 0), BigInt((byTag.get(`TotalAlloc:${usdcSac}`)?.val as bigint | string | undefined) ?? 0),
    sacBals.get("XLM") ?? 0n, sacBals.get("USDC") ?? 0n,
  ];
  const lanes: SubAccountLane[] = laneIds.sort((a, b) => a - b).flatMap((id) => {
    const [lcfg, daily] = [byTag.get(`LaneCfg:${id}`)?.val as Record<string, unknown> | undefined, byTag.get(`DailySpend:${id}:${day}`)?.val as Record<string, unknown> | undefined];
    if (!lcfg) return [];
    return [{
      laneId: id, label: String(lcfg.label ?? `Lane #${id}`), muxedAddress: encodeMuxedContractAddress(vaultId, id), delegate: String(lcfg.delegate ?? ""),
      singleTxCapUsdCents: toNum(lcfg.single_tx_cap_usd_cents), dailyCapUsdCents: toNum(lcfg.daily_cap_usd_cents), dailySpentUsdCents: toNum(daily?.usd_cents),
      dailyTxCount: toNum(daily?.tx_count), maxTxPerDay: toNum(lcfg.max_tx_per_day), expiresAtLedger: toNum(lcfg.expires_at_ledger), autoTrip: Boolean(lcfg.auto_trip),
      frozen: Boolean(lcfg.frozen), xlmBalanceStroops: String(byTag.get(`LaneBal:${id}:${xlmSac}`)?.val ?? 0), usdcBalanceStroops: String(byTag.get(`LaneBal:${id}:${usdcSac}`)?.val ?? 0),
      allowedRecipients: ((byTag.get(`LaneRecipients:${id}`)?.val as unknown[] | undefined) ?? []).map(String),
    }];
  });
  const cfoSigners: CfoSignerView[] = signerHashes.flatMap((h) => {
    const [hex, s] = [bytesToHex(h), byTag.get(`CfoSigner:${bytesToHex(h)}`)?.val as Record<string, unknown> | undefined];
    if (!s) return [];
    const kc = (toNum(s.kind) as 1 | 2 | 3) || 1;
    return [{ signerHashHex: hex, kindCode: kc, kind: SIGNER_MAP[kc] ?? "ML-DSA-65", weight: toNum(s.weight), active: Boolean(s.active), addr: s.addr ? String(s.addr) : null }];
  });
  const [disbursements, incidents]: [DisbursementView[], IncidentItem[]] = [[], []];
  for (let id = nextDisb - 1; id >= disbStart; id--) {
    const d = byTag.get(`Disbursement:${id}`)?.val as Record<string, unknown> | undefined;
    if (d) disbursements.push({
      id, proposer: String(d.proposer ?? ""), items: ((d.items as Array<Record<string, unknown>> | undefined) ?? []).map((it) => ({ laneId: toNum(it.lane_id), assetAddress: String(it.asset ?? xlmSac), assetCode: String(it.asset ?? "") === usdcSac ? "USDC" : "XLM", to: String(it.to ?? ""), amountStroops: String(it.amount ?? 0) })),
      manifestHashHex: toHex(d.manifest_hash), totalUsdCents: toNum(d.total_usd_cents_at_proposal), createdTs: toNum(d.created_ts), executableAfterTs: toNum(d.executable_after_ts),
      expiresAtTs: toNum(d.expires_at_ts), status: STATUS_MAP[toNum(d.status)] ?? "Pending", approvalWeight: toNum(d.approval_weight), pqApproved: Boolean(d.pq_approved), approvalKind: APPR_MAP[toNum(d.approval_kind)] ?? null,
    });
  }
  for (let id = nextInc - 1; id >= incStart; id--) {
    const inc = byTag.get(`Incident:${id}`)?.val as Record<string, unknown> | undefined;
    if (inc) { const rc = toNum(inc.reason_code); incidents.push({ id, laneId: toNum(inc.lane_id), actor: String(inc.actor ?? ""), assetAddress: String(inc.asset ?? ""), to: String(inc.to ?? ""), amountStroops: String(inc.amount ?? 0), reasonCode: rc, reasonLabel: errorLabel(rc), ts: toNum(inc.ts) }); }
  }
  const mkTtl = (label: string, keyType: "Instance" | "Persistent", live: number): TtlEntryView => {
    const rem = Math.max(0, live - ledger.sequence);
    return { label, keyType, liveUntilLedger: live, remainingLedgers: rem, estimatedDaysRemaining: Math.round(((rem * 5) / 86_400) * 10) / 10 };
  };
  const isShowcase = network === "testnet" && vaultId === deployment.showcaseVaultId;
  const state: VaultState = {
    vaultId, wasmHashHex: inst.wasmHashHex, isShowcase,
    config: { cfoPqPkHashHex: toHex(cfg.cfo_pq_pk_hash), cfoPasskeyPkHex: cfg.cfo_passkey_pk ? toHex(cfg.cfo_passkey_pk) : null, webauthnRpIdHashHex: cfg.webauthn_rp_id_hash ? toHex(cfg.webauthn_rp_id_hash) : null, requireWebauthnUv: Boolean(cfg.require_webauthn_uv), quorumThreshold: Math.max(1, toNum(cfg.quorum_threshold)), proposer: String(cfg.proposer ?? ""), auditor: String(cfg.auditor ?? ""), xlmSac, usdcSac, timelockSecs: toNum(cfg.timelock_secs), pqOnlyUsdCents: toNum(cfg.pq_only_usd_cents), globalFrozen: Boolean(cfg.global_frozen) },
    oracleCfg: { reflector: String(ocfg.reflector ?? ""), redstone: String(ocfg.redstone ?? ""), maxReflectorAgeSecs: toNum(ocfg.max_reflector_age_secs), maxRedstoneAgeSecs: toNum(ocfg.max_redstone_age_secs), maxDeviationBps: toNum(ocfg.max_deviation_bps), minUsdcMicro: toNum(ocfg.min_usdc_micro), maxUsdcMicro: toNum(ocfg.max_usdc_micro), strictDualOracle: Boolean(ocfg.strict_dual_oracle) },
    govNonce: toNum(cnt.gov_nonce), lastTtlBumpLedger: toNum(cnt.last_ttl_bump_ledger), totalAllocXlmStroops: totalAllocXlm.toString(), totalAllocUsdcStroops: totalAllocUsdc.toString(),
    sacXlmStroops: sacXlm.toString(), sacUsdcStroops: sacUsdc.toString(), unallocatedXlmStroops: (sacXlm > totalAllocXlm ? sacXlm - totalAllocXlm : 0n).toString(), unallocatedUsdcStroops: (sacUsdc > totalAllocUsdc ? sacUsdc - totalAllocUsdc : 0n).toString(),
    cfoSigners, lanes, disbursements, incidents, xlmOracle, usdcOracle, chainlinkRefs, ledger,
    ttlEntries: [mkTtl("Vault Instance (Config / Counters)", "Instance", inst.liveUntil || ledger.sequence), ...lanes.map((l) => mkTtl(`LaneCfg #${l.laneId}`, "Persistent", byTag.get(`LaneCfg:${l.laneId}`)?.liveUntil ?? ledger.sequence)), ...disbursements.slice(0, 3).map((d) => mkTtl(`Disbursement #${d.id}`, "Persistent", byTag.get(`Disbursement:${d.id}`)?.liveUntil ?? ledger.sequence))],
    recentEvents: rawEvents.map((e) => decodeVaultEvent(vaultId, xlmSac, usdcSac, e)).reverse(), seedTxHashes: isShowcase ? deployment.seedTxHashes : {},
  };
  const prev = vaultCache.get(`${network}:${vaultId}`);
  if (!prev || ledger.sequence >= prev.ledgerSeq) vaultCache.set(`${network}:${vaultId}`, { ledgerSeq: ledger.sequence, fetchedAtMs: Date.now(), state });
  return state;
}

export async function loadVaultState(vaultId: string, opts?: { forceRefresh?: boolean; network?: "testnet" | "mainnet" }): Promise<VaultState> {
  const [network, key] = [opts?.network ?? "testnet", `${opts?.network ?? "testnet"}:${vaultId}`];
  if (!opts?.forceRefresh) {
    const cached = vaultCache.get(key); if (cached && Date.now() - cached.fetchedAtMs < 2_500) return cached.state;
    const inflight = inFlightLoads.get(key); if (inflight) return inflight;
  }
  const p = fetchFreshVaultState(vaultId, network).finally(() => { if (inFlightLoads.get(key) === p) inFlightLoads.delete(key); });
  inFlightLoads.set(key, p);
  return p;
}
export const checkVaultPulse = (vaultId: string, sinceLedger: number, network: "testnet" | "mainnet" = "testnet") => probeVaultLedgerPulse(vaultId, sinceLedger, network);
