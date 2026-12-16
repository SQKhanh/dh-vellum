import { Keypair, Operation, Transaction, TransactionBuilder, authorizeEntry, xdr } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
import { signWithFreighter } from "@/adapters/freighter";
import { formatContractErrorMessage } from "@/domain/policyMath";

export interface TxResult { hash: string; returnValue: unknown; status: string }

export async function prepareAndRelay(op: xdr.Operation, authSigners: Keypair[], freighterAddr?: string | null): Promise<TxResult> {
  const prepRes = await fetch("/api/testnet/relay", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "prepare", opXdrBase64: op.toXDR("base64"), sourcePublicKey: freighterAddr ?? undefined }),
  });
  const prepData = (await prepRes.json()) as { ok?: boolean; error?: string; txXdrBase64?: string; latestLedger?: number };
  if (!prepRes.ok || !prepData.ok || !prepData.txXdrBase64) throw new Error(formatContractErrorMessage(prepData.error || "Simulation failed"));

  let tx = TransactionBuilder.fromXDR(prepData.txXdrBase64, TESTNET_PASSPHRASE) as Transaction;
  const validUntil = (prepData.latestLedger ?? 0) + 100;
  const invokeOp = tx.operations[0];
  if (authSigners.length > 0 && invokeOp?.type === "invokeHostFunction" && invokeOp.auth?.length) {
    const signedAuths = await Promise.all(invokeOp.auth.map(async (e) => {
      let cur = e;
      for (const kp of authSigners) {
        try { cur = await authorizeEntry(cur, kp, validUntil, TESTNET_PASSPHRASE); } catch { /* skip */ }
      }
      return cur;
    }));
    const env = tx.toEnvelope();
    const sorobanData = env.type === "envelopeTypeTx" && env.value.tx.ext.type === "sorobanData" ? env.value.tx.ext.value : undefined;
    const cloned = TransactionBuilder.cloneFrom(tx, { networkPassphrase: TESTNET_PASSPHRASE, sorobanData });
    cloned.clearOperations();
    cloned.addOperation(Operation.invokeHostFunction({ source: invokeOp.source, func: invokeOp.func, auth: signedAuths }));
    tx = cloned.build();
  }
  if (freighterAddr) {
    tx = TransactionBuilder.fromXDR(await signWithFreighter(tx.toXDR(), TESTNET_PASSPHRASE, freighterAddr), TESTNET_PASSPHRASE) as Transaction;
  }
  const subRes = await fetch("/api/testnet/relay", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "submit", txXdrBase64: tx.toXDR(), signedByFreighter: Boolean(freighterAddr) }),
  });
  const subData = (await subRes.json()) as { ok?: boolean; error?: string; hash?: string; returnValue?: unknown };
  if (!subRes.ok || !subData.ok || !subData.hash) throw new Error(formatContractErrorMessage(subData.error || "Relay submission failed"));
  return { hash: subData.hash, returnValue: subData.returnValue ?? null, status: "SUCCESS" };
}
