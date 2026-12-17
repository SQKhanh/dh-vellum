import { NextResponse } from "next/server";

export class HttpGuardError extends Error {
  status: number;
  retryAfterSec?: number;

  constructor(status: number, message: string, retryAfterSec?: number) {
    super(message);
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

const rateBuckets = new Map<string, number[]>();

export function extractTrustedClientIp(req: Request): string {
  const vf = req.headers.get("x-vercel-forwarded-for");
  if (vf) {
    return vf.split(",")[0].trim() || "vercel-unknown";
  }
  const ri = req.headers.get("x-real-ip")?.trim();
  if (ri) {
    return ri;
  }
  const xff = (req.headers.get("x-forwarded-for") || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return xff[xff.length - 1] || "local";
}

export async function readBoundedJsonBody<T>(
  req: Request,
  maxBytes = 65_536,
): Promise<{ body: T; clientIp: string }> {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (origin && host) {
    let same = false;
    try {
      same = new URL(origin).host === host;
    } catch {
      throw new HttpGuardError(403, "Invalid request origin");
    }
    if (!same) {
      throw new HttpGuardError(403, "Cross-origin requests are not permitted");
    }
  }
  if (Number(req.headers.get("content-length") || "0") > maxBytes) {
    throw new HttpGuardError(413, "Request payload exceeds 64 KB limit");
  }
  const reader = req.body?.getReader();
  if (!reader) {
    throw new HttpGuardError(400, "Empty request body");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new HttpGuardError(413, "Request payload exceeds 64 KB limit");
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const chunk of chunks) {
    merged.set(chunk, off);
    off += chunk.byteLength;
  }
  try {
    return {
      body: JSON.parse(new TextDecoder().decode(merged)) as T,
      clientIp: extractTrustedClientIp(req),
    };
  } catch {
    throw new HttpGuardError(400, "Malformed JSON payload");
  }
}

export function enforceRateLimit(
  bucket: string,
  ip: string,
  perIpMax: number,
  windowMs: number,
  globalMax = perIpMax * 4,
): void {
  const now = Date.now();
  const scopes: Array<[string, number]> = [
    [`${bucket}:${ip}`, perIpMax],
    [`${bucket}:global`, globalMax],
  ];
  for (const [key, max] of scopes) {
    const recent = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= max) {
      const retry = Math.max(1, Math.ceil((windowMs - (now - (recent[0] ?? now))) / 1000));
      throw new HttpGuardError(429, `Rate limit exceeded. Retry in ${retry}s.`, retry);
    }
    rateBuckets.set(key, [...recent, now]);
  }
  if (rateBuckets.size > 1_000) {
    for (const [k, l] of rateBuckets.entries()) {
      if (l.every((ts) => now - ts >= windowMs)) {
        rateBuckets.delete(k);
      }
    }
  }
}

export function scrubPublicError(err: unknown, fallback = "Operation failed"): string {
  const raw = err instanceof Error ? err.message : fallback;
  const m = raw.match(/Error\(Contract,\s*#(\d+)\)/);
  if (m) {
    return `Contract rejected execution (#${m[1]})`;
  }
  return (
    raw
      .replace(/[GS][A-Z2-7]{55}/g, "[STELLAR_KEY]")
      .replace(/AAAA[A-Za-z0-9+/=]{20,}/g, "[XDR_OMITTED]")
      .split("\n")[0]
      .slice(0, 180)
      .trim() || fallback
  );
}

export function guardErrorResponse(
  err: unknown,
  fallbackMsg: string,
  fallbackStatus = 500,
  opts?: {
    rawGuardMsg?: boolean;
    noStore?: boolean;
    includeStatusInBody?: boolean;
  },
) {
  const isGuard = err instanceof HttpGuardError;
  const status = isGuard ? err.status : fallbackStatus;
  const rawOrScrub = (s: string) => (opts?.rawGuardMsg ? s : scrubPublicError(err, s));
  const error = isGuard ? rawOrScrub(err.message) : rawOrScrub(fallbackMsg);
  const headers: Record<string, string> = {};
  if (opts?.noStore) {
    headers["Cache-Control"] = "no-store";
  }
  if (isGuard && err.retryAfterSec) {
    headers["Retry-After"] = String(err.retryAfterSec);
  }
  const body = opts?.includeStatusInBody ? { ok: false, status, error } : { ok: false, error };
  return NextResponse.json(body, { status, headers });
}
