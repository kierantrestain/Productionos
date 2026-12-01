/**
 * Machine credentials for the REST API (`pat_…`) and the MCP server (`mcp_…`).
 *
 * A token is never an independent principal: it acts as its creator's LIVE identity in the organisation
 * where it was created, re-resolved on every request. Removing, suspending or demoting the creator
 * immediately narrows or disables their tokens. On top of that, each token has:
 *   - scopes (what kinds of operation it may call),
 *   - a role ceiling (max_role) applied to the workspace role and to every base role,
 *   - an optional base allow-list,
 *   - an optional expiry, and revocation.
 * Only the SHA-256 of the token is stored.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { apiTokens } from "@/db/schema";
import { minRole, roleRank, type WorkspaceRole } from "@/lib/permissions";
import { audit } from "../audit";
import { forbidden, invalid, notFound } from "../errors";
import type { Ctx } from "./context";
import { requireVerified } from "./account";
import { newToken, sha256 } from "./password";
import { contextForUser } from "./sessions";

export type TokenKind = "api" | "mcp" | "mcp_oauth" | "mcp_refresh";
export const TOKEN_PREFIX: Record<TokenKind, string> = { api: "pat_", mcp: "mcp_", mcp_oauth: "mcpo_", mcp_refresh: "mcpr_" };
export const TOKEN_SCOPES: Record<TokenKind, readonly string[]> = {
  api: ["bases:read", "schema:read", "records:read", "records:write", "schema:write", "apps:read", "automations:run", "approvals:read", "tasks:read", "tasks:write"],
  mcp: ["workspace:read", "records:read", "records:write", "schema:propose", "apps:propose", "workflows:run", "tasks:read", "tasks:write"],
  mcp_oauth: [], mcp_refresh: [],
};
TOKEN_SCOPES.mcp_oauth = TOKEN_SCOPES.mcp; TOKEN_SCOPES.mcp_refresh = TOKEN_SCOPES.mcp;
const ASSIGNABLE: WorkspaceRole[] = ["reader", "commenter", "editor", "creator", "owner"];

export async function createToken(ctx: Ctx, input: { kind: TokenKind; name: string; scopes: string[]; maxRole?: string; baseIds?: string[] | null; expiresInDays?: number | null }) {
  if (ctx.via && ctx.via !== "session") throw forbidden("Tokens can only be created from a signed-in session.");
  // REST tokens are an integration tool for builders; MCP tokens let any member connect their own AI client
  // (always acting as themselves, capped by their own role).
  if (input.kind === "api" && roleRank(ctx.platformRole) < roleRank("creator")) throw forbidden("Only owners and creators can create tokens.");
  if (roleRank(ctx.platformRole) < roleRank("reader")) throw forbidden("Portal accounts can't create tokens.");
  requireVerified(ctx, "create tokens");
  const name = input.name.trim();
  if (!name || name.length > 80) throw invalid("Name the token (up to 80 characters).");
  const scopes = [...new Set(input.scopes)];
  if (!scopes.length || scopes.some((s) => !TOKEN_SCOPES[input.kind].includes(s))) throw invalid(`Scopes must be from: ${TOKEN_SCOPES[input.kind].join(", ")}`);
  const maxRole = (input.maxRole ?? (scopes.some((s) => s.endsWith(":write") || s === "workflows:run" || s === "automations:run") ? "editor" : "reader")) as WorkspaceRole;
  if (!ASSIGNABLE.includes(maxRole)) throw invalid("Choose a role ceiling: reader, commenter, editor, creator or owner.");
  if (roleRank(maxRole) > roleRank(ctx.platformRole)) throw forbidden("A token can't have more access than you do.");
  const baseIds = input.baseIds?.length ? [...new Set(input.baseIds)] : null;
  if (baseIds) {
    const { baseRoles } = await import("../platform/access");
    const visible = await baseRoles(ctx, baseIds);
    if (visible.size !== baseIds.length) throw invalid("You can only restrict a token to bases you can access.");
  }
  const days = input.expiresInDays ?? 90;
  if (days !== null && (days < 1 || days > 366)) throw invalid("Tokens expire after 1–366 days.");
  const token = `${TOKEN_PREFIX[input.kind]}${newToken()}`;
  const [t] = await db.insert(apiTokens).values({ orgId: ctx.orgId, name, kind: input.kind, tokenHash: sha256(token), scopes, maxRole, baseIds, createdBy: ctx.userId, expiresAt: days ? new Date(Date.now() + days * 864e5) : null }).returning();
  await audit(db, ctx, "create_token", "api_tokens", t.id, { after: { name, kind: input.kind, scopes, maxRole, baseIds, expiresAt: t.expiresAt?.toISOString() ?? null } });
  return { id: t.id, token, expiresAt: t.expiresAt?.toISOString() ?? null };
}

export async function listTokens(ctx: Ctx, kind?: TokenKind) {
  const rows = await db.select().from(apiTokens).where(and(eq(apiTokens.orgId, ctx.orgId), isNull(apiTokens.revokedAt), kind ? eq(apiTokens.kind, kind) : undefined)).orderBy(desc(apiTokens.createdAt));
  return rows.filter((t) => t.createdBy === ctx.userId || ctx.platformRole === "owner").map((t) => ({
    id: t.id, name: t.name, kind: t.kind, scopes: t.scopes, maxRole: t.maxRole, baseIds: t.baseIds, createdAt: t.createdAt.toISOString(),
    expiresAt: t.expiresAt?.toISOString() ?? null, lastUsedAt: t.lastUsedAt?.toISOString() ?? null, mine: t.createdBy === ctx.userId, expired: !!t.expiresAt && t.expiresAt < new Date(),
  }));
}

export async function revokeToken(ctx: Ctx, id: string) {
  const [t] = await db.select().from(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.orgId, ctx.orgId))).limit(1);
  if (!t || (t.createdBy !== ctx.userId && ctx.platformRole !== "owner")) throw notFound();
  await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, id));
  await audit(db, ctx, "revoke_token", "api_tokens", id, { meta: { name: t.name, kind: t.kind } });
}

export type TokenAuth = { ok: true; ctx: Ctx; scopes: string[]; tokenId: string } | { ok: false; status: 401 | 403; type: string; message: string };

/** Resolve a bearer token to a capped, scoped context — or a precise refusal. */
export async function authenticateToken(raw: string, kind: TokenKind, scope?: string): Promise<TokenAuth> {
  if (!raw.startsWith(TOKEN_PREFIX[kind])) return { ok: false, status: 401, type: "AUTHENTICATION_REQUIRED", message: `Send a ${kind === "api" ? "personal access" : "MCP"} token as \`Authorization: Bearer ${TOKEN_PREFIX[kind]}…\`.` };
  const [t] = await db.select().from(apiTokens).where(and(eq(apiTokens.tokenHash, sha256(raw)), isNull(apiTokens.revokedAt))).limit(1);
  if (!t || !t.createdBy || t.kind !== kind) return { ok: false, status: 401, type: "INVALID_TOKEN", message: "The token is invalid or has been revoked." };
  if (t.expiresAt && t.expiresAt < new Date()) return { ok: false, status: 401, type: "TOKEN_EXPIRED", message: "The token has expired. Create a new one." };
  if (scope && !t.scopes.includes(scope)) return { ok: false, status: 403, type: "INSUFFICIENT_SCOPE", message: `This token lacks the ${scope} scope.` };
  const live = await contextForUser(t.createdBy, t.orgId);
  if (!live) return { ok: false, status: 401, type: "INVALID_TOKEN", message: "The token's owner no longer has access to this workspace." };
  if (live.platformRole === "portal") return { ok: false, status: 403, type: "FORBIDDEN", message: "Portal accounts can't use tokens." };
  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, t.id));
  const ctx: Ctx = { ...live, name: `${kind === "api" ? "API" : "MCP"}: ${t.name}`, platformRole: minRole(live.platformRole, t.maxRole), roleCap: t.maxRole, baseScope: t.baseIds ?? null, via: kind === "api" ? "api_token" : "mcp_token" };
  return { ok: true, ctx, scopes: t.scopes, tokenId: t.id };
}
