import type { VaultState } from "./types";

export interface PolicyLaneManifest {
  laneId: number;
  label: string;
  singleTxCapUsdCents: number;
  dailyCapUsdCents: number;
  maxTxPerDay: number;
  autoTrip: boolean;
  frozen: boolean;
  allowedRecipients: string[];
}

export interface PolicyManifestV1 {
  schema: "vellum.policy.v1";
  vaultId: string;
  timelockSecs: number;
  pqOnlyUsdCents: number;
  quorumThreshold: number;
  requireWebauthnUv: boolean;
  strictDualOracle: boolean;
  maxDeviationBps: number;
  lanes: PolicyLaneManifest[];
}

export interface PolicyDiffItem {
  id: string;
  scope: string;
  field: string;
  beforeVal: string;
  afterVal: string;
  actionKind: "timelock" | "quorum" | "webauthn" | "oracle" | "lane_policy" | "lane_freeze" | "recipient_add" | "recipient_remove";
  payload: unknown;
}

export function exportPolicyManifest(vault: VaultState): PolicyManifestV1 {
  return {
    schema: "vellum.policy.v1",
    vaultId: vault.vaultId,
    timelockSecs: vault.config.timelockSecs,
    pqOnlyUsdCents: vault.config.pqOnlyUsdCents,
    quorumThreshold: vault.config.quorumThreshold,
    requireWebauthnUv: vault.config.requireWebauthnUv,
    strictDualOracle: vault.oracleCfg.strictDualOracle,
    maxDeviationBps: vault.oracleCfg.maxDeviationBps,
    lanes: vault.lanes.map((l) => ({
      laneId: l.laneId,
      label: l.label,
      singleTxCapUsdCents: l.singleTxCapUsdCents,
      dailyCapUsdCents: l.dailyCapUsdCents,
      maxTxPerDay: l.maxTxPerDay,
      autoTrip: l.autoTrip,
      frozen: l.frozen,
      allowedRecipients: [...l.allowedRecipients],
    })),
  };
}

function isStellarAddr(s: unknown): s is string {
  return typeof s === "string" && /^[GC][A-Z2-7]{55}$/.test(s);
}

export function parsePolicyManifestJson(
  raw: string,
  expectedVaultId?: string,
): PolicyManifestV1 {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    throw new Error("Invalid Policy-as-Code JSON syntax");
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("Manifest must be a JSON object");
  }
  const m = obj as Partial<PolicyManifestV1>;
  if (m.schema !== "vellum.policy.v1") throw new Error("Unsupported policy schema (expected vellum.policy.v1)");
  if (typeof m.vaultId !== "string" || !/^C[A-Z2-7]{55}$/.test(m.vaultId)) {
    throw new Error("Manifest vaultId must be a valid Stellar contract C... address");
  }
  if (expectedVaultId && m.vaultId !== expectedVaultId) {
    throw new Error(`Manifest vaultId (${m.vaultId.slice(0, 8)}...) does not match active vault (${expectedVaultId.slice(0, 8)}...)`);
  }
  if (!Number.isInteger(m.timelockSecs) || m.timelockSecs! < 30) {
    throw new Error("timelockSecs must be an integer >= 30");
  }
  if (!Number.isInteger(m.pqOnlyUsdCents) || m.pqOnlyUsdCents! < 0) {
    throw new Error("pqOnlyUsdCents must be an integer >= 0");
  }
  if (!Number.isInteger(m.quorumThreshold) || m.quorumThreshold! < 1 || m.quorumThreshold! > 100) {
    throw new Error("quorumThreshold must be an integer between 1 and 100");
  }
  if (typeof m.requireWebauthnUv !== "boolean" || typeof m.strictDualOracle !== "boolean") {
    throw new Error("requireWebauthnUv and strictDualOracle must be booleans");
  }
  if (!Number.isInteger(m.maxDeviationBps) || m.maxDeviationBps! < 1 || m.maxDeviationBps! > 5000) {
    throw new Error("maxDeviationBps must be between 1 and 5000");
  }
  if (!Array.isArray(m.lanes)) throw new Error("lanes array missing");
  const seenLaneIds = new Set<number>();
  for (const lane of m.lanes) {
    if (!lane || typeof lane !== "object" || Array.isArray(lane)) {
      throw new Error("Invalid lane entry (expected object)");
    }
    if (!Number.isInteger(lane.laneId) || lane.laneId <= 0 || seenLaneIds.has(lane.laneId)) {
      throw new Error("Invalid or duplicate laneId");
    }
    seenLaneIds.add(lane.laneId);
    if (typeof lane.autoTrip !== "boolean" || typeof lane.frozen !== "boolean") {
      throw new Error(`autoTrip and frozen must be booleans on lane #${lane.laneId}`);
    }
    if (typeof lane.label !== "string" || lane.label.trim().length === 0 || lane.label.length > 64) {
      throw new Error(`Invalid label on lane #${lane.laneId}`);
    }
    if (!Number.isInteger(lane.singleTxCapUsdCents) || lane.singleTxCapUsdCents <= 0) {
      throw new Error(`Invalid singleTxCapUsdCents on lane #${lane.laneId}`);
    }
    if (!Number.isInteger(lane.dailyCapUsdCents) || lane.dailyCapUsdCents < lane.singleTxCapUsdCents) {
      throw new Error(`dailyCapUsdCents must be >= singleTxCapUsdCents on lane #${lane.laneId}`);
    }
    if (!Number.isInteger(lane.maxTxPerDay) || lane.maxTxPerDay < 1 || lane.maxTxPerDay > 10_000) {
      throw new Error(`maxTxPerDay must be integer 1..10000 on lane #${lane.laneId}`);
    }
    if (!Array.isArray(lane.allowedRecipients) || !lane.allowedRecipients.every(isStellarAddr)) {
      throw new Error(`Invalid recipient address on lane #${lane.laneId}`);
    }
  }
  return m as PolicyManifestV1;
}

export function diffPolicyManifest(vault: VaultState, next: PolicyManifestV1): PolicyDiffItem[] {
  const diffs: PolicyDiffItem[] = [];

  if (
    next.timelockSecs !== vault.config.timelockSecs ||
    next.pqOnlyUsdCents !== vault.config.pqOnlyUsdCents
  ) {
    diffs.push({
      id: "timelock",
      scope: "Vault Root",
      field: "Timelock / P-256 Threshold",
      beforeVal: `${vault.config.timelockSecs}s / $${(vault.config.pqOnlyUsdCents / 100).toFixed(2)}`,
      afterVal: `${next.timelockSecs}s / $${(next.pqOnlyUsdCents / 100).toFixed(2)}`,
      actionKind: "timelock",
      payload: { type: "SetTimelockPolicy", timelockSecs: next.timelockSecs, pqOnlyUsdCents: next.pqOnlyUsdCents },
    });
  }

  if (next.quorumThreshold !== vault.config.quorumThreshold) {
    diffs.push({
      id: "quorum",
      scope: "Vault Root",
      field: "CFO Quorum Threshold",
      beforeVal: String(vault.config.quorumThreshold),
      afterVal: String(next.quorumThreshold),
      actionKind: "quorum",
      payload: { type: "SetQuorumThreshold", threshold: next.quorumThreshold },
    });
  }

  if (Boolean(next.requireWebauthnUv) !== vault.config.requireWebauthnUv) {
    diffs.push({
      id: "webauthn-uv",
      scope: "WebAuthn Policy",
      field: "Enforce User Verification (0x04)",
      beforeVal: String(vault.config.requireWebauthnUv),
      afterVal: String(Boolean(next.requireWebauthnUv)),
      actionKind: "webauthn",
      payload: {
        type: "SetWebAuthnPolicy",
        rpIdHashHex: vault.config.webauthnRpIdHashHex,
        requireUv: Boolean(next.requireWebauthnUv),
      },
    });
  }

  if (
    Boolean(next.strictDualOracle) !== vault.oracleCfg.strictDualOracle ||
    next.maxDeviationBps !== vault.oracleCfg.maxDeviationBps
  ) {
    diffs.push({
      id: "oracle",
      scope: "Oracle Circuit Breaker",
      field: "Strict Dual / Max Spread",
      beforeVal: `${vault.oracleCfg.strictDualOracle ? "Strict" : "Resilient"} / ${vault.oracleCfg.maxDeviationBps} bps`,
      afterVal: `${next.strictDualOracle ? "Strict" : "Resilient"} / ${next.maxDeviationBps} bps`,
      actionKind: "oracle",
      payload: {
        type: "SetOracleCfg",
        cfg: {
          ...vault.oracleCfg,
          strictDualOracle: Boolean(next.strictDualOracle),
          maxDeviationBps: next.maxDeviationBps,
        },
      },
    });
  }

  for (const nl of next.lanes) {
    const cur = vault.lanes.find((l) => l.laneId === nl.laneId);
    if (!cur) continue;
    if (
      nl.singleTxCapUsdCents !== cur.singleTxCapUsdCents ||
      nl.dailyCapUsdCents !== cur.dailyCapUsdCents ||
      nl.maxTxPerDay !== cur.maxTxPerDay ||
      Boolean(nl.autoTrip) !== cur.autoTrip
    ) {
      diffs.push({
        id: `lane-${nl.laneId}-pol`,
        scope: `Lane #${nl.laneId} (${cur.label})`,
        field: "USD Caps / Velocity",
        beforeVal: `$${(cur.singleTxCapUsdCents / 100).toFixed(0)} / $${(cur.dailyCapUsdCents / 100).toFixed(0)} (${cur.maxTxPerDay}/d)`,
        afterVal: `$${(nl.singleTxCapUsdCents / 100).toFixed(0)} / $${(nl.dailyCapUsdCents / 100).toFixed(0)} (${nl.maxTxPerDay}/d)`,
        actionKind: "lane_policy",
        payload: {
          type: "UpdateLanePolicy",
          cfg: {
            ...cur,
            label: nl.label || cur.label,
            singleTxCapUsdCents: nl.singleTxCapUsdCents,
            dailyCapUsdCents: nl.dailyCapUsdCents,
            maxTxPerDay: nl.maxTxPerDay,
            autoTrip: Boolean(nl.autoTrip),
          },
        },
      });
    }
    if (Boolean(nl.frozen) !== cur.frozen) {
      diffs.push({
        id: `lane-${nl.laneId}-frz`,
        scope: `Lane #${nl.laneId}`,
        field: "Lane Freeze State",
        beforeVal: cur.frozen ? "Frozen" : "Active",
        afterVal: nl.frozen ? "Frozen" : "Active",
        actionKind: "lane_freeze",
        payload: { type: "SetLaneFrozen", laneId: nl.laneId, frozen: Boolean(nl.frozen) },
      });
    }
    for (const addr of nl.allowedRecipients) {
      if (!cur.allowedRecipients.includes(addr)) {
        diffs.push({
          id: `lane-${nl.laneId}-add-${addr}`,
          scope: `Lane #${nl.laneId}`,
          field: "Add Allowlisted Recipient",
          beforeVal: "Not allowlisted",
          afterVal: addr,
          actionKind: "recipient_add",
          payload: { type: "SetAllowedRecipient", laneId: nl.laneId, addr, allowed: true },
        });
      }
    }
    for (const addr of cur.allowedRecipients) {
      if (!nl.allowedRecipients.includes(addr)) {
        diffs.push({
          id: `lane-${nl.laneId}-rem-${addr}`,
          scope: `Lane #${nl.laneId}`,
          field: "Remove Allowlisted Recipient",
          beforeVal: addr,
          afterVal: "Removed",
          actionKind: "recipient_remove",
          payload: { type: "SetAllowedRecipient", laneId: nl.laneId, addr, allowed: false },
        });
      }
    }
  }
  return diffs;
}
