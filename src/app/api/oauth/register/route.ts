import { NextResponse } from "next/server";
import { registerClient } from "@/server/mcp/oauth";
import { hit } from "@/server/rate-limit";
import { AppError } from "@/server/errors";

/** RFC 7591 dynamic client registration for MCP clients (public clients; PKCE required). */
export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for")?.split(",")[0] ?? "local").trim();
  if (!(await hit("oauth-register", ip, 30, 3600)).ok) return NextResponse.json({ error: "slow_down", error_description: "Too many registrations." }, { status: 429 });
  try { return NextResponse.json(await registerClient(await req.json().catch(() => null)), { status: 201 }); }
  catch (e) { return NextResponse.json({ error: "invalid_client_metadata", error_description: e instanceof AppError ? e.message : "Invalid registration." }, { status: 400 }); }
}
