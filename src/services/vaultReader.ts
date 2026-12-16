import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import {
  REDSTONE_ADAPTER_TESTNET,
  REFLECTOR_CEX_TESTNET,
  USDC_SAC_TESTNET,
  XLM_SAC_TESTNET,
} from "@/adapters/constants";
import { bytesToHex, encodeMuxedContractAddress } from "@/adapters/crypto";
import {
  fetchEventsClamped,
  fetchTtlEntries,
  getLedgerTelemetry,
  simulateReadOnly,
} from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import { errorLabel } from "@/domain/policyMath";
import type {
  IncidentItem,
  LedgerEventItem,
  OracleCfgView,
  ProposalItem,
  ProposalStatus,
  SubAccountLane,
  VaultConfigView,
  VaultState,
} from "@/domain/types";
import {
  decodeVaultEvent,
  readChainlinkRefs,
  readOracleSnapshot,
  toNum,
} from "./oracleReader";

function toHex(v: unknown): string {
  if (v instanceof Uint8Array) return bytesToHex(v);
  if (Array.isArray(v)) return bytesToHex(Uint8Array.from(v as number[]));
  return String(v ?? "");
}

function mapStatus(s: number): ProposalStatus {
  if (s === 1) return "Approved";
  if (s === 2) return "Executed";
  if (s === 3) return "Cancelled";
  return "Pending";
}

export async function loadVaultState(
  vaultIdInput?: string,
  _extraCandidateRecipients: string[] = [],
): Promise<VaultState> {
  const vaultId = vaultIdInput?.trim() || deployment.showcaseVaultId;
  const isShowcase = vaultId === deployment.showcaseVaultId;

  const [ledger, cfgRes, cntRes, ocfgRes, chainlinkRefs] = await Promise.all([
    getLedgerTelemetry(),
    simulateReadOnly<Record<string, unknown>>(vaultId, "get_config"),
    simulateReadOnly<Record<string, unknown>>(vaultId, "get_counters"),
    simulateReadOnly<Record<string, unknown>>(vaultId, "get_oracle_cfg"),
    readChainlinkRefs(),
  ]);

  if (!cfgRes.ok || !cntRes.ok || !ocfgRes.ok) {
    throw new Error(
      `Failed reading vault ${vaultId}: ${
        (!cfgRes.ok && cfgRes.error) ||
        (!cntRes.ok && cntRes.error) ||
        (!ocfgRes.ok && ocfgRes.error)
      }`,
    );
  }

  const rawCfg = cfgRes.value;
  const config: VaultConfigView = {
    cfoPqPkHashHex: toHex(rawCfg.cfo_pq_pk_hash),
    cfoPasskeyPkHex: rawCfg.cfo_passkey_pk ? toHex(rawCfg.cfo_passkey_pk) : null,
    proposer: String(rawCfg.proposer),
    auditor: String(rawCfg.auditor),
    xlmSac: String(rawCfg.xlm_sac || XLM_SAC_TESTNET),
    usdcSac: String(rawCfg.usdc_sac || USDC_SAC_TESTNET),
    timelockSecs: toNum(rawCfg.timelock_secs),
    pqOnlyUsdCents: toNum(rawCfg.pq_only_usd_cents),
    globalFrozen: Boolean(rawCfg.global_frozen),
  };

  const rawOcfg = ocfgRes.value;
  const oracleCfg: OracleCfgView = {
    reflector: String(rawOcfg.reflector || REFLECTOR_CEX_TESTNET),
    redstone: String(rawOcfg.redstone || REDSTONE_ADAPTER_TESTNET),
    maxReflectorAgeSecs: toNum(rawOcfg.max_reflector_age_secs),
    maxRedstoneAgeSecs: toNum(rawOcfg.max_redstone_age_secs),
    maxDeviationBps: toNum(rawOcfg.max_deviation_bps),
    minUsdcMicro: toNum(rawOcfg.min_usdc_micro),
    maxUsdcMicro: toNum(rawOcfg.max_usdc_micro),
    strictDualOracle: Boolean(rawOcfg.strict_dual_oracle),
  };

  const rawCnt = cntRes.value;
  const laneCount = toNum(rawCnt.lane_count);
  const nextProposalId = toNum(rawCnt.next_proposal_id);
  const nextIncidentId = toNum(rawCnt.next_incident_id);
  const govNonce = toNum(rawCnt.gov_nonce);
  const lastTtlBumpLedger = toNum(rawCnt.last_ttl_bump_ledger);
  const dayBucket = Math.floor(ledger.closeTimeSec / 86400);

  const laneIndices = Array.from({ length: laneCount }, (_, i) => i);
  const proposalIds = Array.from(
    { length: Math.min(20, nextProposalId) },
    (_, i) => nextProposalId - 1 - i,
  );
  const incidentIds = Array.from(
    { length: Math.min(20, nextIncidentId) },
    (_, i) => nextIncidentId - 1 - i,
  );

  // Batch 1: Fetch all lane headers, proposals, incidents, totals, oracles, and events concurrently!
  const [
    laneConfigsRaw,
    proposalsRaw,
    incidentsRaw,
    allocXlm,
    allocUsdc,
    unallocXlm,
    unallocUsdc,
    xlmOracle,
    usdcOracle,
    rawEvents,
  ] = await Promise.all([
    Promise.all(
      laneIndices.map((idx) =>
        simulateReadOnly<Record<string, unknown>>(
          vaultId,
          "get_lane_at",
          nativeToScVal(BigInt(idx), { type: "u64" }),
        ),
      ),
    ),
    Promise.all(
      proposalIds.map((pid) =>
        simulateReadOnly<Record<string, unknown>>(
          vaultId,
          "get_proposal",
          nativeToScVal(BigInt(pid), { type: "u64" }),
        ),
      ),
    ),
    Promise.all(
      incidentIds.map((iid) =>
        simulateReadOnly<Record<string, unknown> | null>(
          vaultId,
          "get_incident",
          nativeToScVal(BigInt(iid), { type: "u64" }),
        ),
      ),
    ),
    simulateReadOnly<bigint>(vaultId, "get_total_alloc", new Address(config.xlmSac).toScVal()),
    simulateReadOnly<bigint>(vaultId, "get_total_alloc", new Address(config.usdcSac).toScVal()),
    simulateReadOnly<bigint>(vaultId, "get_unallocated", new Address(config.xlmSac).toScVal()),
    simulateReadOnly<bigint>(vaultId, "get_unallocated", new Address(config.usdcSac).toScVal()),
    readOracleSnapshot(vaultId, config.xlmSac, "XLM"),
    readOracleSnapshot(vaultId, config.usdcSac, "USDC"),
    fetchEventsClamped([vaultId], ledger.oldestLedger, ledger.sequence),
  ]);

  const parsedLanes = laneConfigsRaw
    .filter((r): r is { ok: true; value: Record<string, unknown> } => r.ok)
    .map((r) => r.value);
  const laneIds = parsedLanes.map((lc) => toNum(lc.lane_id));

  // Batch 2: Fetch lane balances, daily spend, exact allowlists via get_lane_recipients, and TTLs in parallel
  const [laneDetails, ttlEntries] = await Promise.all([
    Promise.all(
      parsedLanes.map(async (lc): Promise<SubAccountLane> => {
        const laneId = toNum(lc.lane_id);
        const [xb, ub, ds, recRes] = await Promise.all([
          simulateReadOnly<bigint>(
            vaultId,
            "get_lane_balance",
            nativeToScVal(BigInt(laneId), { type: "u64" }),
            new Address(config.xlmSac).toScVal(),
          ),
          simulateReadOnly<bigint>(
            vaultId,
            "get_lane_balance",
            nativeToScVal(BigInt(laneId), { type: "u64" }),
            new Address(config.usdcSac).toScVal(),
          ),
          simulateReadOnly<Record<string, unknown>>(
            vaultId,
            "get_daily_spend",
            nativeToScVal(BigInt(laneId), { type: "u64" }),
            nativeToScVal(BigInt(dayBucket), { type: "u64" }),
          ),
          simulateReadOnly<unknown[]>(
            vaultId,
            "get_lane_recipients",
            nativeToScVal(BigInt(laneId), { type: "u64" }),
          ),
        ]);
        const allowedRecipients =
          recRes.ok && Array.isArray(recRes.value) ? recRes.value.map(String) : [];

        return {
          laneId,
          label: String(lc.label),
          muxedAddress: encodeMuxedContractAddress(vaultId, laneId),
          delegate: String(lc.delegate),
          singleTxCapUsdCents: toNum(lc.single_tx_cap_usd_cents),
          dailyCapUsdCents: toNum(lc.daily_cap_usd_cents),
          dailySpentUsdCents: ds.ok ? toNum(ds.value.usd_cents) : 0,
          dailyTxCount: ds.ok ? toNum(ds.value.tx_count) : 0,
          maxTxPerDay: toNum(lc.max_tx_per_day),
          expiresAtLedger: toNum(lc.expires_at_ledger),
          autoTrip: Boolean(lc.auto_trip),
          frozen: Boolean(lc.frozen),
          xlmBalanceStroops: xb.ok ? String(xb.value) : "0",
          usdcBalanceStroops: ub.ok ? String(ub.value) : "0",
          allowedRecipients,
        };
      }),
    ),
    fetchTtlEntries(vaultId, ledger.sequence, laneIds, proposalIds.slice(0, 6)),
  ]);

  const proposals: ProposalItem[] = proposalsRaw
    .filter((r): r is { ok: true; value: Record<string, unknown> } => r.ok)
    .map((r) => {
      const p = r.value;
      const assetAddr = String(p.asset);
      return {
        id: toNum(p.id),
        laneId: toNum(p.lane_id),
        assetCode: assetAddr === config.usdcSac ? "USDC" : "XLM",
        assetAddress: assetAddr,
        to: String(p.to),
        amountStroops: String(p.amount),
        proposer: String(p.proposer),
        metadataHashHex: toHex(p.metadata_hash),
        usdCentsAtProposal: toNum(p.usd_cents_at_proposal),
        createdTs: toNum(p.created_ts),
        executableAfterTs: toNum(p.executable_after_ts),
        expiresAtTs: toNum(p.expires_at_ts),
        status: mapStatus(toNum(p.status)),
        approvalKind:
          toNum(p.approval_kind) === 1
            ? "ML-DSA-65"
            : toNum(p.approval_kind) === 2
              ? "Sandbox P-256"
              : toNum(p.approval_kind) === 3
                ? "WebAuthn P-256"
                : null,
      };
    });

  const incidents: IncidentItem[] = incidentsRaw
    .filter((r): r is { ok: true; value: Record<string, unknown> } => r.ok && Boolean(r.value))
    .map((r) => {
      const inc = r.value;
      const code = toNum(inc.reason_code);
      return {
        id: toNum(inc.id),
        laneId: toNum(inc.lane_id),
        actor: String(inc.actor),
        assetAddress: String(inc.asset),
        to: String(inc.to),
        amountStroops: String(inc.amount),
        reasonCode: code,
        reasonLabel: errorLabel(code),
        ts: toNum(inc.ts),
      };
    });

  const recentEvents: LedgerEventItem[] = rawEvents.map((ev) =>
    decodeVaultEvent(vaultId, config.xlmSac, config.usdcSac, ev),
  );

  return {
    vaultId,
    isShowcase,
    config,
    oracleCfg,
    govNonce,
    lastTtlBumpLedger,
    totalAllocXlmStroops: allocXlm.ok ? String(allocXlm.value) : "0",
    totalAllocUsdcStroops: allocUsdc.ok ? String(allocUsdc.value) : "0",
    unallocatedXlmStroops: unallocXlm.ok ? String(unallocXlm.value) : "0",
    unallocatedUsdcStroops: unallocUsdc.ok ? String(unallocUsdc.value) : "0",
    lanes: laneDetails,
    proposals,
    incidents,
    xlmOracle,
    usdcOracle,
    chainlinkRefs,
    ledger,
    ttlEntries,
    recentEvents,
    seedTxHashes: isShowcase ? (deployment.seedTxHashes as Record<string, string>) : {},
  };
}
