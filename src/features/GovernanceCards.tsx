"use client";

import { useEffect, useMemo, useState } from "react";
import { Clock, Fingerprint, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { runAttackPathSimulation } from "@/domain/attackPathEngine";
import { parsePositiveUsd, shortenAddr, spotOracleMicro } from "@/domain/policyMath";
import { diffPolicyManifest, exportPolicyManifest, parsePolicyManifestJson } from "@/domain/policyManifest";
import type { VaultState } from "@/domain/types";
import { addressSha256Bytes, checkWebAuthnSupport, enrollHardwarePasskey, hexToBytes, rotateSandboxPqKeypair, saveSandboxSigners, type SandboxSignerSet } from "@/services/sandboxClient";
import type { GovActionInput } from "@/services/txBuilder";
import { AddressLink, Panel, StatusLabel } from "./shared/StatusHelpers";
import { Btn, InputField, RowPanel, StatGrid } from "./shared/UiPrimitives";

export function GovernanceRoleControls({ vault, signers, canCfoWrite, busy, onGovern, onSignersUpdated, onToast }: {
  vault: VaultState; signers: SandboxSignerSet | null; canCfoWrite: boolean; busy: string | null;
  onGovern: (action: GovActionInput, label: string, key?: string) => void; onSignersUpdated: (next: SandboxSignerSet) => void; onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [proposerAddr, setProposerAddr] = useState(vault.config.proposer);
  const [auditorAddr, setAuditorAddr] = useState(vault.config.auditor);
  const [pqCapUsd, setPqCapUsd] = useState(String(vault.config.pqOnlyUsdCents / 100));

  const handleEnrollWebAuthn = async () => {
    if (!signers) return;
    if (!checkWebAuthnSupport()) return onToast("WebAuthn hardware passkeys require HTTPS or localhost.", "error");
    try {
      const cred = await enrollHardwarePasskey(`Vellum CFO (${vault.vaultId.slice(0, 6)})`);
      const next = { ...signers, cfoWebAuthn: { publicKeyHex: cred.publicKeyHex, credentialIdB64Url: cred.credentialIdB64Url } };
      saveSandboxSigners(next); onSignersUpdated(next);
      onGovern({ type: "SetCfoPasskey", pk: cred.pkBytes, rpIdHash: vault.config.webauthnRpIdHashHex ? hexToBytes(vault.config.webauthnRpIdHashHex) : null, requireUv: vault.config.requireWebauthnUv }, "Bound WebAuthn Hardware Passkey", "webauthn-enroll");
    } catch (e) { onToast(e instanceof Error ? e.message : "WebAuthn registration aborted", "error"); }
  };

  const handleRotatePq = async () => {
    if (!signers) return;
    const { newHashBytes, updatedSigners } = await rotateSandboxPqKeypair(signers);
    saveSandboxSigners(updatedSigners); onSignersUpdated(updatedSigners);
    onGovern({ type: "RotateCfoPqHash", hash: newHashBytes }, "Rotated Root ML-DSA-65 Key", "pq-rotate");
  };

  const applyTimelock = (secs: number, label: string, key: string) => {
    const usd = parsePositiveUsd(pqCapUsd);
    if (usd === null) return onToast("Enter a positive finite P-256 Max ($) threshold.", "error");
    onGovern({ type: "SetTimelockPolicy", timelockSecs: secs, pqOnlyUsdCents: Math.round(usd * 100) }, label, key);
  };

  return (
    <Panel title="Role Segregation, Timelock & Cryptographic Root Controls" subtitle="CAP-75 WebAuthn passkeys, FIPS-204 ML-DSA-65 rotation, Proposer/Auditor duty segregation & timelock.">
      <div className="grid gap-3 md:grid-cols-2 text-xs">
        {([["Dedicated Proposer Role", vault.config.proposer, proposerAddr, setProposerAddr, () => onGovern({ type: "SetProposer", proposer: proposerAddr }, "Rotated Proposer Role", "rot-prop")], ["Read-Only Auditor Role", vault.config.auditor, auditorAddr, setAuditorAddr, () => onGovern({ type: "SetAuditor", auditor: auditorAddr }, "Rotated Auditor Role", "rot-aud")]] as const).map(([lbl, cur, val, setter, onRot]) => (
          <div key={lbl} className="subtle-panel p-3 space-y-2"><div className="ink-muted">{lbl} (<AddressLink address={cur} chars={5} />)</div><div className="flex gap-1.5"><input value={val} onChange={(e) => setter(e.target.value.trim())} className="field-input code-addr min-h-[44px] min-w-0 flex-1 px-2" /><Btn disabled={!canCfoWrite || busy !== null || !val} onClick={onRot} className="shrink-0">Rotate</Btn></div></div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1.5"><span>P-256 Max ($)</span><input value={pqCapUsd} onChange={(e) => setPqCapUsd(e.target.value)} className="field-input num-tabular min-h-[44px] w-24 px-2" /></label>
        <Btn icon={Clock} disabled={!canCfoWrite || busy !== null} onClick={() => applyTimelock(45, "Timelock 45s (Sandbox)", "tl-45")}>45s Sandbox</Btn>
        <Btn icon={Clock} disabled={!canCfoWrite || busy !== null} onClick={() => applyTimelock(86_400, "Timelock 24h (Prod)", "tl-24h")}>24h Production</Btn>
        <StatusLabel tone="neutral" text={`Active Timelock: ${vault.config.timelockSecs}s`} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Btn icon={Fingerprint} disabled={!canCfoWrite || busy !== null} onClick={() => void handleEnrollWebAuthn()}>Enroll Hardware WebAuthn Passkey</Btn>
        <Btn icon={KeyRound} disabled={!canCfoWrite || busy !== null} onClick={() => void handleRotatePq()}>Rotate CFO ML-DSA-65 Key</Btn>
        <Btn icon={ShieldCheck} disabled={!canCfoWrite || busy !== null} onClick={() => onGovern({ type: "SetWebAuthnPolicy", rpIdHash: vault.config.webauthnRpIdHashHex ? hexToBytes(vault.config.webauthnRpIdHashHex) : null, requireUv: !vault.config.requireWebauthnUv }, `WebAuthn UV=${!vault.config.requireWebauthnUv}`, "uv")}>Toggle WebAuthn UV ({vault.config.requireWebauthnUv ? "ON" : "OFF"})</Btn>
        <StatusLabel tone={vault.config.requireWebauthnUv ? "ok" : "neutral"} text={vault.config.requireWebauthnUv ? "Biometric UV Required" : "Flexible Passkey Mode"} />
      </div>
    </Panel>
  );
}

export function QuorumSignerPanel({ vault, signers, canCfoWrite, busy, onGovern, onError }: { vault: VaultState; signers: SandboxSignerSet | null; canCfoWrite: boolean; busy: string | null; onGovern: (action: GovActionInput, label: string, key?: string) => void; onError: (m: string) => void }) {
  const [threshold, setThreshold] = useState(String(vault.config.quorumThreshold));
  const [newCosigner, setNewCosigner] = useState("");
  const activePqCount = vault.cfoSigners.filter((x) => x.active && x.kindCode === 1).length;

  const addAddressSigner = async () => {
    const addr = newCosigner.trim() || signers?.cosigner?.publicKey || "";
    if (!addr) return onError("Enter a G... or C... cosigner address.");
    try { onGovern({ type: "UpsertCfoSigner", input: { signerHash: await addressSha256Bytes(addr), kind: 3, weight: 1, active: true, addr } }, `Added Cosigner ${shortenAddr(addr, 4, 4)}`, "upsert-signer"); setNewCosigner(""); }
    catch (e) { onError(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <Panel title="Weighted CFO Governance Quorum" subtitle={`Threshold: ${vault.config.quorumThreshold} weight · At least one active ML-DSA-65 root signer must remain invariant.`} right={<StatusLabel tone="neutral" text={`Active Signers: ${vault.cfoSigners.filter((s) => s.active).length}`} />}>
      <div className="space-y-2 text-xs">{vault.cfoSigners.map((s) => <RowPanel key={s.signerHashHex} left={<div className="space-y-0.5 min-w-0"><div className="font-semibold">{s.kind} (w={s.weight})</div><div className="code-addr break-all ink-muted">{s.addr ? shortenAddr(s.addr, 8, 8) : `${s.signerHashHex.slice(0, 20)}...`}</div></div>} right={<div className="flex items-center gap-2"><StatusLabel tone={s.active ? "ok" : "neutral"} text={s.active ? "Active" : "Revoked"} /><Btn disabled={!canCfoWrite || !s.active || busy !== null || (s.kindCode === 1 && activePqCount <= 1)} onClick={() => onGovern({ type: "RemoveCfoSigner", signerHash: hexToBytes(s.signerHashHex) }, `Revoked Signer ${s.kind}`, `rev-${s.signerHashHex.slice(0, 6)}`)}>Revoke</Btn></div>} />)}</div>
      <div className="grid gap-3 sm:grid-cols-12 text-xs items-end pt-1">
        <InputField label="Quorum Weight" boxClass="sm:col-span-3" className="num-tabular" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
        <div className="sm:col-span-3"><Btn disabled={!canCfoWrite || busy !== null} onClick={() => onGovern({ type: "SetQuorumThreshold", threshold: Math.max(1, Number(threshold) || 1) }, `Quorum -> ${threshold}`, "quorum")} className="w-full">Update Quorum</Btn></div>
        <InputField label="Hardware / Freighter Cosigner G..." boxClass="sm:col-span-4" className="code-addr" value={newCosigner} onChange={(e) => setNewCosigner(e.target.value)} placeholder="G..." />
        <div className="sm:col-span-2"><Btn variant="primary" disabled={!canCfoWrite || busy !== null} onClick={() => void addAddressSigner()} className="w-full">Add (w=1)</Btn></div>
      </div>
    </Panel>
  );
}

export function OracleWatchdogCard({ vault }: { vault: VaultState }) {
  return (
    <Panel title="Dual-Oracle Circuit Breaker (Reflector + RedStone + Chainlink)" subtitle={`Spread guard <= ${vault.oracleCfg.maxDeviationBps} bps · Mode: ${vault.oracleCfg.strictDualOracle ? "Strict Dual" : "Resilient Haircut"} · USDC band $${(vault.oracleCfg.minUsdcMicro / 1e8).toFixed(3)}-$${(vault.oracleCfg.maxUsdcMicro / 1e8).toFixed(3)}`}>
      <div className="grid gap-3 md:grid-cols-2 text-xs">
        {[vault.xlmOracle, vault.usdcOracle].map((f) => (
          <div key={f.asset} className="subtle-panel p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{f.asset}/USD {f.mode === "RESILIENT_HAIRCUT" ? "Spot NAV & Policy Ceiling" : "Dual-Oracle Price"}</span><StatusLabel tone={f.mode === "UNAVAILABLE" ? "danger" : f.mode === "RESILIENT_HAIRCUT" ? "warn" : "ok"} text={f.mode} /></div>
            <div className="text-base font-bold num-tabular">Spot ${(Number(spotOracleMicro(f)) / 1e8).toFixed(6)}{f.mode === "RESILIENT_HAIRCUT" && <span className="ml-2 text-xs font-medium ink-muted">(Spend Ceiling ${(f.conservativeMicro / 1e8).toFixed(6)})</span>}</div>
            <div className="ink-sec num-tabular">Reflector ${(f.reflectorMicro / 1e8).toFixed(6)} · {f.redstoneMicro > 0 ? `RedStone $${(f.redstoneMicro / 1e8).toFixed(6)}` : "RedStone: Offline/Stale (Using Reflector Spot)"} · Spread {f.spreadBps} bps</div>
          </div>
        ))}
      </div>
      {vault.chainlinkRefs.length > 0 && <div className="flex flex-wrap gap-2 text-xs">{vault.chainlinkRefs.map((c) => <span key={c.pair} className="pill num-tabular">Chainlink {c.pair}: ${c.priceUsd.toFixed(6)} (Round #{c.roundId})</span>)}</div>}
    </Panel>
  );
}

export function AttackPathPanel({ vault, canCfoWrite, busy, onHardenTimelock }: { vault: VaultState; canCfoWrite: boolean; busy: string | null; onHardenTimelock: (timelockSecs: number) => void }) {
  const [simTick, setSimTick] = useState(0);
  const report = useMemo(() => { void simTick; return runAttackPathSimulation(vault); }, [vault, simTick]);
  return (
    <Panel title="Fireblocks-Grade Policy Attack-Path Simulator (8 Scenarios)" subtitle="Deterministic adversarial stress evaluation over active keys, oracle thresholds, quorum margin & TTL state." right={<div className="flex flex-wrap items-center gap-2"><StatusLabel tone={report.score >= 85 ? "ok" : report.score >= 65 ? "warn" : "danger"} text={`Posture Grade ${report.grade} (${report.score}/100)`} /><Btn icon={RefreshCw} onClick={() => setSimTick((t) => t + 1)}>Re-Run 8 Attack Paths</Btn></div>}>
      <StatGrid cols="sm:grid-cols-[1.1fr_1fr_1fr]" items={[{ label: "Protected Paths", value: `${report.protectedCount} / 8`, tone: "ok" }, { label: "Warnings", value: report.warningCount, tone: "warn" }, { label: "Exposed Risks", value: report.exposedCount, tone: "danger" }]} />
      <div className="grid gap-2 md:grid-cols-2 text-xs">
        {report.scenarios.map((s) => (
          <div key={s.id} className="subtle-panel p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-sm">{s.title}</span><StatusLabel tone={s.status === "PROTECTED" ? "ok" : s.status === "WARNING" ? "warn" : "danger"} text={s.status} /></div>
            <div className="num-tabular font-medium ink-sec">Blast Radius: {s.blastRadiusLabel}</div><p className="ink-sec">{s.finding}</p><p className="text-[11px] ink-muted">Action: {s.recommendation}</p>
          </div>
        ))}
      </div>
      {report.recommendedTimelockSecs && <RowPanel className="text-xs" left={<span><strong>Production Hardening Suggestion:</strong> Raise CFO timelock from {vault.config.timelockSecs}s to {report.recommendedTimelockSecs}s (5 min cancel window).</span>} right={<Btn variant="primary" icon={ShieldCheck} disabled={!canCfoWrite || busy !== null} onClick={() => onHardenTimelock(report.recommendedTimelockSecs!)}>1-Click Harden Timelock ({report.recommendedTimelockSecs}s)</Btn>} />}
    </Panel>
  );
}

export function PolicyCodePanel({ vault, canCfoWrite, busy, onGovern }: { vault: VaultState; canCfoWrite: boolean; busy: string | null; onGovern: (action: GovActionInput, label: string, key?: string) => void }) {
  const baselineJson = useMemo(() => JSON.stringify(exportPolicyManifest(vault), null, 2), [vault]);
  const [draft, setDraft] = useState(baselineJson);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setDraft(baselineJson); }, [baselineJson, dirty]);
  const parsed = useMemo(() => {
    try { return { ok: true as const, diffs: diffPolicyManifest(vault, parsePolicyManifestJson(draft, vault.vaultId)) }; }
    catch (e) { return { ok: false as const, error: e instanceof Error ? e.message : String(e) }; }
  }, [draft, vault]);
  const toGov = (payload: unknown): GovActionInput => {
    const p = payload as Record<string, unknown>;
    return p.type === "SetWebAuthnPolicy" ? { type: "SetWebAuthnPolicy", rpIdHash: typeof p.rpIdHashHex === "string" && p.rpIdHashHex ? hexToBytes(p.rpIdHashHex) : null, requireUv: Boolean(p.requireUv) } : (payload as GovActionInput);
  };
  return (
    <Panel title="Policy-as-Code Manifest & Declarative Diff" subtitle="GitOps-style JSON policy schema (vellum.policy.v1) compiled directly into ML-DSA-65 governance calls." right={<div className="flex flex-wrap items-center gap-2"><StatusLabel tone={parsed.ok ? (parsed.diffs.length > 0 ? "warn" : "ok") : "danger"} text={parsed.ok ? `${parsed.diffs.length} Pending Diff(s)` : "Schema Error"} /><Btn onClick={() => { setDirty(false); setDraft(baselineJson); }}>Reset to On-Chain</Btn></div>}>
      <textarea value={draft} onChange={(e) => { setDirty(true); setDraft(e.target.value); }} rows={9} aria-label="Policy manifest JSON" className="field-input code-addr w-full p-3 text-xs" />
      {!parsed.ok ? <div className="rounded p-2.5 text-xs" style={{ background: "rgba(220,38,38,0.1)", color: "var(--accent-danger)" }}>{parsed.error}</div>
        : parsed.diffs.length > 0 ? <div className="space-y-2 text-xs">{parsed.diffs.map((d) => <RowPanel key={d.id} left={<div><strong>{d.scope}</strong> · {d.field}: <span className="ink-muted">{d.beforeVal}</span> -&gt; <strong>{d.afterVal}</strong></div>} right={<Btn variant="primary" disabled={!canCfoWrite || busy !== null} onClick={() => { setDirty(false); onGovern(toGov(d.payload), `${d.scope}: ${d.field}`, `pol-${d.id}`); }}>Apply via ML-DSA-65</Btn>} />)}</div>
          : <div className="text-xs ink-muted">Manifest matches live on-chain vault state cleanly. Edit timelockSecs, caps, or allowlists above to preview governance diffs.</div>}
    </Panel>
  );
}
