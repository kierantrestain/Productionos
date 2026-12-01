import { NextResponse } from "next/server";
import { apiRunAutomation, authV2, handle } from "@/server/platform/api-v2";

export async function POST(req: Request, { params }: { params: Promise<{ automationId: string }> }) {
  const ctx = await authV2(req, "automations:run"); if (ctx instanceof NextResponse) return ctx;
  const { automationId } = await params; const body = await req.json().catch(() => null);
  return handle(() => apiRunAutomation(ctx, automationId, body));
}
