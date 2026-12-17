import { NextResponse } from "next/server";
import { enforceRateLimit, guardErrorResponse, readBoundedJsonBody } from "@/services/rateLimiter";
import {
  assertValidDeployInput,
  deployIsolatedSandboxServer,
  type DeploySandboxInput,
} from "@/services/sandboxDeployer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_RP_IDS = new Set(["dh-vellum.vercel.app", "localhost", "127.0.0.1"]);

function resolveTrustedRpId(req: Request): string {
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const h = new URL(origin).hostname.toLowerCase();
      if (ALLOWED_RP_IDS.has(h)) {
        return h;
      }
    } catch {
      /* ignore malformed Origin */
    }
  }
  const hostHdr = req.headers.get("host")?.split(":")[0]?.trim().toLowerCase();
  if (hostHdr && ALLOWED_RP_IDS.has(hostHdr)) {
    return hostHdr;
  }
  return process.env.NODE_ENV === "production" ? "dh-vellum.vercel.app" : "localhost";
}

export async function POST(req: Request) {
  try {
    const { body, clientIp } = await readBoundedJsonBody<DeploySandboxInput>(req);
    const validated = assertValidDeployInput(body);
    enforceRateLimit("deploy-sandbox", clientIp, 6, 600_000);
    return NextResponse.json(await deployIsolatedSandboxServer(validated, resolveTrustedRpId(req)));
  } catch (err) {
    return guardErrorResponse(err, "Sandbox deployment failed", 500);
  }
}
