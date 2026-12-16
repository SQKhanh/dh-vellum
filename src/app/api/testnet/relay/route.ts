import { NextResponse } from "next/server";
import { processRelayPayload } from "@/services/serverSponsor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Parameters<typeof processRelayPayload>[0];
    const result = await processRelayPayload(body);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Relay failed" },
      { status: 400 },
    );
  }
}
