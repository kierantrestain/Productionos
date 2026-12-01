/**
 * Identity, onboarding and organisation lifecycle (hosted + dedicated). Mail runs through the
 * development mailbox (no provider is configured in tests), from which links are read back.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { memberships, organisations, sessions, systemMail, users } from "@/db/schema";
import * as account from "@/server/auth/account";
import { authenticate, contextForUser, createSession, contextFromToken } from "@/server/auth/sessions";
import { seedDemo } from "@/server/services/demo";
import { makeOrg, makeUser } from "../support/factory";

afterAll(async () => { await closeDb(); });
const env = { ...process.env };
beforeEach(() => { process.env.SIGNUP_MODE = "open"; });
afterEach(() => { process.env = { ...env }; });

const email = (p = "u") => `${p}-${randomUUID().slice(0, 8)}@example.test`;
async function lastLink(to: string, kind: string) {
  const [m] = await db.select().from(systemMail).where(and(eq(systemMail.toAddress, to), eq(systemMail.kind, kind))).orderBy(desc(systemMail.createdAt)).limit(1);
  const token = m?.body?.match(/\/(?:verify-email|reset-password|invite)\/([A-Za-z0-9_-]+)/)?.[1];
  if (!token) throw new Error(`no ${kind} mail for ${to}`);
  return token;
}

describe("hosted registration", () => {
  it("creates an account, its own organisation and an owner membership, and sends verification", async () => {
    const e = email("founder");
    const r = await account.registerAccount({ name: "Founder", email: e, password: "a-long-password", orgName: "Founder Co" }, `ip-${randomUUID()}`);
    const ctx = (await contextForUser(r.userId, r.orgId))!;
    expect(ctx.platformRole).toBe("owner");
    expect(ctx.orgName).toBe("Founder Co");
    expect(ctx.emailVerified).toBe(false);
    expect(await account.needsSetup()).toBe(false); // hosted never shows first-run setup
    // Verify with the emailed link (single use).
    const token = await lastLink(e, "verify_email");
    await account.verifyEmail(token);
    expect((await contextForUser(r.userId, r.orgId))!.emailVerified).toBe(true);
    await expect(account.verifyEmail(token)).rejects.toThrow(/invalid|already used/);
  });

  it("refuses duplicate emails, short passwords and registration on invitation-only installs", async () => {
    const e = email();
    await account.registerAccount({ name: "A", email: e, password: "a-long-password", orgName: "A" }, `ip-${randomUUID()}`);
    await expect(account.registerAccount({ name: "B", email: e.toUpperCase(), password: "a-long-password", orgName: "B" }, `ip-${randomUUID()}`)).rejects.toThrow(/already exists/);
    await expect(account.registerAccount({ name: "C", email: email(), password: "short", orgName: "C" }, `ip-${randomUUID()}`)).rejects.toThrow(/at least 10/);
    process.env.SIGNUP_MODE = "closed";
    await expect(account.registerAccount({ name: "D", email: email(), password: "a-long-password", orgName: "D" }, `ip-${randomUUID()}`)).rejects.toThrow(/invitation only/);
  });

  it("rate-limits sign-ups from one network", async () => {
    const ip = `ip-${randomUUID()}`;
    for (let i = 0; i < 10; i++) await account.registerAccount({ name: "R", email: email("rl"), password: "a-long-password", orgName: `R${i}` }, ip);
    await expect(account.registerAccount({ name: "R", email: email("rl"), password: "a-long-password", orgName: "R11" }, ip)).rejects.toThrow(/Too many/);
  });
});

describe("dedicated first-run setup", () => {
  it("is never offered once accounts exist, and never deletes existing data", async () => {
    process.env.SIGNUP_MODE = "closed";
    const org = await makeOrg("Existing"); await makeUser(org.id, "owner"); // accounts exist and nobody has signed in
    expect(await account.needsSetup()).toBe(false);
    await expect(account.firstRunSetup({ orgName: "X", name: "X", email: email(), password: "a-long-password" })).rejects.toThrow(/already been completed/);
    const [still] = await db.select().from(organisations).where(eq(organisations.id, org.id));
    expect(still).toBeTruthy(); // the old "recovery" path wiped every organisation; it is gone
  });

  it("requires the installer's setup token when one is configured", async () => {
    process.env.SIGNUP_MODE = "closed"; process.env.SETUP_TOKEN = "installer-secret-token";
    await expect(account.firstRunSetup({ orgName: "X", name: "X", email: email(), password: "a-long-password", setupToken: "wrong" })).rejects.toThrow(/incorrect/);
  });
});

describe("invitations", () => {
  it("new people create an account; the link is single-use and verifies the address", async () => {
    const org = await makeOrg("Inv"); const owner = await makeUser(org.id, "owner");
    const e = email("new");
    const inv = await account.createInvite(owner, e, "editor");
    const token = inv.link.split("/").pop()!;
    expect((await account.inviteInfo(token))!.existingAccount).toBe(false);
    const r = await account.acceptInviteNewAccount(token, "New Person", "a-long-password");
    const ctx = (await contextForUser(r.userId, org.id))!;
    expect(ctx.platformRole).toBe("editor");
    expect(ctx.emailVerified).toBe(true);
    await expect(account.acceptInviteNewAccount(token, "Again", "a-long-password")).rejects.toThrow(/invalid|already used/);
  });

  it("an invitation link can never take over an existing account", async () => {
    const victimOrg = await makeOrg("Victim"); const victim = await makeUser(victimOrg.id, "owner", { password: "victims-password" });
    const attackerOrg = await makeOrg("Attacker"); const attacker = await makeUser(attackerOrg.id, "owner");
    const inv = await account.createInvite(attacker, victim.email, "owner");
    const token = inv.link.split("/").pop()!;
    await expect(account.acceptInviteNewAccount(token, "Pwned", "attacker-password")).rejects.toThrow(/already exists/);
    expect(await authenticate(victim.email, "victims-password")).toBeTruthy(); // password unchanged
    expect(await authenticate(victim.email, "attacker-password")).toBeNull();
    // Accepting as someone else is refused; accepting as the invited (signed-in) account works.
    await expect(account.acceptInviteAsUser(token, { id: attacker.userId, email: attacker.email, name: attacker.name })).rejects.toThrow(/for /);
    await account.acceptInviteAsUser(token, { id: victim.userId, email: victim.email, name: victim.name });
    expect((await contextForUser(victim.userId, attackerOrg.id))!.platformRole).toBe("owner");
  });

  it("concurrent acceptance succeeds exactly once, and existing roles are never overwritten", async () => {
    const org = await makeOrg("Race"); const owner = await makeUser(org.id, "owner");
    const other = await makeUser((await makeOrg("Elsewhere")).id, "reader");
    const inv = await account.createInvite(owner, other.email, "creator");
    const token = inv.link.split("/").pop()!;
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => account.acceptInviteAsUser(token, { id: other.userId, email: other.email, name: other.name })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    // A second invitation for an existing member is refused rather than silently changing their role.
    await expect(account.createInvite(owner, other.email, "owner")).rejects.toThrow(/already a member/);
  });

  it("revoked and superseded invitations stop working; only owners invite", async () => {
    const org = await makeOrg("Rev"); const owner = await makeUser(org.id, "owner"); const creator = await makeUser(org.id, "creator");
    await expect(account.createInvite(creator, email(), "reader")).rejects.toThrow(/Only owners/);
    const e = email();
    const first = await account.createInvite(owner, e, "reader");
    const second = await account.createInvite(owner, e, "editor"); // supersedes the first
    expect(await account.inviteInfo(first.link.split("/").pop()!)).toBeNull();
    await account.revokeInvite(owner, second.id);
    expect(await account.inviteInfo(second.link.split("/").pop()!)).toBeNull();
  });
});

describe("password recovery", () => {
  it("reset links are single-use, expire sessions, and unknown emails reveal nothing", async () => {
    const org = await makeOrg("Reset"); const u = await makeUser(org.id, "editor", { password: "original-password" });
    const sessionToken = await createSession(u.userId, org.id);
    expect(await contextFromToken(sessionToken)).toBeTruthy();
    expect(await account.requestPasswordReset(email("nobody"), `ip-${randomUUID()}`)).toEqual({ accepted: true });
    await account.requestPasswordReset(u.email, `ip-${randomUUID()}`);
    const token = await lastLink(u.email, "reset_password");
    await account.resetPassword(token, "brand-new-password");
    expect(await authenticate(u.email, "brand-new-password")).toBeTruthy();
    expect(await authenticate(u.email, "original-password")).toBeNull();
    expect(await contextFromToken(sessionToken)).toBeNull(); // every session revoked
    await expect(account.resetPassword(token, "another-password-1")).rejects.toThrow(/invalid|already used/);
  });
});

describe("organisation-local membership management", () => {
  it("suspending is local to one organisation and never locks the account globally", async () => {
    const a = await makeOrg("A"); const b = await makeOrg("B");
    const ownerA = await makeUser(a.id, "owner");
    const shared = await makeUser(a.id, "editor", { password: "shared-password" });
    await db.insert(memberships).values({ orgId: b.id, userId: shared.userId, platformRole: "editor" });
    await account.setMemberSuspended(ownerA, shared.userId, true);
    expect(await contextForUser(shared.userId, a.id)).toBeNull();
    expect(await contextForUser(shared.userId, b.id)).toBeTruthy(); // other organisation unaffected
    const [u] = await db.select().from(users).where(eq(users.id, shared.userId));
    expect(u.disabledAt).toBeNull();
    expect(await authenticate(shared.email, "shared-password")).toBeTruthy();
    // A tenant owner can't use the platform-admin lock.
    await expect(account.setAccountLocked(ownerA, shared.userId, true)).rejects.toThrow(/Platform administrators/);
  });

  it("keeps at least one owner, transfers ownership and removes members cleanly", async () => {
    const org = await makeOrg("Own"); const owner = await makeUser(org.id, "owner"); const ed = await makeUser(org.id, "editor");
    await expect(account.removeMember(owner, owner.userId)).rejects.toThrow(/Transfer ownership/);
    await expect(account.setMemberSuspended(ed, owner.userId, true)).rejects.toThrow(/Only owners/);
    await account.transferOwnership(owner, ed.userId);
    expect((await contextForUser(ed.userId, org.id))!.platformRole).toBe("owner");
    expect((await contextForUser(owner.userId, org.id))!.platformRole).toBe("creator");
    const newOwner = (await contextForUser(ed.userId, org.id))!;
    await account.removeMember(newOwner, owner.userId);
    expect(await contextForUser(owner.userId, org.id)).toBeNull();
    expect(await db.select().from(sessions).where(and(eq(sessions.userId, owner.userId), eq(sessions.orgId, org.id)))).toHaveLength(0);
  });

  it("signed-in users can create additional organisations and only see their own", async () => {
    const org = await makeOrg("First"); const u = await makeUser(org.id, "reader");
    const second = await account.createOrganisationForUser(u.userId, "Second Co");
    const mine = await account.myOrganisations(u.userId);
    expect(mine.map((o) => o.id)).toEqual(expect.arrayContaining([org.id, second.id]));
    expect((await contextForUser(u.userId, second.id))!.platformRole).toBe("owner");
  });
});

describe("demo workspace", () => {
  it("in-app demo is private to each owner (never a shared tenant)", async () => {
    const o1 = await makeUser((await makeOrg("D1")).id, "owner");
    const o2 = await makeUser((await makeOrg("D2")).id, "owner");
    const d1 = await seedDemo({ ownerUserId: o1.userId, reset: true });
    const d2 = await seedDemo({ ownerUserId: o2.userId, reset: true });
    expect(d1.orgId).not.toBe(d2.orgId);
    expect(await contextForUser(o2.userId, d1.orgId)).toBeNull();
    const [org] = await db.select().from(organisations).where(eq(organisations.id, d1.orgId));
    expect(org.isDemo).toBe(true);
  });
});
