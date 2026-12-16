import { NextResponse } from "next/server";
import {
  HttpGuardError,
  enforceRateLimit,
  readBoundedJsonBody,
  scrubPublicError,
} from "@/services/rateLimiter";
import { processX402ComputeRequest, type X402ComputeRequest } from "@/services/x402Verifier";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const { body, clientIp } = await readBoundedJsonBody<X402ComputeRequest>(req, 16_384);
    enforceRateLimit("x402-compute", clientIp, 30, 60_000);
    const headerTx = req.headers.get("x-payment-402");
    const result = await processX402ComputeRequest(body ?? {}, headerTx);

    return NextResponse.json(result.payload, {
      status: result.status,
      headers: {
        "Cache-Control": "no-store",
        "X-PAYMENT-402": result.headerValue,
      },
    });
  } catch (err) {
    if (err instanceof HttpGuardError) {
      return NextResponse.json(
        { ok: false, status: err.status, error: err.message },
        {
          status: err.status,
          headers: {
            "Cache-Control": "no-store",
            ...(err.retryAfterSec ? { "Retry-After": String(err.retryAfterSec) } : {}),
          },
        },
      );
    }
    return NextResponse.json(
      { ok: false, status: 500, error: scrubPublicError(err, "x402 gateway verification failed") },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
