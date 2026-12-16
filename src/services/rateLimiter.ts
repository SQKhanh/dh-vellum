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

export function extractClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "local";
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
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new HttpGuardError(413, "Request payload exceeds 64 KB limit");
  }
  try {
    return {
      body: JSON.parse(text) as T,
      clientIp: extractClientIp(req),
    };
  } catch {
    throw new HttpGuardError(400, "Malformed JSON payload");
  }
}

export function enforceRateLimit(
  bucket: string,
  ip: string,
  maxRequests: number,
  windowMs: number,
): void {
  const now = Date.now();
  const key = `${bucket}:${ip}`;
  const recent = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfter = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    throw new HttpGuardError(
      429,
      `Rate limit exceeded. Retry in ${retryAfter}s.`,
      retryAfter,
    );
  }
  recent.push(now);
  rateBuckets.set(key, recent);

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
