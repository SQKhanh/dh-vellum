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

export async function runLiveSolvencyVerification(
  vaultId: string,
  network: NetworkId = "testnet",
): Promise<SolvencyProofReport> {
  const clean = vaultId.trim();
  if (!/^C[A-Z2-7]{55}$/.test(clean)) throw new Error("Enter a valid 56-character Soroban vault contract C... address.");

  const [vault, factoryChk, wasmChk] = await Promise.all([
    loadVaultState(clean, { forceRefresh: true, network }),
    network === "testnet"
      ? simulateReadOnlyOnNetwork<boolean>("testnet", deployment.factoryId, "is_vault", new Address(clean).toScVal()).catch(() => null)
      : Promise.resolve(null),
    network === "testnet"
      ? simulateReadOnlyOnNetwork<unknown>("testnet", deployment.factoryId, "get_wasm_hash").catch(() => null)
      : Promise.resolve(null),
  ]);

  const factoryVerified = factoryChk && factoryChk.ok ? Boolean(factoryChk.value) : null;
  const expectedWasmSha256Hex = wasmChk && wasmChk.ok ? toHexOrNull(wasmChk.value) : (network === "testnet" ? deployment.vaultWasmHash : null);

  return buildSolvencyProofReport({
    vault,
    network,
    factoryId: network === "testnet" ? deployment.factoryId : null,
    factoryVerified,
    expectedWasmSha256Hex,
  });
}
