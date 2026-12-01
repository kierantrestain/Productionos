import { NextResponse } from "next/server";
import { exchangeToken, OAuthError } from "@/server/mcp/oauth";
import { hit } from "@/server/rate-limit";

/** Token endpoint: authorization_code (PKCE S256) and rotating refresh_token grants. */
export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for")?.split(",")[0] ?? "local").trim();
  if (!(await hit("oauth-token", ip, 120, 60)).ok) return NextResponse.json({ error: "slow_down" }, { status: 429 });
  const form = new URLSearchParams(await req.text());
  try { return NextResponse.json(await exchangeToken(form), { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } }); }
  catch (e) {
    if (e instanceof OAuthError) return NextResponse.json({ error: e.error, error_description: e.message }, { status: e.status });
    console.error(e); return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
