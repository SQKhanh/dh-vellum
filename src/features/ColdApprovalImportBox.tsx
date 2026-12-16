"use client";

import { useState } from "react";
import { CheckCircle2, KeyRound, ShieldAlert, Upload } from "lucide-react";
import type { ColdApprovalPacketV1 } from "@/domain/coldApprovalPacket";
import type { NetworkId } from "@/domain/storageAdapter";
import type { DisbursementView, VaultState } from "@/domain/types";
import { submitColdApprovalPacket, verifyColdApprovalPacket } from "@/services/coldApprovalRelay";
import { StatusLabel } from "./shared/StatusHelpers";

export function ColdApprovalImportBox({
  vault, disb, network, busy, onRelayed, onBusyChange, onError,
}: {
  vault: VaultState; disb: DisbursementView; network: NetworkId; busy: string | null;
  onRelayed: (txHash: string, msg: string) => Promise<void>;
  onBusyChange: (b: string | null) => void;
  onError: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rawJson, setRawJson] = useState("");
  const [verified, setVerified] = useState<ColdApprovalPacketV1 | null>(null);
  const [checkErr, setCheckErr] = useState<string | null>(null);

  const runVerify = async (text: string) => {
    setRawJson(text);
    setVerified(null);
    setCheckErr(null);
    if (!text.trim()) return;
    try {
      const pkt = await verifyColdApprovalPacket(text, { vault, disb, network });
      setVerified(pkt);
    } catch (e) {
      setCheckErr(e instanceof Error ? e.message : "Invalid Cold ML-DSA-65 signature packet");
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size <= 0 || file.size > 64 * 1024) {
      setCheckErr("Cold ML-DSA-65 packet file must be between 1 byte and 64 KB.");
      return;
    }
    await runVerify(await file.text());
  };

  const handleRelay = async () => {
    if (!verified) return;
    onBusyChange("cold-pq");
    try {
      const res = await submitColdApprovalPacket(verified);
      setRawJson("");
      setVerified(null);
      await onRelayed(res.hash, `Relayed Cold ML-DSA-65 approval (w=2)`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Cold ML-DSA-65 relay failed");
    } finally {
      onBusyChange(null);
    }
  };

  const cliHint = `npm run verify:recovery -- --sign-disbursement --bundle <recovery-kit.json> --disb-id ${disb.id} --manifest-hash ${disb.manifestHashHex} --expiry-ledger ${vault.ledger.sequence + 300} --json`;

  return (
    <div className="subtle-panel p-3.5 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold inline-flex items-center gap-1.5">
          <KeyRound className="h-4 w-4" style={{ color: "var(--accent-primary)" }} />
          <span>Air-Gapped Cold ML-DSA-65 Signature Relay</span>
        </div>
        <button type="button" onClick={() => setOpen((v) => !v)} className="btn-secondary min-h-[44px] px-3 font-medium">
          {open ? "Hide Cold Signer" : "Import Cold ML-DSA-65"}
        </button>
      </div>

      {open && (
        <div className="space-y-2.5 border-t pt-2.5" style={{ borderColor: "var(--border-hairline)" }}>
          <div style={{ color: "var(--ink-secondary)" }}>
            Sign offline on an air-gapped machine (<code className="code-addr break-all">{cliHint}</code>), then import or paste the JSON packet below:
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3 font-medium cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              <span>Upload .json Packet</span>
              <input type="file" accept=".json,application/json" className="hidden" onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {verified && <StatusLabel tone="ok" text={`FIPS-204 Verified · PK ${verified.pqPkHashHex.slice(0, 10)}... · Exp #${verified.expiryLedger}`} />}
          </div>
          <textarea
            aria-label="Cold ML-DSA-65 signature packet JSON"
            rows={3}
            value={rawJson}
            onChange={(e) => { void runVerify(e.target.value); }}
            placeholder='{"schema":"vellum.cold-approval.v1","network":"testnet",...}'
            className="field-input code-addr w-full p-2.5 text-[11px]"
          />
          {checkErr && (
            <div role="alert" className="flex items-center gap-1.5" style={{ color: "var(--accent-danger)" }}>
              <ShieldAlert className="h-4 w-4 shrink-0" /><span>{checkErr}</span>
            </div>
          )}
          {verified && (
            <button type="button" disabled={busy !== null} onClick={() => void handleRelay()} className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium disabled:opacity-45">
              <CheckCircle2 className="h-4 w-4" />
              <span>{busy === "cold-pq" ? "Relaying Cold Signature..." : "Relay Cold ML-DSA-65 Approval (w=2)"}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
