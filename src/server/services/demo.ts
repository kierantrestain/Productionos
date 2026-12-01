/**
 * DEMO WORKSPACE — a separate, clearly flagged demonstration organisation (organisations.is_demo = true).
 * Every name and number is fictional. Nothing here is, or may be presented as, imported customer data.
 *
 * It installs real systems from the template library (so every screen is backed by live, editable
 * records) and creates one sign-in per workspace role for testing permissions.
 */
import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { memberships, organisations, users } from "@/db/schema";
import type { WorkspaceRole } from "@/lib/permissions";
import type { Ctx } from "@/server/auth/context";
import { contextForUser } from "@/server/auth/sessions";
import { createOrganisation, createUserWithMembership } from "@/server/auth/account";
import { hashPassword } from "@/server/auth/password";
import { revokeUserSessions } from "@/server/auth/sessions";
import { audit } from "@/server/audit";
import { forbidden } from "@/server/errors";

export const DEMO_SLUG = "bang-on-demo";
export const DEMO_DOMAIN = "demo.bangonos.test";
/** Demo accounts: owner@, creator@, editor@, commenter@, reader@ and the portal client. */
export const DEMO_ROLES: WorkspaceRole[] = ["owner", "creator", "editor", "commenter", "reader"];
export const DEMO_PORTAL_EMAIL = `client-portal@${DEMO_DOMAIN}`;

/**
 * Two modes:
 *  - CLI / test seed (no ownerUserId): the shared demo organisation with one sign-in per role.
 *  - In-app "load demo" (ownerUserId): a PRIVATE demo organisation for that user only — never a shared
 *    tenant, so owners of unrelated organisations can't see each other.
 */
export async function seedDemo(opts: { password?: string; reset?: boolean; ownerUserId?: string } = {}) {
  const slug = opts.ownerUserId ? `${DEMO_SLUG}-${opts.ownerUserId.slice(0, 8)}` : DEMO_SLUG;
  const [existing] = await db.select().from(organisations).where(eq(organisations.slug, slug));
  if (existing) {
    if (!existing.isDemo) throw forbidden("An organisation with the demo slug exists but is not flagged as demo. Refusing to touch it.");
    const complete = (existing.settings as { seedComplete?: boolean } | null)?.seedComplete === true;
    if (complete && !opts.reset) {
      if (opts.ownerUserId) await db.insert(memberships).values({ orgId: existing.id, userId: opts.ownerUserId, platformRole: "owner" }).onConflictDoNothing();
      return { orgId: existing.id, created: false, password: null as string | null };
    }
    // Incomplete (interrupted) or explicit reset: remove the demo org (only) and rebuild.
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local app.allow_history_purge = 'on'`);
      await tx.delete(organisations).where(and(eq(organisations.id, existing.id), eq(organisations.isDemo, true)));
    });
  }
  const password = opts.password || randomBytes(12).toString("base64url");
  const org = await createOrganisation({ name: "Bang On OS — Demo Workspace", slug, isDemo: true });
  let owner: Ctx;
  if (opts.ownerUserId) {
    await db.insert(memberships).values({ orgId: org.id, userId: opts.ownerUserId, platformRole: "owner" }).onConflictDoNothing();
    owner = (await contextForUser(opts.ownerUserId, org.id))!;
  } else {
    const ctxs: Partial<Record<WorkspaceRole, Ctx>> = {};
    for (const role of DEMO_ROLES) {
      const u = await createUserWithMembership({ orgId: org.id, platformRole: role, email: `${role}@${DEMO_DOMAIN}`, name: `Demo ${role[0].toUpperCase()}${role.slice(1)}`, password });
      ctxs[role] = (await contextForUser(u.id, org.id))!;
    }
    await createUserWithMembership({ orgId: org.id, platformRole: "portal", email: DEMO_PORTAL_EMAIL, name: "Demo Portal Client", password });
    owner = ctxs.owner!;
  }

  // Real systems from the template library (fictional sample data, labelled as such in each template).
  const { createBaseFromSpec } = await import("@/server/platform/spec");
  const { templateSpec } = await import("@/server/platform/templates");
  for (const key of ["projects", "crm", "inventory"]) await createBaseFromSpec(owner, templateSpec(key));

  await db.update(organisations).set({ settings: sql`${organisations.settings} || '{"seedComplete": true}'::jsonb` }).where(eq(organisations.id, org.id));
  return { orgId: org.id, created: true, password: opts.ownerUserId ? null : password };
}

/**
 * Generate a fresh shared password for the demo workspace's role accounts and return it once.
 * Only allowed in an is_demo organisation, and only for accounts whose memberships are ALL in
 * demo organisations — real users can never be reset through this path.
 */
export async function resetDemoRoleLogins(ctx: Ctx) {
  if (ctx.platformRole !== "owner") throw forbidden("Only owners can reset demo logins.");
  const [org] = await db.select().from(organisations).where(eq(organisations.id, ctx.orgId)).limit(1);
  if (!org?.isDemo) throw forbidden("Role test logins are only available in the demo workspace.");
  const members = await db.select({ userId: users.id, email: users.email, name: users.name, role: memberships.platformRole }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.orgId, ctx.orgId));
  const candidates = members.filter((m) => m.userId !== ctx.userId && m.email.endsWith(`@${DEMO_DOMAIN}`));
  const safe: typeof candidates = [];
  for (const m of candidates) {
    const all = await db.select({ isDemo: organisations.isDemo }).from(memberships).innerJoin(organisations, eq(organisations.id, memberships.orgId)).where(eq(memberships.userId, m.userId));
    if (all.every((o) => o.isDemo)) safe.push(m);
  }
  const password = `demo-${randomBytes(10).toString("base64url")}`;
  const hash = await hashPassword(password);
  if (safe.length) await db.update(users).set({ passwordHash: hash, disabledAt: null }).where(inArray(users.id, safe.map((m) => m.userId)));
  await revokeUserSessions(safe.map((m) => m.userId));
  await audit(db, ctx, "reset_demo_role_logins", "organisations", ctx.orgId, { meta: { accounts: safe.length } });
  return { password, accounts: safe.map((m) => ({ email: m.email, name: m.name, role: m.role })) };
}
