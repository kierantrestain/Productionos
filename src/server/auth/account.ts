/**
 * Identity and organisation lifecycle for hosted and dedicated installations.
 *
 *  - Hosted (SIGNUP_MODE=open): anyone with a valid email registers and creates their own organisation.
 *  - Dedicated (SIGNUP_MODE=closed): the first administrator is created once through /setup, which in
 *    production requires the installer-generated SETUP_TOKEN. Everyone else joins by invitation.
 *
 * Invariants
 *  - Joining an existing account to an organisation always requires that account to be signed in
 *    (an invitation link alone never grants access to an existing account).
 *  - Invitations, verification and reset tokens are hashed, expiring and single-use (atomic claim).
 *  - Tenant administrators can only suspend/remove memberships in their own organisation; global account
 *    locks are a platform-administrator action.
 *  - Every organisation keeps at least one active owner.
 */
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { authTokens, baseMembers, invites, memberships, organisations, sessions, users } from "@/db/schema";
import { isWorkspaceRole, ROLE_LABELS, type WorkspaceRole } from "@/lib/permissions";
import { audit } from "../audit";
import { forbidden, invalid, notFound } from "../errors";
import { mailStatus } from "../integrations/providers";
import { appUrl, sendSystemMail } from "../mail";
import { enforce, hit } from "../rate-limit";
import type { Ctx } from "./context";
import { hashPassword, newToken, sha256 } from "./password";
import { normaliseEmail, revokeUserSessions } from "./sessions";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MIN_PASSWORD = 10;
const VERIFY_TTL = 48 * 3600_000, RESET_TTL = 3600_000, INVITE_TTL = 7 * 864e5;

// ───────────── Deployment mode ─────────────

/** "open": public self-service registration (hosted). "closed": invitation only (dedicated). */
export function signupMode(): "open" | "closed" {
  const v = (process.env.SIGNUP_MODE ?? "").toLowerCase();
  if (v === "open" || v === "closed") return v;
  return process.env.VERCEL ? "open" : "closed";
}

/** Email verification is enforced for sensitive actions whenever outbound email can actually be delivered. */
export function verificationEnforced() {
  if (process.env.REQUIRE_EMAIL_VERIFICATION === "true") return true;
  if (process.env.REQUIRE_EMAIL_VERIFICATION === "false") return false;
  return mailStatus().enabled;
}

export function requireVerified(ctx: Ctx, what: string) {
  if (verificationEnforced() && !ctx.emailVerified && ctx.via === "session") throw forbidden(`Verify your email address before you ${what}.`);
}

/** First-run bootstrap is needed only for a dedicated installation that has no accounts at all. */
export async function needsSetup(tx: DbOrTx = db) {
  if (signupMode() === "open") return false;
  const [anyUser] = await tx.select({ id: users.id }).from(users).limit(1);
  return !anyUser;
}

export function setupTokenRequired() { return process.env.NODE_ENV === "production" || !!process.env.SETUP_TOKEN; }

function checkPassword(p: string) {
  if (p.length < MIN_PASSWORD) throw invalid(`Use a password of at least ${MIN_PASSWORD} characters.`);
  if (p.length > 200) throw invalid("That password is too long.");
}
function checkEmail(e: string) { if (!EMAIL_RE.test(e) || e.length > 254) throw invalid("Enter a valid email address."); }
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "org";

// ───────────── Organisations ─────────────

export async function createOrganisation(input: { name: string; isDemo?: boolean; slug?: string; ownerUserId?: string }, tx: DbOrTx = db) {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw invalid("Name your organisation.");
  const slug = input.slug ?? `${slugify(name)}-${newToken().slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
  const [org] = await tx.insert(organisations).values({ name, slug, isDemo: !!input.isDemo, settings: { setupComplete: true } }).returning();
  if (input.ownerUserId) await tx.insert(memberships).values({ orgId: org.id, userId: input.ownerUserId, platformRole: "owner" });
  return org;
}

/** Creates (or reuses) an account and adds it to an organisation with a workspace role. Internal use. */
export async function createUserWithMembership(input: { orgId: string; email: string; name: string; password?: string | null; platformRole: WorkspaceRole; verified?: boolean }, tx: DbOrTx = db) {
  if (!isWorkspaceRole(input.platformRole)) throw invalid("Unknown role.");
  const email = normaliseEmail(input.email);
  let [u] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
  if (!u) [u] = await tx.insert(users).values({ email, name: input.name.trim() || email.split("@")[0], passwordHash: input.password ? await hashPassword(input.password) : null, emailVerifiedAt: input.verified === false ? null : new Date() }).returning();
  await tx.insert(memberships).values({ orgId: input.orgId, userId: u.id, platformRole: input.platformRole }).onConflictDoNothing({ target: [memberships.orgId, memberships.userId] });
  return u;
}

/** Hosted self-service registration: account + organisation + owner membership, atomically. */
export async function registerAccount(input: { name: string; email: string; password: string; orgName: string }, clientKey = "unknown") {
  if (signupMode() !== "open") throw forbidden("Registration is by invitation only on this installation.");
  const email = normaliseEmail(input.email);
  checkEmail(email); checkPassword(input.password);
  await enforce("signup-ip", clientKey, 10, 3600, "Too many sign-ups from this network. Try again later.");
  await enforce("signup-email", email, 5, 3600);
  const created = await db.transaction(async (tx) => {
    const [exists] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (exists) throw invalid("An account with this email already exists. Sign in instead — you can create another organisation from your account.");
    const [u] = await tx.insert(users).values({ email, name: input.name.trim().slice(0, 120) || email.split("@")[0], passwordHash: await hashPassword(input.password) }).returning();
    const org = await createOrganisation({ name: input.orgName || `${u.name}'s organisation`, ownerUserId: u.id }, tx);
    await audit(tx, { orgId: org.id, userId: u.id, name: u.name }, "register", "organisations", org.id, { meta: { via: "self_service" } });
    return { userId: u.id, orgId: org.id };
  });
  const verification = await sendVerification(created.userId);
  return { ...created, verificationSent: verification.delivered };
}

/** Dedicated installation bootstrap: the first owner, once, guarded by SETUP_TOKEN in production. */
export async function firstRunSetup(input: { orgName: string; name: string; email: string; password: string; setupToken?: string }) {
  const email = normaliseEmail(input.email);
  checkEmail(email); checkPassword(input.password);
  if (setupTokenRequired()) {
    const expected = process.env.SETUP_TOKEN ?? "";
    if (!expected) throw forbidden("This installation has no SETUP_TOKEN configured. Re-run the installer or set SETUP_TOKEN, then retry.");
    if (!input.setupToken || sha256(input.setupToken) !== sha256(expected)) throw forbidden("The setup token is incorrect.");
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('first-run-setup'))`);
    if (!(await needsSetup(tx))) throw forbidden("Setup has already been completed. Sign in instead.");
    const [u] = await tx.insert(users).values({ email, name: input.name.trim() || "Administrator", passwordHash: await hashPassword(input.password), emailVerifiedAt: new Date(), isPlatformAdmin: true }).returning();
    const org = await createOrganisation({ name: input.orgName || "My organisation", ownerUserId: u.id }, tx);
    await audit(tx, { orgId: org.id, userId: u.id, name: u.name }, "first_run_setup", "organisations", org.id);
    return { orgId: org.id, userId: u.id };
  });
}

/** A signed-in user creates an additional organisation (or their first, after leaving all others). */
export async function createOrganisationForUser(userId: string, name: string) {
  if (signupMode() !== "open") {
    const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!u?.isPlatformAdmin) throw forbidden("Only the installation administrator can create organisations here.");
  }
  await enforce("create-org", userId, 10, 86400, "You've created several organisations today. Try again tomorrow.");
  return db.transaction(async (tx) => {
    const org = await createOrganisation({ name, ownerUserId: userId }, tx);
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
    await audit(tx, { orgId: org.id, userId, name: u?.name ?? "" }, "create_organisation", "organisations", org.id);
    return org;
  });
}

export async function myOrganisations(userId: string) {
  return db.select({ id: organisations.id, name: organisations.name, isDemo: organisations.isDemo, role: memberships.platformRole })
    .from(memberships).innerJoin(organisations, eq(organisations.id, memberships.orgId))
    .where(and(eq(memberships.userId, userId), isNull(memberships.disabledAt))).orderBy(organisations.name);
}

export async function renameOrganisation(ctx: Ctx, name: string) {
  if (ctx.platformRole !== "owner") throw forbidden("Only owners can rename the organisation.");
  const n = name.trim().slice(0, 120);
  if (!n) throw invalid("Enter a name.");
  await db.update(organisations).set({ name: n }).where(eq(organisations.id, ctx.orgId));
  await audit(db, ctx, "rename_organisation", "organisations", ctx.orgId, { after: { name: n } });
}

// ───────────── Email verification & password recovery ─────────────

async function issueToken(userId: string, email: string, kind: "verify_email" | "reset_password", ttl: number) {
  const token = newToken();
  await db.update(authTokens).set({ usedAt: new Date() }).where(and(eq(authTokens.userId, userId), eq(authTokens.kind, kind), isNull(authTokens.usedAt)));
  await db.insert(authTokens).values({ userId, kind, email, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttl) });
  return token;
}

/** Atomically consume a token: exactly one caller can succeed. */
async function consumeToken(token: string, kind: string, tx: DbOrTx = db) {
  const [t] = await tx.update(authTokens).set({ usedAt: new Date() })
    .where(and(eq(authTokens.tokenHash, sha256(token)), eq(authTokens.kind, kind), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date()))).returning();
  return t ?? null;
}

export async function sendVerification(userId: string) {
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!u) throw notFound();
  if (u.emailVerifiedAt) return { delivered: true as const, already: true };
  await enforce("verify-send", userId, 5, 3600);
  const token = await issueToken(u.id, u.email, "verify_email", VERIFY_TTL);
  return sendSystemMail({ to: u.email, kind: "verify_email", subject: "Confirm your email for Bang On OS", idempotencyKey: `verify:${sha256(token).slice(0, 24)}`,
    body: `Hi ${u.name},\n\nConfirm your email address to finish setting up your Bang On OS account:\n\n${appUrl()}/verify-email/${token}\n\nThis link expires in 48 hours. If you didn't create an account, ignore this email.` });
}

export async function verifyEmail(token: string) {
  const t = await consumeToken(token, "verify_email");
  if (!t) throw invalid("This verification link is invalid, has expired or was already used.");
  const [u] = await db.select().from(users).where(eq(users.id, t.userId)).limit(1);
  if (!u || u.email !== t.email) throw invalid("This verification link no longer matches your account.");
  await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, u.id));
  return { userId: u.id };
}

/** Always succeeds from the caller's point of view (no account enumeration). */
export async function requestPasswordReset(emailRaw: string, clientKey = "unknown") {
  const email = normaliseEmail(emailRaw);
  await enforce("reset-ip", clientKey, 20, 3600);
  const r = await hit("reset-email", email, 3, 3600);
  if (!r.ok) return { accepted: true };
  const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!u || u.disabledAt) return { accepted: true };
  const token = await issueToken(u.id, u.email, "reset_password", RESET_TTL);
  await sendSystemMail({ to: u.email, kind: "reset_password", subject: "Reset your Bang On OS password", idempotencyKey: `reset:${sha256(token).slice(0, 24)}`,
    body: `Hi ${u.name},\n\nSomeone (hopefully you) asked to reset your Bang On OS password. Choose a new one here:\n\n${appUrl()}/reset-password/${token}\n\nThis link expires in 1 hour and works once. If you didn't ask, ignore this email — your password hasn't changed.` });
  return { accepted: true };
}

export async function resetPassword(token: string, password: string) {
  checkPassword(password);
  const hash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const t = await consumeToken(token, "reset_password", tx);
    if (!t) throw invalid("This reset link is invalid, has expired or was already used. Request a new one.");
    const [u] = await tx.update(users).set({ passwordHash: hash, passwordChangedAt: new Date(), emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(and(eq(users.id, t.userId), eq(users.email, t.email))).returning();
    if (!u) throw invalid("This reset link no longer matches your account.");
    await tx.delete(sessions).where(eq(sessions.userId, u.id));
    return { userId: u.id };
  });
}

export async function changePassword(ctx: Ctx, current: string, next: string) {
  checkPassword(next);
  const { authenticate } = await import("./sessions");
  if (!(await authenticate(ctx.email, current))) throw invalid("Your current password is incorrect.");
  await db.update(users).set({ passwordHash: await hashPassword(next), passwordChangedAt: new Date() }).where(eq(users.id, ctx.userId));
  await audit(db, ctx, "change_password", "users", ctx.userId);
}

// ───────────── Invitations ─────────────

export async function createInvite(ctx: Ctx, emailRaw: string, role: string) {
  if (ctx.platformRole !== "owner") throw forbidden("Only owners can invite members.");
  requireVerified(ctx, "invite people");
  if (!isWorkspaceRole(role)) throw invalid("Unknown role.");
  const email = normaliseEmail(emailRaw);
  checkEmail(email);
  await enforce("invite", ctx.orgId, 200, 86400, "This organisation has sent a lot of invitations today. Try again tomorrow.");
  const [already] = await db.select({ id: memberships.id }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.orgId, ctx.orgId), eq(users.email, email))).limit(1);
  if (already) throw invalid("That person is already a member of this organisation.");
  const token = newToken();
  // Supersede earlier pending invites for the same address.
  await db.update(invites).set({ revokedAt: new Date() }).where(and(eq(invites.orgId, ctx.orgId), eq(invites.email, email), isNull(invites.acceptedAt), isNull(invites.revokedAt)));
  const [inv] = await db.insert(invites).values({ orgId: ctx.orgId, email, platformRole: role, tokenHash: sha256(token), invitedBy: ctx.userId, expiresAt: new Date(Date.now() + INVITE_TTL) }).returning();
  await audit(db, ctx, "invite", "invites", inv.id, { after: { email, platformRole: role } });
  const link = `/invite/${token}`;
  const mail = await sendSystemMail({ orgId: ctx.orgId, to: email, kind: "invite", subject: `${ctx.name} invited you to ${ctx.orgName} on Bang On OS`, idempotencyKey: `invite:${inv.id}`,
    body: `${ctx.name} invited you to join ${ctx.orgName} on Bang On OS as ${ROLE_LABELS[role]}.\n\nAccept the invitation:\n\n${appUrl()}${link}\n\nThis invitation expires in 7 days.` });
  return { id: inv.id, link, expiresAt: inv.expiresAt.toISOString(), emailed: mail.delivered };
}

export async function listInvites(ctx: Ctx) {
  if (ctx.platformRole !== "owner") throw forbidden("Only owners can see invitations.");
  const rows = await db.select().from(invites).where(and(eq(invites.orgId, ctx.orgId), isNull(invites.acceptedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date()))).orderBy(invites.createdAt);
  return rows.map((r) => ({ id: r.id, email: r.email, role: r.platformRole ?? "editor", expiresAt: r.expiresAt.toISOString(), createdAt: r.createdAt.toISOString() }));
}

export async function revokeInvite(ctx: Ctx, id: string) {
  if (ctx.platformRole !== "owner") throw forbidden("Only owners can revoke invitations.");
  const [r] = await db.update(invites).set({ revokedAt: new Date() }).where(and(eq(invites.id, id), eq(invites.orgId, ctx.orgId), isNull(invites.acceptedAt))).returning();
  if (!r) throw notFound("Invitation not found.");
  await audit(db, ctx, "revoke_invite", "invites", id);
}

/** Public preview of an invitation (no secrets beyond what the link holder already knows). */
export async function inviteInfo(token: string) {
  const [row] = await db.select({ inv: invites, orgName: organisations.name }).from(invites).innerJoin(organisations, eq(organisations.id, invites.orgId))
    .where(and(eq(invites.tokenHash, sha256(token)), isNull(invites.acceptedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date()))).limit(1);
  if (!row) return null;
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, row.inv.email)).limit(1);
  return { orgName: row.orgName, email: row.inv.email, role: (row.inv.platformRole ?? "editor") as WorkspaceRole, existingAccount: !!u };
}

async function claimInvite(tx: DbOrTx, token: string, userId: string) {
  const [inv] = await tx.update(invites).set({ acceptedAt: new Date(), acceptedBy: userId })
    .where(and(eq(invites.tokenHash, sha256(token)), isNull(invites.acceptedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date()))).returning();
  if (!inv) throw invalid("This invitation is invalid, has expired or was already used.");
  return inv;
}

/** New person: creates their account. Refused if an account with that email already exists. */
export async function acceptInviteNewAccount(token: string, name: string, password: string) {
  checkPassword(password);
  const hash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const [pending] = await tx.select().from(invites).where(and(eq(invites.tokenHash, sha256(token)), isNull(invites.acceptedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date()))).limit(1);
    if (!pending) throw invalid("This invitation is invalid, has expired or was already used.");
    const [exists] = await tx.select({ id: users.id }).from(users).where(eq(users.email, pending.email)).limit(1);
    if (exists) throw forbidden("An account with this email already exists. Sign in to accept the invitation.");
    // The invitation reached this mailbox, so the address is verified.
    const [u] = await tx.insert(users).values({ email: pending.email, name: name.trim().slice(0, 120) || pending.email.split("@")[0], passwordHash: hash, emailVerifiedAt: new Date() }).returning();
    const inv = await claimInvite(tx, token, u.id);
    await tx.insert(memberships).values({ orgId: inv.orgId, userId: u.id, platformRole: (inv.platformRole ?? "editor") as WorkspaceRole });
    await audit(tx, { orgId: inv.orgId, userId: u.id, name: u.name }, "accept_invite", "invites", inv.id, { meta: { newAccount: true } });
    return { userId: u.id, orgId: inv.orgId };
  });
}

/** Existing account: must be signed in as the invited address. Never changes an existing membership's role. */
export async function acceptInviteAsUser(token: string, user: { id: string; email: string; name: string }) {
  return db.transaction(async (tx) => {
    const [pending] = await tx.select().from(invites).where(and(eq(invites.tokenHash, sha256(token)), isNull(invites.acceptedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date()))).limit(1);
    if (!pending) throw invalid("This invitation is invalid, has expired or was already used.");
    if (normaliseEmail(user.email) !== pending.email) throw forbidden(`This invitation is for ${pending.email}. Sign in with that account to accept it.`);
    const inv = await claimInvite(tx, token, user.id);
    const [existing] = await tx.select().from(memberships).where(and(eq(memberships.orgId, inv.orgId), eq(memberships.userId, user.id))).limit(1);
    if (existing?.disabledAt) throw forbidden("Your access to this organisation is suspended. Ask an owner to restore it.");
    if (!existing) await tx.insert(memberships).values({ orgId: inv.orgId, userId: user.id, platformRole: (inv.platformRole ?? "editor") as WorkspaceRole });
    await tx.update(users).set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` }).where(eq(users.id, user.id));
    await audit(tx, { orgId: inv.orgId, userId: user.id, name: user.name }, "accept_invite", "invites", inv.id, { meta: { newAccount: false } });
    return { userId: user.id, orgId: inv.orgId };
  });
}

// ───────────── Members (organisation-local) ─────────────

async function activeOwnerCount(tx: DbOrTx, orgId: string, excludingUserId?: string) {
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.platformRole, "owner"), isNull(memberships.disabledAt), excludingUserId ? ne(memberships.userId, excludingUserId) : undefined));
  return n;
}

async function memberRow(tx: DbOrTx, orgId: string, userId: string) {
  const [m] = await tx.select().from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId))).limit(1);
  if (!m) throw notFound("Member not found.");
  return m;
}

/** Suspend or restore a member in THIS organisation only (their account and other organisations are untouched). */
export async function setMemberSuspended(ctx: Ctx, userId: string, suspended: boolean) {
  if (ctx.platformRole !== "owner") throw forbidden("Only owners can suspend members.");
  if (userId === ctx.userId) throw invalid("You can't suspend yourself.");
  await db.transaction(async (tx) => {
    const m = await memberRow(tx, ctx.orgId, userId);
    if (suspended && m.platformRole === "owner" && (await activeOwnerCount(tx, ctx.orgId, userId)) < 1) throw invalid("An organisation needs at least one active owner.");
    await tx.update(memberships).set({ disabledAt: suspended ? new Date() : null }).where(eq(memberships.id, m.id));
    await audit(tx, ctx, suspended ? "suspend_member" : "restore_member", "memberships", m.id, { after: { userId } });
  });
  if (suspended) await revokeUserSessions([userId], ctx.orgId);
}

export async function removeMember(ctx: Ctx, userId: string) {
  if (ctx.platformRole !== "owner" && userId !== ctx.userId) throw forbidden("Only owners can remove members.");
  await db.transaction(async (tx) => {
    const m = await memberRow(tx, ctx.orgId, userId);
    if (m.platformRole === "owner" && (await activeOwnerCount(tx, ctx.orgId, userId)) < 1) throw invalid(userId === ctx.userId ? "Transfer ownership before leaving — an organisation needs at least one owner." : "An organisation needs at least one active owner.");
    await tx.delete(baseMembers).where(and(eq(baseMembers.orgId, ctx.orgId), eq(baseMembers.userId, userId)));
    await tx.delete(memberships).where(eq(memberships.id, m.id));
    await audit(tx, ctx, userId === ctx.userId ? "leave_organisation" : "remove_member", "memberships", m.id, { before: { userId, platformRole: m.platformRole } });
  });
  await revokeUserSessions([userId], ctx.orgId);
}

/** Make another active member an owner and step the current owner down to creator. */
export async function transferOwnership(ctx: Ctx, toUserId: string) {
  if (ctx.platformRole !== "owner") throw forbidden("Only owners can transfer ownership.");
  if (toUserId === ctx.userId) throw invalid("Choose another member.");
  await db.transaction(async (tx) => {
    const target = await memberRow(tx, ctx.orgId, toUserId);
    if (target.disabledAt) throw invalid("Restore that member before transferring ownership to them.");
    if (target.platformRole === "portal") throw invalid("Portal clients can't own an organisation.");
    await tx.update(memberships).set({ platformRole: "owner" }).where(eq(memberships.id, target.id));
    await tx.update(memberships).set({ platformRole: "creator" }).where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, ctx.userId)));
    await audit(tx, ctx, "transfer_ownership", "organisations", ctx.orgId, { before: { owner: ctx.userId }, after: { owner: toUserId } });
  });
  await revokeUserSessions([ctx.userId, toUserId], ctx.orgId);
}

// ───────────── Platform administration (hosted operator) ─────────────

export function requirePlatformAdmin(ctx: Ctx) { if (!ctx.isPlatformAdmin || ctx.via !== "session") throw forbidden("Platform administrators only."); }

export async function platformOverview(ctx: Ctx) {
  requirePlatformAdmin(ctx);
  const [counts] = await db.execute(sql`select (select count(*) from organisations)::int as orgs, (select count(*) from users)::int as users,
    (select count(*) from users where email_verified_at is null)::int as unverified, (select count(*) from outbox_events where status = 'dead')::int as dead_events`) as unknown as { orgs: number; users: number; unverified: number; dead_events: number }[];
  return counts;
}

/** Global account lock (e.g. abuse). Never available to tenant owners. */
export async function setAccountLocked(ctx: Ctx, userId: string, locked: boolean) {
  requirePlatformAdmin(ctx);
  if (userId === ctx.userId) throw invalid("You can't lock your own account.");
  await db.update(users).set({ disabledAt: locked ? new Date() : null }).where(eq(users.id, userId));
  if (locked) await revokeUserSessions([userId]);
  await audit(db, ctx, locked ? "platform_lock_account" : "platform_unlock_account", "users", userId);
}
