export class HttpGuardError extends Error {
  status: number;
  retryAfterSec?: number;
  constructor(status: number, message: string, retryAfterSec?: number) { super(message); this.status = status; this.retryAfterSec = retryAfterSec; }
}

const rateBuckets = new Map<string, number[]>();

export function extractTrustedClientIp(req: Request): string {
  const v = req.headers.get("x-vercel-forwarded-for");
  if (v) return v.split(",")[0].trim() || "vercel-unknown";
  const r = req.headers.get("x-real-ip")?.trim();
  if (r) return r;
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "local";
}

export async function readBoundedJsonBody<T>(req: Request, maxBytes = 65_536): Promise<{ body: T; clientIp: string }> {
  const [origin, host] = [req.headers.get("origin"), req.headers.get("host")];
  if (origin && host) {
    try { if (new URL(origin).host !== host) throw new HttpGuardError(403, "Cross-origin requests are not permitted"); }
    catch (e) { throw e instanceof HttpGuardError ? e : new HttpGuardError(403, "Invalid request origin"); }
  }
  if (Number(req.headers.get("content-length") || "0") > maxBytes) throw new HttpGuardError(413, "Request payload exceeds 64 KB limit");
  const reader = req.body?.getReader();
  if (!reader) throw new HttpGuardError(400, "Empty request body");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new HttpGuardError(413, "Request payload exceeds 64 KB limit"); }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
  try { return { body: JSON.parse(new TextDecoder().decode(merged)) as T, clientIp: extractTrustedClientIp(req) }; }
  catch { throw new HttpGuardError(400, "Malformed JSON payload"); }
}

export function enforceRateLimit(bucket: string, ip: string, perIpMax: number, windowMs: number, globalMax = perIpMax * 4): void {
  const now = Date.now();
  const check = (key: string, max: number) => {
    const recent = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= max) {
      const retry = Math.max(1, Math.ceil((windowMs - (now - (recent[0] ?? now))) / 1000));
      throw new HttpGuardError(429, `Rate limit exceeded. Retry in ${retry}s.`, retry);
    }
    return recent;
  };
  const [ipR, glR] = [check(`${bucket}:${ip}`, perIpMax), check(`${bucket}:global`, globalMax)];
  ipR.push(now); glR.push(now);
  rateBuckets.set(`${bucket}:${ip}`, ipR);
  rateBuckets.set(`${bucket}:global`, glR);
  if (rateBuckets.size > 1_000) for (const [k, l] of rateBuckets.entries()) if (l.every((ts) => now - ts >= windowMs)) rateBuckets.delete(k);
}

export function scrubPublicError(err: unknown, fallback = "Operation failed"): string {
  const raw = err instanceof Error ? err.message : fallback;
  const m = raw.match(/Error\(Contract,\s*#(\d+)\)/);
  if (m) return `Contract rejected execution (#${m[1]})`;
  return raw.replace(/[GS][A-Z2-7]{55}/g, "[STELLAR_KEY]").replace(/AAAA[A-Za-z0-9+/=]{20,}/g, "[XDR_OMITTED]").split("\n")[0].slice(0, 180).trim() || fallback;
}
