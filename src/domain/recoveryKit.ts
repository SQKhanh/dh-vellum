import type { CfoSignerView, VaultState } from "./types";

export interface OfflineRecoveryBundleV1 {
  schema: "vellum.recovery.v1";
  networkPassphrase: string;
  exportedAtIso: string;
  vaultId: string;
  factoryId: string;
  cfoPqPkHashHex: string;
  cfoPqPublicKeyHex: string | null;
  sandboxTestnetPqSecretHex: string | null;
  cfoSigners: CfoSignerView[];
  quorumThreshold: number;
  proposer: string;
  auditor: string;
  govNonce: number;
  laneSummaries: Array<{
    laneId: number;
    label: string;
    muxedAddress: string;
    delegate: string;
    xlmBalanceStroops: string;
    usdcBalanceStroops: string;
  }>;
  sha256PayloadChecksum: string;
}

export const canonicalRecoveryPayload = (
  b: Omit<OfflineRecoveryBundleV1, "sha256PayloadChecksum">,
) =>
  JSON.stringify({
    auditor: b.auditor,
    cfoPqPkHashHex: b.cfoPqPkHashHex,
    cfoPqPublicKeyHex: b.cfoPqPublicKeyHex,
    cfoSigners: b.cfoSigners,
    exportedAtIso: b.exportedAtIso,
    factoryId: b.factoryId,
    govNonce: b.govNonce,
    laneSummaries: b.laneSummaries,
    networkPassphrase: b.networkPassphrase,
    proposer: b.proposer,
    quorumThreshold: b.quorumThreshold,
    sandboxTestnetPqSecretHex: b.sandboxTestnetPqSecretHex,
    schema: b.schema,
    vaultId: b.vaultId,
  });

export function buildRecoveryPayloadObject(p: {
  vault: VaultState;
  factoryId: string;
  networkPassphrase: string;
  cfoPqPublicKeyHex: string | null;
  sandboxTestnetPqSecretHex: string | null;
}): Omit<OfflineRecoveryBundleV1, "sha256PayloadChecksum"> {
  const { vault } = p;
  return {
    schema: "vellum.recovery.v1",
    networkPassphrase: p.networkPassphrase,
    exportedAtIso: new Date().toISOString(),
    vaultId: vault.vaultId,
    factoryId: p.factoryId,
    cfoPqPkHashHex: vault.config.cfoPqPkHashHex,
    cfoPqPublicKeyHex: p.cfoPqPublicKeyHex,
    sandboxTestnetPqSecretHex: vault.isShowcase ? null : p.sandboxTestnetPqSecretHex,
    cfoSigners: vault.cfoSigners,
    quorumThreshold: vault.config.quorumThreshold,
    proposer: vault.config.proposer,
    auditor: vault.config.auditor,
    govNonce: vault.govNonce,
    laneSummaries: vault.lanes.map((lane) => ({
      laneId: lane.laneId,
      label: lane.label,
      muxedAddress: lane.muxedAddress,
      delegate: lane.delegate,
      xlmBalanceStroops: lane.xlmBalanceStroops,
      usdcBalanceStroops: lane.usdcBalanceStroops,
    })),
  };
}
