import { NextResponse } from "next/server";
import { apiListApps, authV2, handle } from "@/server/platform/api-v2";

export async function GET(req: Request) {
  const ctx = await authV2(req, "apps:read"); if (ctx instanceof NextResponse) return ctx;
  return handle(() => apiListApps(ctx));
}
