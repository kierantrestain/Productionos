/**
 * Durable event engine. Business writes enqueue events in the same transaction (transactional outbox).
 * Workers claim due events atomically with a lease (FOR UPDATE SKIP LOCKED), run every subscriber
 * idempotently, retry transient failures with exponential backoff and dead-letter after max attempts.
 * Failures are recorded and surfaced — they never look like healthy success.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { outboxEvents } from "@/db/schema";

type Event = typeof outboxEvents.$inferSelect;
export class RetryableError extends Error {}

const MAX_ATTEMPTS = 6;
const LEASE = "2 minutes";
const backoffMs = (attempt: number) => Math.min(30_000 * 2 ** (attempt - 1), 60 * 60 * 1000);

/** Subscribers per event type. Each must be idempotent per event (they record their own run keys). */
async function dispatch(e: Event) {
  if (e.type === "record.created" || e.type === "record.updated" || e.type === "record.deleted") {
    const { runAutomationsForEvent } = await import("@/server/platform/automations");
    return runAutomationsForEvent(e);
  }
  return { skipped: true };
}

/** Claim and process due outbox events. Safe to run concurrently from several workers. */
export async function processOutbox(opts: { limit?: number; orgId?: string } = {}) {
  const limit = opts.limit ?? 50;
  const claimed = (await db.execute(sql`
    update outbox_events set status = 'processing', locked_until = now() + ${sql.raw(`interval '${LEASE}'`)}, attempts = attempts + 1
    where id in (
      select id from outbox_events
      where (status in ('pending', 'failed') or (status = 'processing' and locked_until < now()))
        and next_attempt_at <= now()
        ${opts.orgId ? sql`and org_id = ${opts.orgId}` : sql``}
      order by occurred_at limit ${limit} for update skip locked)
    returning id`)) as unknown as { id: string }[];
  const stats = { claimed: claimed.length, done: 0, retried: 0, dead: 0, skipped: 0 };
  for (const { id } of claimed) {
    const [e] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    if (!e) continue;
    try {
      const r = await dispatch(e);
      await db.update(outboxEvents).set({ status: "done", processedAt: new Date(), lockedUntil: null, lastError: null }).where(eq(outboxEvents.id, e.id));
      if ((r as { skipped?: boolean })?.skipped) stats.skipped++; else stats.done++;
    } catch (err) {
      const msg = String((err as Error)?.message ?? err).slice(0, 1000);
      const dead = e.attempts >= MAX_ATTEMPTS;
      await db.update(outboxEvents).set({ status: dead ? "dead" : "failed", lastError: msg, lockedUntil: null, nextAttemptAt: new Date(Date.now() + backoffMs(e.attempts)) }).where(eq(outboxEvents.id, e.id));
      if (dead) stats.dead++; else stats.retried++;
    }
  }
  return stats;
}

/** Operator retry for failed/dead events (job health screen). */
export async function retryEvent(orgId: string, eventId: string) {
  const [e] = await db.update(outboxEvents).set({ status: "pending", nextAttemptAt: new Date(), lockedUntil: null, attempts: 0 })
    .where(and(eq(outboxEvents.id, eventId), eq(outboxEvents.orgId, orgId), sql`${outboxEvents.status} in ('failed','dead')`)).returning();
  return !!e;
}

/** Drain due events in batches until the queue is empty or the time budget is spent. */
export async function drainOutbox(opts: { orgId?: string; budgetMs?: number; batch?: number } = {}) {
  const started = Date.now(), batch = opts.batch ?? 100;
  const total = { claimed: 0, done: 0, retried: 0, dead: 0, skipped: 0, batches: 0 };
  while (Date.now() - started < (opts.budgetMs ?? 4000)) {
    const s = await processOutbox({ limit: batch, orgId: opts.orgId });
    total.batches++;
    for (const k of ["claimed", "done", "retried", "dead", "skipped"] as const) total[k] += s[k];
    if (s.claimed < batch) break;
  }
  return total;
}

/** Best-effort inline drain so users see automation results immediately; durable either way (workers drain the rest). */
export async function kickOutbox(orgId: string) {
  try { await drainOutbox({ orgId, budgetMs: 4000 }); } catch (e) { console.error("outbox kick failed", e); }
}
