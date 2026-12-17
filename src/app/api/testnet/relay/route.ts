import { NextResponse } from "next/server";
import { enforceRateLimit, guardErrorResponse, readBoundedJsonBody } from "@/services/rateLimiter";
import { processRelayPayload } from "@/services/serverSponsor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const { body, clientIp } = await readBoundedJsonBody<Parameters<typeof processRelayPayload>[0]>(req);
    enforceRateLimit("relay", clientIp, 40, 60_000);
    return NextResponse.json(await processRelayPayload(body));
  } catch (err) {
    return guardErrorResponse(err, "Relay execution failed", 400);
  }
}
