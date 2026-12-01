import { NextResponse } from "next/server";
import { apiCreateField, authV2, handle } from "@/server/platform/api-v2";

export async function POST(req: Request, { params }: { params: Promise<{ tableId: string }> }) {
  const ctx = await authV2(req, "schema:write"); if (ctx instanceof NextResponse) return ctx;
  const { tableId } = await params; const body = await req.json().catch(() => null);
  return handle(() => apiCreateField(ctx, tableId, body), 201);
}
