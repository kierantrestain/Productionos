import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { memberships, organisations, sessions, users } from "@/db/schema";
import { isWorkspaceRole } from "@/lib/permissions";
import type { Ctx } from "./context";
import { DUMMY_HASH, newToken, sha256, verifyPassword } from "./password";

export const SESSION_COOKIE = "pos_session";
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;

export const normaliseEmail = (email: string) => email.trim().toLowerCase();

export async function authenticate(email: string, password: string) {
  const [u] = await db.select().from(users).where(eq(users.email, normaliseEmail(email))).limit(1);
  // Always run a hash comparison to reduce user-enumeration timing differences.
  const ok = await verifyPassword(password, u?.passwordHash ?? DUMMY_HASH);
  if (!u || !ok || u.disabledAt) return null;
  return u;
}

/** Active memberships (not suspended) for a user, oldest first. */
export async function activeMemberships(userId: string) {
  return db.select({ orgId: memberships.orgId, platformRole: memberships.platformRole, orgName: organisations.name, isDemo: organisations.isDemo })
    .from(memberships).innerJoin(organisations, eq(organisations.id, memberships.orgId))
    .where(and(eq(memberships.userId, userId), isNull(memberships.disabledAt))).orderBy(memberships.createdAt);
}

/**
 * Create a session in an organisation the user actively belongs to. Prefers a real (non-demo)
 * organisation when none is specified. Returns null when the user has no active membership — the
 * caller then routes to onboarding (create an organisation) rather than failing.
 */
export async function createSession(userId: string, orgId?: string, userAgent?: string): Promise<string> {
  const ms = await activeMemberships(userId);
  const m = orgId ? ms.find((x) => x.orgId === orgId) : (ms.find((x) => !x.isDemo) ?? ms[0]);
  if (!m) throw new Error("User has no active organisation membership");
  const token = newToken();
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, orgId: m.orgId, expiresAt: new Date(Date.now() + SESSION_TTL_MS), userAgent: userAgent?.slice(0, 300) });
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
  return token;
}

export async function destroySession(token: string) {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

export async function contextForUser(userId: string, orgId: string): Promise<Ctx | null> {
  const [row] = await db
    .select({ user: users, m: memberships, org: organisations })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(organisations, eq(organisations.id, memberships.orgId))
    .where(and(eq(memberships.userId, userId), eq(memberships.orgId, orgId), isNull(users.disabledAt), isNull(memberships.disabledAt)))
    .limit(1);
  if (!row) return null;
  const role = isWorkspaceRole(row.m.platformRole) ? row.m.platformRole : "reader";
  return {
    userId, orgId, name: row.user.name, email: row.user.email, orgName: row.org.name, orgIsDemo: row.org.isDemo,
    settings: row.org.settings ?? {}, platformRole: role, isPlatformAdmin: row.user.isPlatformAdmin, emailVerified: !!row.user.emailVerifiedAt, via: "session",
  };
}

export async function contextFromToken(token: string | undefined | null): Promise<Ctx | null> {
  if (!token) return null;
  const [s] = await db.select().from(sessions).where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date()))).limit(1);
  if (!s) return null;
  return contextForUser(s.userId, s.orgId);
}

/** Signed-in user without (or before choosing) an organisation — used by onboarding. */
export async function userFromToken(token: string | undefined | null) {
  if (!token) return null;
  const [s] = await db.select().from(sessions).where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date()))).limit(1);
  if (!s) return null;
  const [u] = await db.select().from(users).where(and(eq(users.id, s.userId), isNull(users.disabledAt))).limit(1);
  return u ?? null;
}

export async function revokeUserSessions(userIds: string[], orgId?: string) {
  if (!userIds.length) return;
  await db.delete(sessions).where(orgId ? and(inArray(sessions.userId, userIds), eq(sessions.orgId, orgId)) : inArray(sessions.userId, userIds));
}
