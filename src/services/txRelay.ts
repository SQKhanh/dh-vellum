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

interface RelayEnvelopeBase {
  ok?: boolean;
  error?: string;
}

async function relayCall<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const res = await fetch("/api/testnet/relay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as RelayEnvelopeBase & T;
  if (!res.ok || !data.ok) {
    throw new Error(formatContractErrorMessage(data.error || fallback));
  }
  return data;
}

export async function prepareAndRelay(
  op: xdr.Operation,
  authSigners: Keypair[],
  freighterAddr?: string | null,
): Promise<TxResult> {
  const prep = await relayCall<{ txXdrBase64?: string; latestLedger?: number }>(
    {
      mode: "prepare",
      opXdrBase64: op.toXDR("base64"),
      sourcePublicKey: freighterAddr ?? undefined,
    },
    "Simulation failed",
  );
  if (!prep.txXdrBase64) {
    throw new Error("Simulation failed");
  }
  let tx = TransactionBuilder.fromXDR(prep.txXdrBase64, TESTNET_PASSPHRASE) as Transaction;
  const validUntil = (prep.latestLedger ?? 0) + 100;
  const op0 = tx.operations[0];

  if (authSigners.length > 0 && op0?.type === "invokeHostFunction" && op0.auth?.length) {
    const auth = await Promise.all(
      op0.auth.map(async (e) => {
        let cur = e;
        for (const kp of authSigners) {
          try {
            cur = await authorizeEntry(cur, kp, validUntil, TESTNET_PASSPHRASE);
          } catch {
            /* skip unmatched signer */
          }
        }
        return cur;
      }),
    );
    const env = tx.toEnvelope();
    const sorobanData =
      env.type === "envelopeTypeTx" && env.value.tx.ext.type === "sorobanData"
        ? env.value.tx.ext.value
        : undefined;
    const cloned = TransactionBuilder.cloneFrom(tx, {
      networkPassphrase: TESTNET_PASSPHRASE,
      sorobanData,
    });
    cloned.clearOperations();
    cloned.addOperation(Operation.invokeHostFunction({ source: op0.source, func: op0.func, auth }));
    tx = cloned.build();
  }

  if (freighterAddr) {
    const signedXdr = await signWithFreighter(tx.toXDR(), TESTNET_PASSPHRASE, freighterAddr);
    tx = TransactionBuilder.fromXDR(signedXdr, TESTNET_PASSPHRASE) as Transaction;
  }
  const sub = await relayCall<{ hash?: string; returnValue?: unknown }>(
    { mode: "submit", txXdrBase64: tx.toXDR(), signedByFreighter: Boolean(freighterAddr) },
    "Relay submission failed",
  );
  if (!sub.hash) {
    throw new Error("Relay submission failed");
  }
  return { hash: sub.hash, returnValue: sub.returnValue ?? null, status: "SUCCESS" };
}
