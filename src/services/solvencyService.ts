import { bytesToHex } from "@/adapters/crypto"
import { simulateReadOnlyOnNetwork } from "@/adapters/stellarRpc"
import { sc } from "@/adapters/xdrCodec"
import deployment from "@/config/testnet-deployment.json"
import { buildSolvencyProofReport, type SolvencyProofReport } from "@/domain/solvencyVerifier"
import { SAFE_RX, type NetworkId } from "@/domain/storageAdapter"
import { loadVaultState } from "./vaultReader"

interface AttestEntry {
  factoryVerified: boolean;
  expectedWasmSha256Hex: string
}

const toHexOrNull = (val: unknown): string | null =>
  val instanceof Uint8Array
    ? bytesToHex(val)
    : Array.isArray(val)
      ? bytesToHex(Uint8Array.from(val as number[]))
      : typeof val === "string" && SAFE_RX.hex64.test(val) ? val : null

const attestCache = new Map<string, AttestEntry>()
export const clearSolvencyAttestCache = () => { attestCache.clear() }

export async function runLiveSolvencyVerification(vaultId: string, network: NetworkId = "testnet"): Promise<SolvencyProofReport> {
  const clean = vaultId.trim()
  if (!SAFE_RX.contract.test(clean)) throw new Error("Enter a valid 56-character Soroban vault contract C... address.")
  const key = `${network}:${deployment.factoryId}:${clean}`
  const cached = network === "testnet" ? attestCache.get(key) : undefined
  const needSim = network === "testnet" && !cached
  const [vault, fChk, wChk] = await Promise.all([
    loadVaultState(clean, { forceRefresh: true, network }),
    needSim ? simulateReadOnlyOnNetwork<boolean>("testnet", deployment.factoryId, "is_vault", sc.addrV(clean)).catch(() => null) : Promise.resolve(null),
    needSim ? simulateReadOnlyOnNetwork<unknown>("testnet", deployment.factoryId, "get_wasm_hash").catch(() => null) : Promise.resolve(null),
  ])
  const factoryVerified = cached ? cached.factoryVerified : fChk?.ok ? Boolean(fChk.value) : null
  const expectedWasmSha256Hex = cached
    ? cached.expectedWasmSha256Hex
    : wChk?.ok ? toHexOrNull(wChk.value) : network === "testnet" ? deployment.vaultWasmHash : null
  if (needSim && factoryVerified === true && expectedWasmSha256Hex) attestCache.set(key, { factoryVerified: true, expectedWasmSha256Hex })
  return buildSolvencyProofReport({ vault, network, factoryId: network === "testnet" ? deployment.factoryId : null, factoryVerified, expectedWasmSha256Hex })
}
