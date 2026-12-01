import { NextResponse } from "next/server";
import { authenticateToken } from "@/server/auth/tokens";
import { handleMcp } from "@/server/mcp/server";
import { hit } from "@/server/rate-limit";
import { appUrl } from "@/server/mail";

export const maxDuration = 60;

/**
 * MCP endpoint (Streamable HTTP, JSON responses). Authenticate with `Authorization: Bearer mcp_…`
 * (Settings → AI → External AI clients) or an OAuth access token issued to an MCP client.
 */
const unauthorized = (message: string, status = 401) => NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message } }, {
  status, headers: { "WWW-Authenticate": `Bearer resource_metadata="${appUrl()}/.well-known/oauth-protected-resource"` },
});

async function authenticate(req: Request) {
  const h = req.headers.get("authorization") ?? "";
  const raw = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (raw.startsWith("mcpo_")) { const { authenticateOAuthAccess } = await import("@/server/mcp/oauth"); return authenticateOAuthAccess(raw); }
  return authenticateToken(raw, "mcp");
}

export async function POST(req: Request) {
  const auth = await authenticate(req);
  if (!auth.ok) return unauthorized(auth.message, auth.status);
  const rl = await hit("mcp", auth.tokenId, 600, 60);
  if (!rl.ok) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32002, message: "Rate limit: at most 600 MCP requests per minute per token." } }, { status: 429 });
  const text = await req.text();
  if (text.length > 1_000_000) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, { status: 413 });
  let body: unknown; try { body = JSON.parse(text); } catch { return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 }); }
  const batch = Array.isArray(body) ? body : [body];
  if (batch.length > 20) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch too large" } }, { status: 400 });
  const out = [];
  for (const m of batch) { const r = await handleMcp(auth.ctx, auth.scopes, m); if (r) out.push(r); }
  if (!out.length) return new NextResponse(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? out : out[0], { headers: { "Cache-Control": "no-store" } });
}

/** This server doesn't open server-initiated SSE streams. */
export async function GET() { return new NextResponse(null, { status: 405, headers: { Allow: "POST" } }); }
export async function DELETE() { return new NextResponse(null, { status: 405, headers: { Allow: "POST" } }); }
