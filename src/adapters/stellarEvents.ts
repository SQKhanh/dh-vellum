import { rpc } from "@stellar/stellar-sdk";
import { getRpcServer, withRpcRetry } from "./stellarTransport";

interface EventsWatermarkEntry {
  scannedUpToLedger: number;
  floorLedger: number;
  byId: Map<string, rpc.Api.EventResponse>;
}

const serverEventWatermarks = new WeakMap<object, Map<string, EventsWatermarkEntry>>();
let serverWatermarkEpoch = 0;

export function clearEventsWatermarkCache(): void {
  serverWatermarkEpoch += 1;
}

const sortEvents = (m: Map<string, rpc.Api.EventResponse>) =>
  Array.from(m.values()).sort(
    (a, b) => a.ledger - b.ledger || String(a.id).localeCompare(String(b.id)),
  );

export async function fetchEventsClamped(
  contractIds: string[],
  oldestLedger: number,
  latestLedger: number,
  lookback = 120_000,
  network: "testnet" | "mainnet" = "testnet",
  serverOverride?: rpc.Server,
) {
  const floor = Math.max(oldestLedger + 2, latestLedger - lookback);
  if (floor > latestLedger || contractIds.length === 0) {
    return [];
  }
  const server = serverOverride ?? getRpcServer(network);
  const cacheKey = `${serverWatermarkEpoch}:${network}:${lookback}:${contractIds.join(",")}`;
  let cacheByKey = serverEventWatermarks.get(server);
  if (!cacheByKey) {
    cacheByKey = new Map();
    serverEventWatermarks.set(server, cacheByKey);
  }
  const prev = cacheByKey.get(cacheKey);
  const poll = (startLedger: number, endLedger: number) =>
    withRpcRetry(() =>
      server.getEvents({
        startLedger,
        endLedger,
        filters: [{ type: "contract", contractIds }],
        limit: 100,
      }),
    ).catch(() => null);

  if (prev && prev.floorLedger <= floor) {
    for (const [id, ev] of prev.byId) {
      if (ev.ledger < floor) {
        prev.byId.delete(id);
      }
    }
    if (latestLedger <= prev.scannedUpToLedger) {
      return sortEvents(prev.byId);
    }
    const deltaStart = Math.max(floor, prev.scannedUpToLedger + 1);
    if (latestLedger - deltaStart <= 27_000) {
      let deltaOk = true;
      for (let end = latestLedger; end >= deltaStart; end -= 9000) {
        const p = await poll(Math.max(deltaStart, end - 8999), end);
        if (!p) {
          deltaOk = false;
        }
        for (const ev of p?.events ?? []) {
          prev.byId.set(ev.id, ev);
        }
      }
      if (deltaOk) {
        prev.scannedUpToLedger = latestLedger;
        prev.floorLedger = floor;
      }
      return sortEvents(prev.byId);
    }
  }

  interface LedgerRange {
    start: number;
    end: number;
  }
  const ranges: LedgerRange[] = [];
  const byId = new Map<string, rpc.Api.EventResponse>();
  for (let end = latestLedger; end >= floor && ranges.length < 14; end -= 9000) {
    ranges.push({ start: Math.max(floor, end - 8999), end });
  }
  let fullScanComplete = true;
  for (let i = 0; i < ranges.length; i += 4) {
    const pages = await Promise.all(ranges.slice(i, i + 4).map((r) => poll(r.start, r.end)));
    for (const p of pages) {
      if (!p) {
        fullScanComplete = false;
      }
      for (const ev of p?.events ?? []) {
        byId.set(ev.id, ev);
      }
    }
    if (byId.size >= 60) {
      break;
    }
  }
  if (fullScanComplete) {
    cacheByKey.set(cacheKey, { scannedUpToLedger: latestLedger, floorLedger: floor, byId });
  }
  return sortEvents(byId);
}
