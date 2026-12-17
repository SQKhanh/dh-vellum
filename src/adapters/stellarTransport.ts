import { rpc } from "@stellar/stellar-sdk";
import { rpcConfigFor } from "./constants";

const serverPool = new Map<string, rpc.Server>();

export function getRpcServer(network: "testnet" | "mainnet" = "testnet"): rpc.Server {
  const { rpcUrl } = rpcConfigFor(network);
  let srv = serverPool.get(rpcUrl);
  if (!srv) {
    srv = new rpc.Server(rpcUrl);
    serverPool.set(rpcUrl, srv);
  }
  return srv;
}

const TRANSIENT_RX = /429|502|503|504|timeout|econnreset|etimedout|fetch failed|rate limit/i;

export async function withRpcRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (i >= maxAttempts - 1 || !TRANSIENT_RX.test(msg)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 200 * (i + 1) + Math.floor(Math.random() * 80)));
    }
  }
  throw lastErr;
}

export async function fetchHorizonJson<T>(
  url: string,
  opts?: { throwOnError?: boolean },
): Promise<T | null> {
  try {
    const res = await withRpcRetry(() => fetch(url, { cache: "no-store" }));
    if (res.ok) {
      return (await res.json()) as T;
    }
    if (opts?.throwOnError) {
      throw new Error(`HTTP ${res.status}`);
    }
    return null;
  } catch (e) {
    if (opts?.throwOnError) {
      throw e;
    }
    return null;
  }
}
