/**
 * System mail (verification, password reset, invitations). Uses the configured provider; when none is
 * configured the message is logged as `not_configured` and — outside production only — its body is
 * kept in the development mailbox (system_mail) so flows can be completed locally and in tests.
 * In production without a provider, bodies are NEVER stored (they contain single-use tokens).
 */
import { db } from "@/db";
import { systemMail } from "@/db/schema";
import { mailStatus, sendMail } from "./integrations/providers";

export const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")).replace(/\/+$/, "");
export const devMailboxEnabled = () => process.env.NODE_ENV !== "production" || process.env.MAIL_DEV_MAILBOX === "true";

export async function sendSystemMail(m: { to: string; kind: string; subject: string; body: string; orgId?: string | null; idempotencyKey: string }) {
  const status = mailStatus();
  if (!status.enabled) {
    await db.insert(systemMail).values({ orgId: m.orgId ?? null, toAddress: m.to, kind: m.kind, subject: m.subject, body: devMailboxEnabled() ? m.body : null, status: "not_configured", error: status.reason ?? null });
    return { delivered: false as const, reason: status.reason ?? "Email is not configured" };
  }
  try {
    const r = await sendMail({ to: m.to, subject: m.subject, body: m.body, idempotencyKey: m.idempotencyKey });
    await db.insert(systemMail).values({ orgId: m.orgId ?? null, toAddress: m.to, kind: m.kind, subject: m.subject, status: "sent", providerMessageId: r.providerMessageId });
    return { delivered: true as const };
  } catch (e) {
    await db.insert(systemMail).values({ orgId: m.orgId ?? null, toAddress: m.to, kind: m.kind, subject: m.subject, status: "failed", error: String((e as Error).message).slice(0, 300) });
    return { delivered: false as const, reason: "The email could not be sent. Try again shortly." };
  }
}
