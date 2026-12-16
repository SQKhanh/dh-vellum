import {
  Address,
  Contract,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import { HttpGuardError } from "./rateLimiter";

const MAX_FEE_STROOPS = 3_000_000n;
const MAX_RESOURCE_FEE_STROOPS = 2_500_000n;

const ALLOWED_VAULT_FNS = new Set([
  "deposit_to_lane",
  "delegate_fast_transfer",
  "propose_transfer",
  "approve_proposal",
  "execute_proposal",
  "govern",
  "bump_ttl",
]);

const verifiedVaults = new Set<string>(
  deployment.showcaseVaultId ? [deployment.showcaseVaultId] : [],
);

export function registerVerifiedVault(vaultId: string): void {
  if (vaultId.startsWith("C") && vaultId.length === 56) {
    verifiedVaults.add(vaultId);
  }
}

async function isFactoryVault(contractId: string): Promise<boolean> {
  if (contractId === deployment.showcaseVaultId || verifiedVaults.has(contractId)) {
    return true;
  }
  if (!deployment.factoryId) return false;

  try {
    const server = getRpcServer();
    const dummy = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
    const fac = new Contract(deployment.factoryId);
    const dummyTx = (op: xdr.Operation) =>
      new TransactionBuilder(
        { accountId: () => dummy, sequenceNumber: () => "0", incrementSequenceNumber: () => {} },
        { fee: "100", networkPassphrase: TESTNET_PASSPHRASE },
      )
        .addOperation(op)
        .setTimeout(30)
        .build();

    const cntSim = await server.simulateTransaction(dummyTx(fac.call("get_vault_count")));
    if (!rpc.Api.isSimulationSuccess(cntSim) || !cntSim.result?.retval) return false;
    const total = Number(scValToNative(cntSim.result.retval));
    const start = Math.max(0, total - 40);
    const indices = Array.from({ length: total - start }, (_, i) => total - 1 - i);

    const checks = await Promise.all(
      indices.map(async (idx) => {
        const sim = await server.simulateTransaction(
          dummyTx(fac.call("get_vault_at", nativeToScVal(BigInt(idx), { type: "u64" }))),
        );
        if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) return null;
        return String(scValToNative(sim.result.retval));
      }),
    );
    for (const v of checks) {
      if (v) verifiedVaults.add(v);
    }
    return verifiedVaults.has(contractId);
  } catch {
    return false;
  }
}

function assertAuthTreeSafe(
  auths: xdr.SorobanAuthorizationEntry[] | undefined,
  sponsorPublicKey: string,
): void {
  if (!auths) return;
  const checkInv = (inv: xdr.SorobanAuthorizedInvocation) => {
    const fn = inv.function;
    if (fn.type === "sorobanAuthorizedFunctionTypeContractFn") {
      const target = Address.fromScAddress(fn.value.contractAddress).toString();
      const fnName = fn.value.functionName.toString();
      if ((target === XLM_SAC_TESTNET || target === USDC_SAC_TESTNET) && fnName === "transfer") {
        // User-authorized deposit transfers to vault; sponsor impersonation is blocked below.
      }
    } else {
      throw new HttpGuardError(403, "Contract creation auth invocations are blocked");
    }
    for (const sub of inv.subInvocations ?? []) {
      checkInv(sub);
    }
  };

  for (const entry of auths) {
    const cred = entry.credentials;
    if (cred.type === "sorobanCredentialsSourceAccount") {
      throw new HttpGuardError(403, "Sponsor sourceAccount authorization is forbidden");
    }
    if (cred.type === "sorobanCredentialsAddress") {
      const addr = Address.fromScAddress(cred.value.address).toString();
      if (addr === sponsorPublicKey) {
        throw new HttpGuardError(403, "Transaction cannot spend sponsor assets");
      }
    }
    checkInv(entry.rootInvocation);
  }
}

export async function assertSafeRelayOperation(
  invokeOp: {
    type: string;
    source?: string;
    func: xdr.HostFunction;
    auth?: xdr.SorobanAuthorizationEntry[];
  },
  sponsorPublicKey: string,
): Promise<void> {
  if (invokeOp.type !== "invokeHostFunction") {
    throw new HttpGuardError(400, "Only invokeHostFunction operations are permitted");
  }
  if (invokeOp.source && invokeOp.source === sponsorPublicKey) {
    throw new HttpGuardError(403, "Operation source cannot impersonate relay sponsor");
  }
  if (invokeOp.func.type !== "hostFunctionTypeInvokeContract") {
    throw new HttpGuardError(403, "WASM uploads and raw contract deployments are forbidden");
  }

  const inv = invokeOp.func.value as xdr.InvokeContractArgs;
  const targetContract = Address.fromScAddress(inv.contractAddress).toString();
  const fnName = inv.functionName.toString();

  if (targetContract === XLM_SAC_TESTNET || targetContract === USDC_SAC_TESTNET) {
    throw new HttpGuardError(403, "Direct token SAC calls cannot be relayed by sponsor");
  }
  if (!ALLOWED_VAULT_FNS.has(fnName)) {
    throw new HttpGuardError(403, `Function '${fnName}' is not permitted on relay`);
  }
  if (fnName === "govern") {
    const actionVal = inv.args[2];
    const native = actionVal ? scValToNative(actionVal) : null;
    if (Array.isArray(native) && String(native[0]) === "UpgradeWasm") {
      throw new HttpGuardError(403, "Contract WASM upgrades are forbidden on public relay");
    }
  }
  if (!(await isFactoryVault(targetContract))) {
    throw new HttpGuardError(403, "Target contract is not an authenticated Vellum vault");
  }
  assertAuthTreeSafe(invokeOp.auth, sponsorPublicKey);
}

export async function assertSafeRelayTransaction(
  tx: Transaction,
  sponsorPublicKey: string,
): Promise<void> {
  if (!("operations" in tx) || tx.operations.length !== 1) {
    throw new HttpGuardError(400, "Relay requires a single-operation standard Transaction");
  }
  if (BigInt(tx.fee) > MAX_FEE_STROOPS) {
    throw new HttpGuardError(400, "Transaction fee exceeds sponsor safety limit");
  }
  const env = tx.toEnvelope();
  if (env.type !== "envelopeTypeTx") {
    throw new HttpGuardError(400, "FeeBump or V0 transactions are forbidden");
  }
  const ext = env.value.tx.ext;
  if (ext.type === "sorobanData" && ext.value.resourceFee > MAX_RESOURCE_FEE_STROOPS) {
    throw new HttpGuardError(400, "Soroban resourceFee exceeds sponsor safety limit");
  }
  await assertSafeRelayOperation(
    tx.operations[0] as Parameters<typeof assertSafeRelayOperation>[0],
    sponsorPublicKey,
  );
}
