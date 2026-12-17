import {
  Address,
  Contract,
  Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  SIM_READONLY_ACCOUNT,
  TESTNET_PASSPHRASE,
  USDC_SAC_TESTNET,
  XLM_SAC_TESTNET,
} from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import { HttpGuardError } from "./rateLimiter";

const ALLOWED_FNS = new Set([
  "deposit_to_lane",
  "batch_deposit_to_lanes",
  "delegate_fast_transfer",
  "create_disbursement",
  "approve_disbursement",
  "execute_disbursement",
  "govern",
  "bump_ttl",
]);

const verifiedVaults = new Set<string>(
  deployment.showcaseVaultId ? [deployment.showcaseVaultId] : [],
);

export function registerVerifiedVault(id: string) {
  if (id.startsWith("C") && id.length === 56) {
    verifiedVaults.add(id);
  }
}

export async function isFactoryVault(contractId: string): Promise<boolean> {
  if (contractId === deployment.showcaseVaultId || verifiedVaults.has(contractId)) {
    return true;
  }
  if (!deployment.factoryId) {
    return false;
  }
  try {
    const dummy = {
      accountId: () => SIM_READONLY_ACCOUNT,
      sequenceNumber: () => "0",
      incrementSequenceNumber: () => {},
    };
    const tx = new TransactionBuilder(dummy, { fee: "100", networkPassphrase: TESTNET_PASSPHRASE })
      .addOperation(new Contract(deployment.factoryId).call("is_vault", new Address(contractId).toScVal()))
      .setTimeout(30)
      .build();
    const sim = await getRpcServer().simulateTransaction(tx);
    const reg =
      rpc.Api.isSimulationSuccess(sim) && sim.result?.retval
        ? Boolean(scValToNative(sim.result.retval))
        : false;
    if (reg) {
      verifiedVaults.add(contractId);
    }
    return reg;
  } catch {
    return false;
  }
}

function assertAuthTreeSafe(
  auths: xdr.SorobanAuthorizationEntry[] | undefined,
  sponsor: string | null,
): void {
  const walk = (inv: xdr.SorobanAuthorizedInvocation) => {
    if (inv.function.type !== "sorobanAuthorizedFunctionTypeContractFn") {
      throw new HttpGuardError(403, "Contract creation auth invocations are blocked");
    }
    for (const sub of inv.subInvocations ?? []) {
      walk(sub);
    }
  };
  for (const e of auths ?? []) {
    if (e.credentials.type === "sorobanCredentialsSourceAccount") {
      throw new HttpGuardError(403, "Sponsor sourceAccount authorization is forbidden");
    }
    if (
      sponsor &&
      e.credentials.type === "sorobanCredentialsAddress" &&
      Address.fromScAddress(e.credentials.value.address).toString() === sponsor
    ) {
      throw new HttpGuardError(403, "Transaction cannot spend sponsor assets");
    }
    walk(e.rootInvocation);
  }
}

export async function assertSafeRelayOperation(
  op: {
    type: string;
    source?: string;
    func: xdr.HostFunction;
    auth?: xdr.SorobanAuthorizationEntry[];
  },
  sponsor: string | null,
): Promise<void> {
  if (op.type !== "invokeHostFunction") {
    throw new HttpGuardError(400, "Only invokeHostFunction operations are permitted");
  }
  if (sponsor && op.source === sponsor) {
    throw new HttpGuardError(403, "Operation source cannot impersonate relay sponsor");
  }
  if (op.func.type !== "hostFunctionTypeInvokeContract") {
    throw new HttpGuardError(403, "WASM uploads and raw contract deployments are forbidden");
  }
  const inv = op.func.value as xdr.InvokeContractArgs;
  const target = Address.fromScAddress(inv.contractAddress).toString();
  const fn = inv.functionName.toString();
  if (target === XLM_SAC_TESTNET || target === USDC_SAC_TESTNET) {
    throw new HttpGuardError(403, "Direct token SAC calls cannot be relayed by sponsor");
  }
  if (!ALLOWED_FNS.has(fn)) {
    throw new HttpGuardError(403, `Function '${fn}' is not permitted on relay`);
  }
  if (fn === "govern") {
    const n = inv.args[2] ? scValToNative(inv.args[2]) : null;
    if (
      Array.isArray(n) &&
      (String(n[0]) === "UpgradeWasm" || (String(n[0]) === "Bytes32Action" && Number(n[1]) === 3))
    ) {
      throw new HttpGuardError(403, "Contract WASM upgrades are forbidden on public relay");
    }
  }
  if (!(await isFactoryVault(target))) {
    throw new HttpGuardError(403, "Target contract is not an authenticated Vellum vault");
  }
  assertAuthTreeSafe(op.auth, sponsor);
}

export async function assertSafeRelayTransaction(
  tx: Transaction,
  sponsor: string | null,
): Promise<void> {
  if (!("operations" in tx) || tx.operations.length !== 1) {
    throw new HttpGuardError(400, "Relay requires a single-operation standard Transaction");
  }
  if (BigInt(tx.fee) > 3_000_000n) {
    throw new HttpGuardError(400, "Transaction fee exceeds sponsor safety limit");
  }
  const env = tx.toEnvelope();
  if (env.type !== "envelopeTypeTx") {
    throw new HttpGuardError(400, "FeeBump or V0 transactions are forbidden");
  }
  if (env.value.tx.ext.type === "sorobanData" && env.value.tx.ext.value.resourceFee > 2_500_000n) {
    throw new HttpGuardError(400, "Soroban resourceFee exceeds sponsor safety limit");
  }
  await assertSafeRelayOperation(
    tx.operations[0] as Parameters<typeof assertSafeRelayOperation>[0],
    sponsor,
  );
}
