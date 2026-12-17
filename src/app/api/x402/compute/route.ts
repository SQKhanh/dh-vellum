import { NextResponse } from "next/server";
import { enforceRateLimit, guardErrorResponse, readBoundedJsonBody } from "@/services/rateLimiter";
import { processX402ComputeRequest, type X402ComputeRequest } from "@/services/x402Verifier";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const { body, clientIp } = await readBoundedJsonBody<unknown>(req, 16_384);
    enforceRateLimit("x402-compute", clientIp, 30, 60_000);
    const result = await processX402ComputeRequest(body as X402ComputeRequest, req.headers.get("x-payment-402"));
    return NextResponse.json(result.payload, { status: result.status, headers: { "Cache-Control": "no-store", "X-PAYMENT-402": result.headerValue } });
  } catch (err) {
    return guardErrorResponse(err, "x402 gateway verification failed", 500, { rawGuardMsg: true, noStore: true, includeStatusInBody: true });
  }
}
