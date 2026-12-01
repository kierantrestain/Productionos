import { randomUUID } from "node:crypto";
import type { WorkspaceRole } from "@/lib/permissions";
import { contextForUser } from "@/server/auth/sessions";
import { createOrganisation, createUserWithMembership } from "@/server/auth/account";
import type { Ctx } from "@/server/auth/context";

/** TEST FIXTURES ONLY — synthetic data, never presented as imported source records. */
export async function makeOrg(label = "Test Org") {
  return createOrganisation({ name: `${label} ${randomUUID().slice(0, 6)}`, slug: `t-${randomUUID()}`, isDemo: true });
}

export async function makeUser(orgId: string, role: WorkspaceRole, opts: { password?: string; email?: string } = {}): Promise<Ctx> {
  const u = await createUserWithMembership({ orgId, platformRole: role, email: opts.email ?? `${role}-${randomUUID()}@example.test`, name: `Test ${role}`, password: opts.password ?? null });
  const ctx = await contextForUser(u.id, orgId);
  if (!ctx) throw new Error("ctx");
  return ctx;
}

/** Refresh a context after membership changes. */
export async function refresh(ctx: Ctx) { return (await contextForUser(ctx.userId, ctx.orgId))!; }
