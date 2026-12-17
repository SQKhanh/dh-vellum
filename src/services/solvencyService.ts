import { Address } from "@stellar/stellar-sdk";
import { bytesToHex } from "@/adapters/crypto";
import { simulateReadOnlyOnNetwork } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import { buildSolvencyProofReport, type SolvencyProofReport } from "@/domain/solvencyVerifier";
import type { NetworkId } from "@/domain/storageAdapter";
import { loadVaultState } from "./vaultReader";

const toHexOrNull = (val: unknown): string | null => {
  if (val instanceof Uint8Array) return bytesToHex(val);
  if (Array.isArray(val)) return bytesToHex(Uint8Array.from(val as number[]));
  return typeof val === "string" && /^[0-9a-f]{64}$/i.test(val) ? val : null;
};

const attestCache = new Map<string, { factoryVerified: boolean; expectedWasmSha256Hex: string }>();

export function clearSolvencyAttestCache(): void {
  attestCache.clear();
}

export async function runLiveSolvencyVerification(
  vaultId: string,
  network: NetworkId = "testnet",
): Promise<SolvencyProofReport> {
  const clean = vaultId.trim();
  if (!/^C[A-Z2-7]{55}$/.test(clean)) throw new Error("Enter a valid 56-character Soroban vault contract C... address.");

  const attestKey = `${network}:${deployment.factoryId}:${clean}`;
  const cachedAttest = network === "testnet" ? attestCache.get(attestKey) : undefined;

  const [vault, factoryChk, wasmChk] = await Promise.all([
    loadVaultState(clean, { forceRefresh: true, network }),
    network === "testnet" && !cachedAttest
      ? simulateReadOnlyOnNetwork<boolean>("testnet", deployment.factoryId, "is_vault", new Address(clean).toScVal()).catch(() => null)
      : Promise.resolve(null),
    network === "testnet" && !cachedAttest
      ? simulateReadOnlyOnNetwork<unknown>("testnet", deployment.factoryId, "get_wasm_hash").catch(() => null)
      : Promise.resolve(null),
  ]);

  const factoryVerified = cachedAttest
    ? cachedAttest.factoryVerified
    : factoryChk && factoryChk.ok ? Boolean(factoryChk.value) : null;
  const expectedWasmSha256Hex = cachedAttest
    ? cachedAttest.expectedWasmSha256Hex
    : wasmChk && wasmChk.ok ? toHexOrNull(wasmChk.value) : (network === "testnet" ? deployment.vaultWasmHash : null);

  if (network === "testnet" && !cachedAttest && factoryVerified === true && expectedWasmSha256Hex) {
    attestCache.set(attestKey, { factoryVerified: true, expectedWasmSha256Hex });
  }

  return buildSolvencyProofReport({
    vault,
    network,
    factoryId: network === "testnet" ? deployment.factoryId : null,
    factoryVerified,
    expectedWasmSha256Hex,
  });
}
