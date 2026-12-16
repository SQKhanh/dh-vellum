import { NextResponse } from "next/server";
import {
  HttpGuardError,
  enforceRateLimit,
  readBoundedJsonBody,
  scrubPublicError,
} from "@/services/rateLimiter";
import {
  assertValidDeployInput,
  deployIsolatedSandboxServer,
  type DeploySandboxInput,
} from "@/services/sandboxDeployer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_WEBAUTHN_RP_IDS = new Set([
  "dh-vellum.vercel.app",
  "localhost",
  "127.0.0.1",
]);

function resolveTrustedRpId(req: Request): string {
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const host = new URL(origin).hostname.toLowerCase();
      if (ALLOWED_WEBAUTHN_RP_IDS.has(host)) return host;
    } catch {
      // ignore invalid origin parsing; fall through to host/env default
    }
  }
  const hostHdr = req.headers.get("host")?.split(":")[0]?.trim().toLowerCase();
  if (hostHdr && ALLOWED_WEBAUTHN_RP_IDS.has(hostHdr)) {
    return hostHdr;
  }
  return process.env.NODE_ENV === "production" ? "dh-vellum.vercel.app" : "localhost";
}

export async function POST(req: Request) {
  try {
    const { body, clientIp } = await readBoundedJsonBody<DeploySandboxInput>(req);
    const validated = assertValidDeployInput(body);
    enforceRateLimit("deploy-sandbox", clientIp, 6, 600_000);
    const trustedRpId = resolveTrustedRpId(req);
    const result = await deployIsolatedSandboxServer(validated, trustedRpId);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof HttpGuardError) {
      const headers = err.retryAfterSec
        ? { "Retry-After": String(err.retryAfterSec) }
        : undefined;
      return NextResponse.json(
        { ok: false, error: scrubPublicError(err) },
        { status: err.status, headers },
      );
    }
    return NextResponse.json(
      { ok: false, error: scrubPublicError(err, "Sandbox deployment failed") },
      { status: 500 },
    );
  }
}
