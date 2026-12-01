import { NextResponse } from "next/server";
import { revoke } from "@/server/mcp/oauth";

/** RFC 7009 token revocation. Always 200, whether or not the token existed. */
export async function POST(req: Request) {
  const form = new URLSearchParams(await req.text());
  const token = form.get("token");
  if (token) await revoke(token);
  return new NextResponse(null, { status: 200 });
}
