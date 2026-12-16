import { NextResponse } from "next/server";
import {
  deployIsolatedSandboxServer,
  type DeploySandboxInput,
} from "@/services/sandboxDeployer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as DeploySandboxInput;
    const result = await deployIsolatedSandboxServer(body);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Deploy sandbox failed" },
      { status: 500 },
    );
  }
}
