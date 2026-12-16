import type { CfoSignerView, VaultState } from "./types";

export interface OfflineRecoveryBundleV1 {
  schema: "vellum.recovery.v1";
  networkPassphrase: string;
  exportedAtIso: string;
  vaultId: string;
  factoryId: string;
  cfoPqPkHashHex: string;
  cfoPqPublicKeyHex: string | null;
  // Only populated for browser ephemeral Testnet sandboxes so offline verifier can test real signatures without risking prod custody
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

export function canonicalRecoveryPayload(
  b: Omit<OfflineRecoveryBundleV1, "sha256PayloadChecksum">,
): string {
  return JSON.stringify({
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
}

export function buildRecoveryPayloadObject(params: {
  vault: VaultState;
  factoryId: string;
  networkPassphrase: string;
  cfoPqPublicKeyHex: string | null;
  sandboxTestnetPqSecretHex: string | null;
}): Omit<OfflineRecoveryBundleV1, "sha256PayloadChecksum"> {
  const { vault } = params;
  return {
    schema: "vellum.recovery.v1",
    networkPassphrase: params.networkPassphrase,
    exportedAtIso: new Date().toISOString(),
    vaultId: vault.vaultId,
    factoryId: params.factoryId,
    cfoPqPkHashHex: vault.config.cfoPqPkHashHex,
    cfoPqPublicKeyHex: params.cfoPqPublicKeyHex,
    sandboxTestnetPqSecretHex: vault.isShowcase ? null : params.sandboxTestnetPqSecretHex,
    cfoSigners: vault.cfoSigners,
    quorumThreshold: vault.config.quorumThreshold,
    proposer: vault.config.proposer,
    auditor: vault.config.auditor,
    govNonce: vault.govNonce,
    laneSummaries: vault.lanes.map((l) => ({
      laneId: l.laneId,
      label: l.label,
      muxedAddress: l.muxedAddress,
      delegate: l.delegate,
      xlmBalanceStroops: l.xlmBalanceStroops,
      usdcBalanceStroops: l.usdcBalanceStroops,
    })),
  };
}
