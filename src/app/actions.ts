"use server";
/**
 * Authentication and onboarding server actions. Each resolves identity on the server and delegates to
 * src/server/auth/account.ts. Errors are returned as messages; nothing is trusted from the client.
 */
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppError, toResult } from "@/server/errors";
import { getContext, requireContext } from "@/server/auth/request";
import { activeMemberships, authenticate, createSession, destroySession, SESSION_COOKIE, SESSION_TTL_MS, userFromToken } from "@/server/auth/sessions";
import * as account from "@/server/auth/account";
import { enforce, hit, peek } from "@/server/rate-limit";

type FormState = { error?: string; info?: string; needsOrg?: boolean };

async function clientKey() {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "local").trim();
}
async function setSessionCookie(token: string) {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_TTL_MS / 1000 });
}
async function startSession(userId: string, orgId?: string) {
  await setSessionCookie(await createSession(userId, orgId, (await headers()).get("user-agent") ?? undefined));
}
const safeNext = (n: unknown) => { const s = String(n ?? "/"); return s.startsWith("/") && !s.startsWith("//") ? s : "/"; };
const msg = (e: unknown) => (e instanceof AppError ? e.message : (console.error(e), "Something went wrong. Please try again."));

// ───────────── Sign in / out ─────────────

export async function loginAction(_prev: unknown, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");
  // Brute-force protection counts FAILED attempts only, per account and per network.
  const ip = await clientKey(), who = email.trim().toLowerCase();
  if ((await peek("login-fail-email", who, 900)) >= 10) return { error: "Too many failed sign-in attempts for this account. Wait 15 minutes or reset your password." };
  if ((await peek("login-fail-ip", ip, 900)) >= 50) return { error: "Too many failed sign-in attempts from this network. Wait 15 minutes and try again." };
  const u = await authenticate(email, password);
  if (!u) { await hit("login-fail-email", who, 10, 900); await hit("login-fail-ip", ip, 50, 900); return { error: "Email or password is incorrect." }; }
  const { passwordBlockedBySso } = await import("@/server/auth/sso");
  if (await passwordBlockedBySso(u.id, u.email)) return { error: "Your workspace requires single sign-on. Use “Sign in with SSO” below." };
  const ms = await activeMemberships(u.id);
  if (!ms.length) {
    // Signed-in identity without an organisation: let them create one (or accept an invitation).
    const orgName = String(form.get("orgName") ?? "").trim();
    if (!orgName) return { needsOrg: true, info: "Your account isn't a member of any organisation. Create one to continue, or ask for an invitation." };
    try { const org = await account.createOrganisationForUser(u.id, orgName); await startSession(u.id, org.id); }
    catch (e) { return { needsOrg: true, error: msg(e) }; }
    redirect("/?welcome=1");
  }
  await startSession(u.id);
  redirect(safeNext(form.get("next")));
}

export async function logoutAction() {
  const jar = await cookies();
  const t = jar.get(SESSION_COOKIE)?.value;
  if (t) await destroySession(t);
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

// ───────────── Registration & first run ─────────────

export async function signupAction(_prev: unknown, form: FormData): Promise<FormState> {
  try {
    const r = await account.registerAccount({ name: String(form.get("name") ?? ""), email: String(form.get("email") ?? ""), password: String(form.get("password") ?? ""), orgName: String(form.get("orgName") ?? "") }, await clientKey());
    await startSession(r.userId, r.orgId);
  } catch (e) { return { error: msg(e) }; }
  redirect("/?welcome=1");
}

export async function setupAction(_prev: unknown, form: FormData): Promise<FormState> {
  try {
    await enforce("setup", await clientKey(), 10, 3600);
    const r = await account.firstRunSetup({ orgName: String(form.get("orgName") ?? ""), name: String(form.get("name") ?? ""), email: String(form.get("email") ?? ""), password: String(form.get("password") ?? ""), setupToken: String(form.get("setupToken") ?? "") });
    await startSession(r.userId, r.orgId);
  } catch (e) { return { error: msg(e) }; }
  redirect(form.get("demo") === "on" ? "/?loadDemo=1" : "/?welcome=1");
}

// ───────────── Invitations ─────────────

/** New person accepting an invitation (creates their account). */
export async function acceptInviteAction(_prev: unknown, form: FormData): Promise<FormState> {
  try {
    await enforce("invite-accept", await clientKey(), 30, 3600);
    const r = await account.acceptInviteNewAccount(String(form.get("token")), String(form.get("name") ?? ""), String(form.get("password") ?? ""));
    await startSession(r.userId, r.orgId);
  } catch (e) { return { error: msg(e) }; }
  redirect("/");
}

/** Existing, signed-in account accepting an invitation addressed to it. */
export async function acceptInviteAsMeAction(token: string) {
  const r = await toResult(async () => {
    const u = await userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
    if (!u) throw new AppError("unauthenticated", "Sign in to accept this invitation.");
    return account.acceptInviteAsUser(token, { id: u.id, email: u.email, name: u.name });
  });
  if (!r.ok) return r;
  await startSession(r.data.userId, r.data.orgId);
  redirect("/");
}

// ───────────── Email verification & password recovery ─────────────

export async function resendVerificationAction() {
  return toResult(async () => { const ctx = await requireContext(); return account.sendVerification(ctx.userId); });
}

export async function forgotPasswordAction(_prev: unknown, form: FormData): Promise<FormState> {
  try { await account.requestPasswordReset(String(form.get("email") ?? ""), await clientKey()); }
  catch (e) { return { error: msg(e) }; }
  return { info: "If an account exists for that address, we've sent a link to reset the password. It expires in 1 hour." };
}

export async function resetPasswordAction(_prev: unknown, form: FormData): Promise<FormState> {
  const password = String(form.get("password") ?? "");
  if (password !== String(form.get("confirm") ?? "")) return { error: "The passwords don't match." };
  try {
    await enforce("reset-submit", await clientKey(), 20, 3600);
    await account.resetPassword(String(form.get("token") ?? ""), password);
  } catch (e) { return { error: msg(e) }; }
  redirect("/login?reset=1");
}

// ───────────── Organisations ─────────────

export async function switchOrgAction(orgId: string) {
  const ctx = await requireContext();
  const orgs = await account.myOrganisations(ctx.userId);
  if (!orgs.some((o) => o.id === orgId)) return;
  const jar = await cookies();
  const old = jar.get(SESSION_COOKIE)?.value;
  const token = await createSession(ctx.userId, orgId);
  if (old) await destroySession(old);
  await setSessionCookie(token);
  redirect("/");
}

export async function createOrganisationAction(name: string) {
  const r = await toResult(async () => {
    const ctx = await getContext();
    const u = ctx ? { id: ctx.userId } : await userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
    if (!u) throw new AppError("unauthenticated", "Sign in first.");
    const org = await account.createOrganisationForUser(u.id, name);
    return { orgId: org.id, userId: u.id };
  });
  if (!r.ok) return r;
  await startSession(r.data.userId, r.data.orgId);
  redirect("/?welcome=1");
}

// ───────────── Demo workspace ─────────────

/** Build (or finish building) the flagged demo workspace for the signed-in owner. Safe to call again. */
export async function loadDemoAction() {
  return toResult(async () => {
    const ctx = await requireContext();
    if (ctx.platformRole !== "owner") throw new AppError("forbidden", "Only owners can load the demo workspace.");
    if (process.env.ALLOW_DEMO_WORKSPACE === "false") throw new AppError("forbidden", "The demo workspace is disabled on this installation.");
    const { seedDemo } = await import("@/server/services/demo");
    const r = await seedDemo({ ownerUserId: ctx.userId });
    revalidatePath("/", "layout");
    return { orgId: r.orgId, created: r.created };
  });
}
