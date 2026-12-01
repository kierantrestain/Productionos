/**
 * Reporting Studio — scheduled reports and in-app notifications.
 *
 *  - A report schedule delivers a dashboard (interface) daily, weekly or monthly to chosen members.
 *  - Every recipient's copy is computed with THAT recipient's own live permissions, so a report never
 *    shows anyone data they couldn't open themselves. Recipients who lost access are skipped (and counted).
 *  - The schedule's creator is re-validated at run time: if they're no longer a creator on the base, the
 *    run is blocked and recorded as such — never reported as a success.
 *  - Runs are claimed per period (one delivery per period even with concurrent runners); emails carry an
 *    idempotency key per schedule, period and recipient.
 */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { baseInterfaces, memberships, notifications, organisations, reportSchedules, users } from "@/db/schema";
import type { Ctx } from "../auth/context";
import { contextForUser } from "../auth/sessions";
import { audit } from "../audit";
import { forbidden, invalid, notFound } from "../errors";
import { appUrl, sendSystemMail } from "../mail";
import { atLeast, baseAccess, requireRole } from "./access";
import { computeWidgets, type Widget } from "./interfaces";

export type ReportSchedule = { every: "day" | "week" | "month"; hour?: number; weekday?: number; tz?: string };

// ───────── Notifications ─────────
export async function notify(orgId: string, userId: string, n: { kind: string; title: string; body?: string; href?: string; dedupeKey?: string }) {
  await db.insert(notifications).values({ orgId, userId, kind: n.kind, title: n.title.slice(0, 200), body: (n.body ?? "").slice(0, 2000), href: n.href ?? null, dedupeKey: n.dedupeKey ?? null }).onConflictDoNothing();
}
export async function listNotifications(ctx: Ctx, opts: { unreadOnly?: boolean; limit?: number } = {}) {
  const rows = await db.select().from(notifications).where(and(eq(notifications.userId, ctx.userId), eq(notifications.orgId, ctx.orgId), opts.unreadOnly ? isNull(notifications.readAt) : undefined)).orderBy(desc(notifications.createdAt)).limit(Math.min(opts.limit ?? 50, 200));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, ctx.userId), eq(notifications.orgId, ctx.orgId), isNull(notifications.readAt)));
  return { unread: n, items: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, href: r.href, read: !!r.readAt, createdAt: r.createdAt.toISOString() })) };
}
export async function markNotificationsRead(ctx: Ctx, ids?: string[]) {
  await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, ctx.userId), eq(notifications.orgId, ctx.orgId), isNull(notifications.readAt), ids?.length ? inArray(notifications.id, ids) : undefined));
}

// ───────── Schedules ─────────
function cleanSchedule(s: ReportSchedule): ReportSchedule {
  if (!["day", "week", "month"].includes(s?.every)) throw invalid("Deliver daily, weekly or monthly.");
  const hour = Number(s.hour ?? 7); const weekday = Number(s.weekday ?? 1);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw invalid("Choose an hour from 0 to 23.");
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw invalid("Choose a weekday.");
  return { every: s.every, hour, weekday, tz: s.tz && s.tz.length < 60 ? s.tz : undefined };
}

export async function saveReportSchedule(ctx: Ctx, baseId: string, input: { id?: string; interfaceId: string; name: string; schedule: ReportSchedule; recipients: string[]; enabled?: boolean }) {
  requireRole(await baseAccess(ctx, baseId), "creator", "schedule reports");
  if (ctx.via && ctx.via !== "session") throw forbidden("Report schedules can only be changed from a signed-in session.");
  const name = String(input.name ?? "").trim();
  if (!name || name.length > 120) throw invalid("Name the report (up to 120 characters).");
  const [iface] = await db.select({ id: baseInterfaces.id }).from(baseInterfaces).where(and(eq(baseInterfaces.id, input.interfaceId), eq(baseInterfaces.baseId, baseId), eq(baseInterfaces.orgId, ctx.orgId), isNull(baseInterfaces.archivedAt))).limit(1);
  if (!iface) throw invalid("Choose a dashboard from this base.");
  const recipients = [...new Set(input.recipients ?? [])];
  if (!recipients.length || recipients.length > 50) throw invalid("Choose 1–50 recipients.");
  // Recipients must be active members of this organisation who can open the base.
  for (const uid of recipients) {
    const rc = await contextForUser(uid, ctx.orgId);
    const ok = rc && rc.platformRole !== "portal" && (await baseAccess(rc, baseId).then(() => true, () => false));
    if (!ok) throw invalid("Every recipient must be a member who can open this base.");
  }
  const schedule = cleanSchedule(input.schedule);
  const values = { name, interfaceId: iface.id, schedule, recipients, isEnabled: input.enabled ?? true };
  if (input.id) {
    const [row] = await db.update(reportSchedules).set(values).where(and(eq(reportSchedules.id, input.id), eq(reportSchedules.baseId, baseId), eq(reportSchedules.orgId, ctx.orgId))).returning();
    if (!row) throw notFound();
    await audit(db, ctx, "update_report_schedule", "report_schedules", row.id, { after: { name, schedule, recipients: recipients.length } });
    return row;
  }
  const [row] = await db.insert(reportSchedules).values({ ...values, orgId: ctx.orgId, baseId, createdBy: ctx.userId }).returning();
  await audit(db, ctx, "create_report_schedule", "report_schedules", row.id, { after: { name, schedule, recipients: recipients.length } });
  return row;
}

export async function listReportSchedules(ctx: Ctx, baseId: string) {
  const a = await baseAccess(ctx, baseId);
  if (!atLeast(a.role, "creator")) return [];
  return db.select().from(reportSchedules).where(and(eq(reportSchedules.baseId, baseId), eq(reportSchedules.orgId, ctx.orgId))).orderBy(reportSchedules.createdAt);
}

export async function deleteReportSchedule(ctx: Ctx, id: string) {
  const [row] = await db.select().from(reportSchedules).where(and(eq(reportSchedules.id, id), eq(reportSchedules.orgId, ctx.orgId))).limit(1);
  if (!row) throw notFound();
  requireRole(await baseAccess(ctx, row.baseId), "creator", "delete report schedules");
  await db.delete(reportSchedules).where(eq(reportSchedules.id, id));
  await audit(db, ctx, "delete_report_schedule", "report_schedules", id, { meta: { name: row.name } });
}

/** The delivery period a schedule is due for at `now`, or null. */
export async function reportPeriod(s: ReportSchedule, now: Date, tz: string) {
  const { duePeriod } = await import("./automations");
  if (s.every === "month") { const p = duePeriod({ every: "day", hour: s.hour }, now, tz); return p && p.endsWith("-01") ? `${p.slice(0, 7)}-m` : null; }
  return duePeriod({ every: s.every, hour: s.hour, weekday: s.weekday }, now, tz);
}

const fmt = (n: number | null | undefined) => (n ?? 0).toLocaleString("en-GB", { maximumFractionDigits: 2 });

/** Plain-text rendering of a dashboard for email. */
export function renderReport(name: string, widgets: Widget[], data: Awaited<ReturnType<typeof computeWidgets>>, link: string) {
  const lines = [name, "=".repeat(Math.min(name.length, 60)), ""];
  for (const w of widgets) {
    const d = data.find((x) => x.id === w.id);
    lines.push(`■ ${w.title || "Untitled"}`);
    if (!d || d.error) lines.push(`  (unavailable: ${d?.error ?? "no data"})`);
    else if (w.type === "number") lines.push(`  ${fmt(d.value)}`);
    else if (w.type === "list") { lines.push(`  ${(d.columns ?? []).join(" | ")}`); for (const r of (d.rows ?? []).slice(0, 10)) lines.push(`  ${r.cells.join(" | ")}`); if (!d.rows?.length) lines.push("  No records."); }
    else { for (const s of (d.series ?? []).slice(0, 15)) lines.push(`  ${s.label}: ${fmt(s.value)}`); if (!d.series?.length) lines.push("  No data."); }
    lines.push("");
  }
  lines.push(`Open the live dashboard: ${link}`, "", "Figures reflect what you can see in Bang On OS. You receive this because a creator scheduled it for you.");
  return lines.join("\n");
}

/** Deliver one schedule now (also used by "Send now"). */
export async function deliverReport(scheduleId: string, period: string) {
  const [s] = await db.select().from(reportSchedules).where(eq(reportSchedules.id, scheduleId)).limit(1);
  if (!s) throw notFound();
  const [iface] = await db.select().from(baseInterfaces).where(and(eq(baseInterfaces.id, s.interfaceId), isNull(baseInterfaces.archivedAt))).limit(1);
  const owner = await contextForUser(s.createdBy, s.orgId);
  const ownerOk = owner && (await baseAccess(owner, s.baseId).then((a) => atLeast(a.role, "creator"), () => false));
  if (!iface || !ownerOk) {
    const error = !iface ? "The dashboard was deleted." : "The person who scheduled this report is no longer a creator on the base.";
    await db.update(reportSchedules).set({ lastRunAt: new Date(), lastStatus: "blocked", lastError: error }).where(eq(reportSchedules.id, s.id));
    return { status: "blocked" as const, sent: 0, skipped: 0, failed: 0, error };
  }
  const widgets = iface.widgets as unknown as Widget[];
  const link = `${appUrl()}/base/${s.baseId}/interfaces?i=${iface.id}`;
  let sent = 0, skipped = 0, failed = 0; const errors: string[] = [];
  for (const uid of s.recipients) {
    const rc = await contextForUser(uid, s.orgId);
    if (!rc || rc.platformRole === "portal" || !(await baseAccess(rc, s.baseId).then(() => true, () => false))) { skipped++; continue; }
    try {
      const data = await computeWidgets(rc, s.baseId, widgets);
      const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, uid)).limit(1);
      const mail = await sendSystemMail({ to: u.email, kind: "scheduled_report", subject: `${s.name} — ${period.replace(/-[mw]$/, "")}`, body: renderReport(s.name, widgets, data, link), orgId: s.orgId, idempotencyKey: `report:${s.id}:${period}:${uid}` });
      await notify(s.orgId, uid, { kind: "report", title: `${s.name} is ready`, body: mail.delivered ? "Also sent by email." : "Open the dashboard to see it.", href: `/base/${s.baseId}/interfaces?i=${iface.id}`, dedupeKey: `report:${s.id}:${period}` });
      if (mail.delivered) sent++; else { failed++; errors.push(mail.reason); }
    } catch (e) { failed++; errors.push(String((e as Error).message ?? e)); }
  }
  const status = failed === 0 ? "sent" : sent ? "partial" : "failed";
  const lastError = errors.length ? [...new Set(errors)].join("; ").slice(0, 500) : skipped ? `${skipped} recipient(s) no longer have access and were skipped.` : null;
  await db.update(reportSchedules).set({ lastRunAt: new Date(), lastStatus: status, lastError }).where(eq(reportSchedules.id, s.id));
  return { status, sent, skipped, failed, error: lastError ?? undefined };
}

/** Job runner: deliver every due schedule once per period. */
export async function runDueReports(now = new Date()) {
  const rows = await db.select({ s: reportSchedules, tz: organisations.timezone }).from(reportSchedules).innerJoin(organisations, eq(organisations.id, reportSchedules.orgId)).where(eq(reportSchedules.isEnabled, true));
  const out: { id: string; status: string; sent: number; skipped: number; failed: number }[] = [];
  for (const { s, tz } of rows) {
    const period = await reportPeriod(s.schedule, now, s.schedule.tz || tz || "UTC");
    if (!period || period === s.lastPeriod) continue;
    // Claim the period atomically: concurrent runners deliver it once.
    const claimed = await db.update(reportSchedules).set({ lastPeriod: period }).where(and(eq(reportSchedules.id, s.id), s.lastPeriod ? sql`${reportSchedules.lastPeriod} = ${s.lastPeriod}` : isNull(reportSchedules.lastPeriod))).returning({ id: reportSchedules.id });
    if (!claimed.length) continue;
    const r = await deliverReport(s.id, period);
    out.push({ id: s.id, ...r });
  }
  return out;
}

/** "Send now" from the UI: a creator delivers immediately (its own period key, so it never blocks the schedule). */
export async function sendReportNow(ctx: Ctx, id: string) {
  const [row] = await db.select().from(reportSchedules).where(and(eq(reportSchedules.id, id), eq(reportSchedules.orgId, ctx.orgId))).limit(1);
  if (!row) throw notFound();
  requireRole(await baseAccess(ctx, row.baseId), "creator", "send reports");
  return deliverReport(id, `manual-${new Date().toISOString().slice(0, 16)}`);
}

/** Members who could receive a base's reports (for the recipient picker). */
export async function reportRecipientOptions(ctx: Ctx, baseId: string) {
  requireRole(await baseAccess(ctx, baseId), "creator", "schedule reports");
  const rows = await db.select({ id: users.id, name: users.name, email: users.email, role: memberships.platformRole }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.orgId, ctx.orgId), isNull(memberships.disabledAt), isNull(users.disabledAt)));
  return rows.filter((r) => r.role !== "portal").map((r) => ({ id: r.id, name: r.name, email: r.email }));
}
