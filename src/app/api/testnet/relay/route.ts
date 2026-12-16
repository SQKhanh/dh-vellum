import { NextResponse } from "next/server";
import {
  HttpGuardError,
  enforceRateLimit,
  readBoundedJsonBody,
  scrubPublicError,
} from "@/services/rateLimiter";
import { processRelayPayload } from "@/services/serverSponsor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const { body, clientIp } = await readBoundedJsonBody<
      Parameters<typeof processRelayPayload>[0]
    >(req);
    enforceRateLimit("relay", clientIp, 40, 60_000);
    const result = await processRelayPayload(body);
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
      { ok: false, error: scrubPublicError(err, "Relay execution failed") },
      { status: 400 },
    );
  }
}
