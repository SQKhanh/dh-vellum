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
  const vercelIp = req.headers.get("x-vercel-forwarded-for");
  if (vercelIp) {
    return vercelIp.split(",")[0].trim() || "vercel-unknown";
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    // Use rightmost proxy-appended IP rather than spoofable leftmost client header.
    const parts = fwd.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "local";
}

export async function readBoundedJsonBody<T>(
  req: Request,
  maxBytes = 65_536,
): Promise<{ body: T; clientIp: string }> {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        throw new HttpGuardError(403, "Cross-origin requests are not permitted");
      }
    } catch (e) {
      if (e instanceof HttpGuardError) throw e;
      throw new HttpGuardError(403, "Invalid request origin");
    }
  }

  const contentLen = Number(req.headers.get("content-length") || "0");
  if (contentLen > maxBytes) {
    throw new HttpGuardError(413, "Request payload exceeds 64 KB limit");
  }

  const reader = req.body?.getReader();
  if (!reader) {
    throw new HttpGuardError(400, "Empty request body");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new HttpGuardError(413, "Request payload exceeds 64 KB limit");
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  const text = new TextDecoder().decode(merged);
  try {
    return {
      body: JSON.parse(text) as T,
      clientIp: extractTrustedClientIp(req),
    };
  } catch {
    throw new HttpGuardError(400, "Malformed JSON payload");
  }
}

function getActiveTimestamps(
  key: string,
  maxRequests: number,
  windowMs: number,
  now: number,
): number[] {
  const recent = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfter = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    throw new HttpGuardError(429, `Rate limit exceeded. Retry in ${retryAfter}s.`, retryAfter);
  }
  return recent;
}

export function enforceRateLimit(
  bucket: string,
  ip: string,
  perIpMax: number,
  windowMs: number,
  globalMax = perIpMax * 4,
): void {
  const now = Date.now();
  const ipKey = `${bucket}:${ip}`;
  const globalKey = `${bucket}:global`;

  // Evaluate per-IP gate BEFORE counting toward global cap so one abusive IP cannot self-DoS clean users.
  const ipRecent = getActiveTimestamps(ipKey, perIpMax, windowMs, now);
  const globalRecent = getActiveTimestamps(globalKey, globalMax, windowMs, now);

  ipRecent.push(now);
  globalRecent.push(now);
  rateBuckets.set(ipKey, ipRecent);
  rateBuckets.set(globalKey, globalRecent);

  if (rateBuckets.size > 1_000) {
    for (const [k, list] of rateBuckets.entries()) {
      if (list.every((ts) => now - ts >= windowMs)) rateBuckets.delete(k);
    }
  }
}

export function scrubPublicError(err: unknown, fallback = "Operation failed"): string {
  const raw = err instanceof Error ? err.message : fallback;
  const contractMatch = raw.match(/Error\(Contract,\s*#(\d+)\)/);
  if (contractMatch) {
    return `Contract rejected execution (#${contractMatch[1]})`;
  }
  const clean = raw
    .replace(/[GS][A-Z2-7]{55}/g, "[STELLAR_KEY]")
    .replace(/AAAA[A-Za-z0-9+/=]{20,}/g, "[XDR_OMITTED]")
    .split("\n")[0]
    .slice(0, 180)
    .trim();
  return clean || fallback;
}
