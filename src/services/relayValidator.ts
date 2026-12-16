import { Address, Contract, Transaction, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import { HttpGuardError } from "./rateLimiter";

const MAX_FEE_STROOPS = 3_000_000n;
const MAX_RESOURCE_FEE_STROOPS = 2_500_000n;
const ALLOWED_VAULT_FNS = new Set([
  "deposit_to_lane", "batch_deposit_to_lanes", "delegate_fast_transfer",
  "create_disbursement", "approve_disbursement", "execute_disbursement", "govern", "bump_ttl",
]);
const verifiedVaults = new Set<string>(deployment.showcaseVaultId ? [deployment.showcaseVaultId] : []);

export function registerVerifiedVault(vaultId: string): void {
  if (vaultId.startsWith("C") && vaultId.length === 56) verifiedVaults.add(vaultId);
}

export async function isFactoryVault(contractId: string): Promise<boolean> {
  if (contractId === deployment.showcaseVaultId || verifiedVaults.has(contractId)) return true;
  if (!deployment.factoryId) return false;
  try {
    const dummy = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
    const tx = new TransactionBuilder({ accountId: () => dummy, sequenceNumber: () => "0", incrementSequenceNumber: () => {} }, { fee: "100", networkPassphrase: TESTNET_PASSPHRASE })
      .addOperation(new Contract(deployment.factoryId).call("is_vault", new Address(contractId).toScVal())).setTimeout(30).build();
    const sim = await getRpcServer().simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) return false;
    const reg = Boolean(scValToNative(sim.result.retval));
    if (reg) verifiedVaults.add(contractId);
    return reg;
  } catch { return false; }
}

function assertAuthTreeSafe(auths: xdr.SorobanAuthorizationEntry[] | undefined, sponsorPublicKey: string | null): void {
  if (!auths) return;
  const checkInv = (inv: xdr.SorobanAuthorizedInvocation) => {
    if (inv.function.type !== "sorobanAuthorizedFunctionTypeContractFn") {
      throw new HttpGuardError(403, "Contract creation auth invocations are blocked");
    }
    for (const sub of inv.subInvocations ?? []) checkInv(sub);
  };
  for (const entry of auths) {
    if (entry.credentials.type === "sorobanCredentialsSourceAccount") throw new HttpGuardError(403, "Sponsor sourceAccount authorization is forbidden");
    if (sponsorPublicKey && entry.credentials.type === "sorobanCredentialsAddress" && Address.fromScAddress(entry.credentials.value.address).toString() === sponsorPublicKey) {
      throw new HttpGuardError(403, "Transaction cannot spend sponsor assets");
    }
    checkInv(entry.rootInvocation);
  }
}

export async function assertSafeRelayOperation(
  invokeOp: { type: string; source?: string; func: xdr.HostFunction; auth?: xdr.SorobanAuthorizationEntry[] },
  sponsorPublicKey: string | null,
): Promise<void> {
  if (invokeOp.type !== "invokeHostFunction") throw new HttpGuardError(400, "Only invokeHostFunction operations are permitted");
  if (sponsorPublicKey && invokeOp.source && invokeOp.source === sponsorPublicKey) throw new HttpGuardError(403, "Operation source cannot impersonate relay sponsor");
  if (invokeOp.func.type !== "hostFunctionTypeInvokeContract") throw new HttpGuardError(403, "WASM uploads and raw contract deployments are forbidden");

  const inv = invokeOp.func.value as xdr.InvokeContractArgs;
  const target = Address.fromScAddress(inv.contractAddress).toString();
  const fnName = inv.functionName.toString();
  if (target === XLM_SAC_TESTNET || target === USDC_SAC_TESTNET) throw new HttpGuardError(403, "Direct token SAC calls cannot be relayed by sponsor");
  if (!ALLOWED_VAULT_FNS.has(fnName)) throw new HttpGuardError(403, `Function '${fnName}' is not permitted on relay`);
  if (fnName === "govern") {
    const n = inv.args[2] ? scValToNative(inv.args[2]) : null;
    if (Array.isArray(n) && (String(n[0]) === "UpgradeWasm" || (String(n[0]) === "Bytes32Action" && Number(n[1]) === 3))) {
      throw new HttpGuardError(403, "Contract WASM upgrades are forbidden on public relay");
    }
  }
  if (!(await isFactoryVault(target))) throw new HttpGuardError(403, "Target contract is not an authenticated Vellum vault");
  assertAuthTreeSafe(invokeOp.auth, sponsorPublicKey);
}

export async function assertSafeRelayTransaction(tx: Transaction, sponsorPublicKey: string | null): Promise<void> {
  if (!("operations" in tx) || tx.operations.length !== 1) throw new HttpGuardError(400, "Relay requires a single-operation standard Transaction");
  if (BigInt(tx.fee) > MAX_FEE_STROOPS) throw new HttpGuardError(400, "Transaction fee exceeds sponsor safety limit");
  const env = tx.toEnvelope();
  if (env.type !== "envelopeTypeTx") throw new HttpGuardError(400, "FeeBump or V0 transactions are forbidden");
  const ext = env.value.tx.ext;
  if (ext.type === "sorobanData" && ext.value.resourceFee > MAX_RESOURCE_FEE_STROOPS) throw new HttpGuardError(400, "Soroban resourceFee exceeds sponsor safety limit");
  await assertSafeRelayOperation(tx.operations[0] as Parameters<typeof assertSafeRelayOperation>[0], sponsorPublicKey);
}
