import { NextResponse } from "next/server";
import { apiCreateAgentTask, apiListAgentTasks, authV2, handle } from "@/server/platform/api-v2";

export async function GET(req: Request) {
  const ctx = await authV2(req, "tasks:read"); if (ctx instanceof NextResponse) return ctx;
  return handle(() => apiListAgentTasks(ctx, new URL(req.url).searchParams));
}
export async function POST(req: Request) {
  const ctx = await authV2(req, "tasks:write"); if (ctx instanceof NextResponse) return ctx;
  const body = await req.json().catch(() => null);
  return handle(() => apiCreateAgentTask(ctx, body), 201);
}
