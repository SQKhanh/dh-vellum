import {
  Keypair,
  Operation,
  Transaction,
  TransactionBuilder,
  authorizeEntry,
  xdr,
} from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE } from "@/adapters/constants";
import { signWithFreighter } from "@/adapters/freighter";
import { formatContractErrorMessage } from "@/domain/policyMath";

export interface TxResult {
  hash: string;
  returnValue: unknown;
  status: string;
}

/** Simulates via `/api/testnet/relay`, applies Soroban auth + Freighter signature, and submits. */
export async function prepareAndRelay(
  op: xdr.Operation,
  authSigners: Keypair[],
  freighterAddr?: string | null,
): Promise<TxResult> {
  const prepRes = await fetch("/api/testnet/relay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "prepare",
      opXdrBase64: op.toXDR("base64"),
      sourcePublicKey: freighterAddr ?? undefined,
    }),
  });
  const prepData = (await prepRes.json()) as {
    ok?: boolean;
    error?: string;
    txXdrBase64?: string;
    latestLedger?: number;
    sponsorPublicKey?: string;
  };
  if (!prepRes.ok || !prepData.ok || !prepData.txXdrBase64) {
    throw new Error(formatContractErrorMessage(prepData.error || "Simulation failed"));
  }

  let tx = TransactionBuilder.fromXDR(prepData.txXdrBase64, TESTNET_PASSPHRASE) as Transaction;
  const validUntil = (prepData.latestLedger ?? 0) + 100;

  if (authSigners.length > 0 && tx.operations[0]?.type === "invokeHostFunction") {
    const invokeOp = tx.operations[0];
    const auths = invokeOp.auth ?? [];
    if (auths.length > 0) {
      const signedAuths = await Promise.all(
        auths.map(async (entry) => {
          let updated = entry;
          for (const kp of authSigners) {
            try {
              updated = await authorizeEntry(updated, kp, validUntil, TESTNET_PASSPHRASE);
            } catch {
              // skip non-matching entry
            }
          }
          return updated;
        }),
      );
      const env = tx.toEnvelope();
      const sorobanData =
        env.type === "envelopeTypeTx" && env.value.tx.ext.type === "sorobanData"
          ? env.value.tx.ext.value
          : undefined;
      const cloned = TransactionBuilder.cloneFrom(tx, { networkPassphrase: TESTNET_PASSPHRASE, sorobanData });
      cloned.clearOperations();
      cloned.addOperation(
        Operation.invokeHostFunction({ source: invokeOp.source, func: invokeOp.func, auth: signedAuths }),
      );
      tx = cloned.build();
    }
  }

  let finalXdr = tx.toXDR();
  if (freighterAddr) {
    finalXdr = await signWithFreighter(finalXdr, TESTNET_PASSPHRASE, freighterAddr);
    tx = TransactionBuilder.fromXDR(finalXdr, TESTNET_PASSPHRASE) as Transaction;
  }

  const subRes = await fetch("/api/testnet/relay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "submit",
      txXdrBase64: tx.toXDR(),
      signedByFreighter: Boolean(freighterAddr),
    }),
  });
  const subData = (await subRes.json()) as {
    ok?: boolean;
    error?: string;
    hash?: string;
    returnValue?: unknown;
  };
  if (!subRes.ok || !subData.ok || !subData.hash) {
    throw new Error(formatContractErrorMessage(subData.error || "Submission failed"));
  }
  return { hash: subData.hash, returnValue: subData.returnValue, status: "SUCCESS" };
}
