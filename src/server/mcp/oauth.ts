/**
 * OAuth 2.1 authorisation server for MCP clients (RFC 8414 metadata, RFC 9728 protected-resource
 * metadata, RFC 7591 dynamic client registration, authorisation code + PKCE S256, rotating refresh
 * tokens, RFC 7009 revocation). Public clients only (no client secrets). The signed-in person chooses
 * the organisation, role ceiling, bases and scopes on a consent screen; tokens then behave exactly like
 * MCP tokens (live identity, capped role, base scope, expiry) via src/server/auth/tokens.ts.
 */
import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { apiTokens, oauthClients, oauthCodes } from "@/db/schema";
import { minRole, roleRank, type WorkspaceRole } from "@/lib/permissions";
import type { Ctx } from "../auth/context";
import { newToken, sha256 } from "../auth/password";
import { authenticateToken, TOKEN_PREFIX, TOKEN_SCOPES, type TokenAuth } from "../auth/tokens";
import { audit } from "../audit";
import { forbidden, invalid } from "../errors";
import { appUrl } from "../mail";

const ACCESS_TTL_S = 3600, REFRESH_TTL_DAYS = 30, CODE_TTL_MS = 5 * 60_000;
export const MCP_SCOPES = TOKEN_SCOPES.mcp;

export function authorizationServerMetadata() {
  const base = appUrl();
  return {
    issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`, revocation_endpoint: `${base}/api/oauth/revoke`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: MCP_SCOPES,
  };
}
export function protectedResourceMetadata() {
  const base = appUrl();
  return { resource: `${base}/api/mcp`, authorization_servers: [base], scopes_supported: MCP_SCOPES, bearer_methods_supported: ["header"], resource_name: "Bang On OS" };
}

/** Redirect URIs: https anywhere, or http only on loopback (native/desktop clients). No fragments. */
export function validRedirect(u: string) {
  try {
    const x = new URL(u);
    if (x.hash) return false;
    if (x.protocol === "https:") return true;
    return x.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(x.hostname);
  } catch { return false; }
}

export async function registerClient(body: unknown) {
  const b = (body ?? {}) as { client_name?: unknown; redirect_uris?: unknown; token_endpoint_auth_method?: unknown };
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) throw invalid("redirect_uris must be 1–10 https URLs (or http on localhost).");
  if (b.token_endpoint_auth_method && b.token_endpoint_auth_method !== "none") throw invalid("Only public clients (token_endpoint_auth_method=none) are supported.");
  const name = String(b.client_name ?? "MCP client").replace(/[^\p{L}\p{N} .,'()_-]/gu, "").slice(0, 80) || "MCP client";
  const clientId = `bo_${newToken().slice(0, 24)}`;
  await db.insert(oauthClients).values({ clientId, name, redirectUris: uris });
  return { client_id: clientId, client_name: name, redirect_uris: uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] };
}

export async function getClient(clientId: string) {
  const [c] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, clientId)).limit(1);
  return c ?? null;
}

/** Validate an authorisation request before showing consent. */
export async function checkAuthorizeRequest(q: Record<string, string | undefined>) {
  if (q.response_type !== "code") throw invalid("Unsupported response_type.");
  const client = q.client_id ? await getClient(q.client_id) : null;
  if (!client) throw invalid("Unknown client. The AI client must register first.");
  if (!q.redirect_uri || !client.redirectUris.includes(q.redirect_uri)) throw invalid("redirect_uri doesn't match the registered client.");
  if (q.code_challenge_method !== "S256" || !q.code_challenge || q.code_challenge.length < 43) throw invalid("PKCE with S256 is required.");
  const requested = (q.scope ?? "").split(/\s+/).filter(Boolean);
  const scopes = requested.length ? requested.filter((s) => MCP_SCOPES.includes(s)) : ["workspace:read", "records:read"];
  if (!scopes.length) throw invalid("No supported scopes requested.");
  return { client, scopes };
}

/** The person consented: issue a single-use code bound to everything that matters. */
export async function issueCode(ctx: Ctx, input: { clientId: string; redirectUri: string; codeChallenge: string; scopes: string[]; maxRole: string; baseIds?: string[] | null }) {
  if (ctx.via && ctx.via !== "session") throw forbidden("Only a signed-in person can authorise an AI client.");
  if (ctx.platformRole === "portal") throw forbidden("Portal accounts can't connect AI clients.");
  const client = await getClient(input.clientId);
  if (!client || !client.redirectUris.includes(input.redirectUri)) throw invalid("Unknown client or redirect URI.");
  const scopes = input.scopes.filter((s) => MCP_SCOPES.includes(s));
  if (!scopes.length) throw invalid("Choose at least one permission.");
  if (roleRank(input.maxRole) < 1 || roleRank(input.maxRole) > roleRank(ctx.platformRole)) throw forbidden("You can't grant more access than you have.");
  if (input.baseIds?.length) {
    const { baseRoles } = await import("../platform/access");
    if ((await baseRoles(ctx, input.baseIds)).size !== input.baseIds.length) throw invalid("You can only grant bases you can access.");
  }
  const code = newToken();
  await db.insert(oauthCodes).values({ codeHash: sha256(code), clientId: client.clientId, userId: ctx.userId, orgId: ctx.orgId, redirectUri: input.redirectUri, codeChallenge: input.codeChallenge, scopes, maxRole: input.maxRole, baseIds: input.baseIds?.length ? input.baseIds : null, expiresAt: new Date(Date.now() + CODE_TTL_MS) });
  await audit(db, ctx, "authorize_mcp_client", "oauth_clients", null, { meta: { client: client.name, clientId: client.clientId, scopes, maxRole: input.maxRole, baseIds: input.baseIds ?? null } });
  return code;
}

async function mintPair(row: { orgId: string; userId: string; clientId: string; clientName: string; scopes: string[]; maxRole: string; baseIds: string[] | null; familyId?: string }) {
  const familyId = row.familyId ?? crypto.randomUUID();
  const access = `${TOKEN_PREFIX.mcp_oauth}${newToken()}`, refresh = `${TOKEN_PREFIX.mcp_refresh}${newToken()}`;
  const common = { orgId: row.orgId, name: `OAuth: ${row.clientName}`, scopes: row.scopes, maxRole: row.maxRole, baseIds: row.baseIds, createdBy: row.userId, clientId: row.clientId, familyId };
  await db.insert(apiTokens).values([
    { ...common, kind: "mcp_oauth", tokenHash: sha256(access), expiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000) },
    { ...common, kind: "mcp_refresh", tokenHash: sha256(refresh), expiresAt: new Date(Date.now() + REFRESH_TTL_DAYS * 864e5) },
  ]);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: row.scopes.join(" ") };
}

export class OAuthError extends Error { constructor(public error: string, message: string, public status = 400) { super(message); } }

export async function exchangeToken(form: URLSearchParams) {
  const grant = form.get("grant_type");
  const clientId = form.get("client_id") ?? "";
  const client = await getClient(clientId);
  if (!client) throw new OAuthError("invalid_client", "Unknown client.", 401);
  if (grant === "authorization_code") {
    const code = form.get("code") ?? "", verifier = form.get("code_verifier") ?? "", redirect = form.get("redirect_uri") ?? "";
    const [c] = await db.update(oauthCodes).set({ usedAt: new Date() })
      .where(and(eq(oauthCodes.codeHash, sha256(code)), isNull(oauthCodes.usedAt), gt(oauthCodes.expiresAt, new Date()))).returning();
    if (!c || c.clientId !== clientId || c.redirectUri !== redirect) throw new OAuthError("invalid_grant", "The authorisation code is invalid, expired or already used.");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    if (!verifier || challenge !== c.codeChallenge) throw new OAuthError("invalid_grant", "PKCE verification failed.");
    return mintPair({ orgId: c.orgId, userId: c.userId, clientId, clientName: client.name, scopes: c.scopes, maxRole: c.maxRole, baseIds: c.baseIds });
  }
  if (grant === "refresh_token") {
    const raw = form.get("refresh_token") ?? "";
    const [t] = await db.update(apiTokens).set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.tokenHash, sha256(raw)), eq(apiTokens.kind, "mcp_refresh"), isNull(apiTokens.revokedAt), gt(apiTokens.expiresAt, new Date()))).returning();
    if (!t || t.clientId !== clientId) {
      // Reuse of a rotated refresh token: revoke the whole family (token theft signal).
      const [old] = await db.select().from(apiTokens).where(and(eq(apiTokens.tokenHash, sha256(raw)), eq(apiTokens.kind, "mcp_refresh"))).limit(1);
      if (old?.familyId) await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.familyId, old.familyId), isNull(apiTokens.revokedAt)));
      throw new OAuthError("invalid_grant", "The refresh token is invalid, expired or already used.");
    }
    // The person's live role may have dropped since consent: never mint above it.
    const { contextForUser } = await import("../auth/sessions");
    const live = await contextForUser(t.createdBy!, t.orgId);
    if (!live) throw new OAuthError("invalid_grant", "The account no longer has access to this organisation.");
    return mintPair({ orgId: t.orgId, userId: t.createdBy!, clientId, clientName: client.name, scopes: t.scopes, maxRole: minRole(t.maxRole, live.platformRole) as WorkspaceRole, baseIds: t.baseIds, familyId: t.familyId ?? undefined });
  }
  throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

/** RFC 7009: revoking either token of a pair revokes the whole family. Always 200. */
export async function revoke(raw: string) {
  const [t] = await db.select().from(apiTokens).where(eq(apiTokens.tokenHash, sha256(raw))).limit(1);
  if (t?.familyId) await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.familyId, t.familyId), isNull(apiTokens.revokedAt)));
  else if (t) await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, t.id));
}

export function authenticateOAuthAccess(raw: string): Promise<TokenAuth> { return authenticateToken(raw, "mcp_oauth"); }

/** Settings → disconnect an OAuth client (revokes its whole token family). Owners can disconnect anyone's. */
export async function revokeOAuthFamily(ctx: Ctx, tokenId: string) {
  const [t] = await db.select().from(apiTokens).where(and(eq(apiTokens.id, tokenId), eq(apiTokens.orgId, ctx.orgId))).limit(1);
  if (!t || (t.createdBy !== ctx.userId && ctx.platformRole !== "owner")) throw invalid("Connection not found.");
  if (t.familyId) await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.familyId, t.familyId), isNull(apiTokens.revokedAt)));
  await audit(db, ctx, "disconnect_mcp_client", "api_tokens", tokenId, { meta: { name: t.name } });
}
