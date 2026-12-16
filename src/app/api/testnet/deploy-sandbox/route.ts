import { NextResponse } from "next/server";
import {
  HttpGuardError,
  enforceRateLimit,
  readBoundedJsonBody,
  scrubPublicError,
} from "@/services/rateLimiter";
import {
  deployIsolatedSandboxServer,
  type DeploySandboxInput,
} from "@/services/sandboxDeployer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const { body, clientIp } = await readBoundedJsonBody<DeploySandboxInput>(req);
    enforceRateLimit("deploy-sandbox", clientIp, 6, 600_000);
    const result = await deployIsolatedSandboxServer(body);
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
