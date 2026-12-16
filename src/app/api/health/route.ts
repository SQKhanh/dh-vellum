import { NextResponse } from "next/server";
import deployment from "@/config/testnet-deployment.json";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    {
      ok: true,
      service: "vellum-treasury",
      network: deployment.network,
      protocolVersion: 30,
      factoryId: deployment.factoryId,
      showcaseVaultId: deployment.showcaseVaultId,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
