/**
 * Base automations — step-based flows (trigger → steps, with if/else branches).
 * Triggers: record created / updated / matches conditions, schedule (hourly/daily/weekly over matching
 * records), inbound webhook (creates a record, then runs the steps).
 * Steps: update record, update linked records, create (linked) record, add comment, AI-generate a field,
 * branch, and outbound webhook — which is never sent directly: it files an approval for a creator.
 * Guarantees: atomic run claiming, per-step checkpoints, idempotent per automation+event, run log in
 * workflow_runs, chain depth ≤ 3, imports/syncs never trigger, runs act as the automation owner's LIVE
 * identity and role (revalidated every run) with normal server-side permission checks.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, like, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { automationVersions, automationWaits, baseAutomations, baseFields, baseTables, baseViews, memberships, organisations, users, workflowRuns, type ViewConfig } from "@/db/schema";
import { mailStatus, sendMail } from "../integrations/providers";
import { cellText } from "@/lib/platform/cell-text";
import { evaluate, parse, toStored as toStoredFormula } from "@/lib/platform/formula";
import type { Ctx } from "../auth/context";
import { contextForUser } from "../auth/sessions";
import { audit } from "../audit";
import { AppError, invalid, notFound } from "../errors";
import { baseAccess, rank, requireRole } from "./access";
import { fileApproval } from "./approvals";
import { runView } from "./query";
import { addComment, createRecords, updateRecord } from "./records";

/** Schedules run in local time: `tz` (IANA) or the organisation's timezone. */
export type Schedule = { every: "hour" | "day" | "week"; hour?: number; weekday?: number; tz?: string };
export type Trigger = {
  /** "manual": callable only - from buttons, other automations (sub-workflows), MCP or a test run. */
  type: "record_created" | "record_updated" | "record_matches" | "schedule" | "webhook" | "form_submitted" | "manual";
  /** form_submitted: a specific form view (any form on the table when empty). */
  formViewId?: string;
  tableId: string; watchFieldIds?: string[]; conditions?: ViewConfig["filters"]; schedule?: Schedule;
};
export type Action =
  | { type: "update_record"; values: Record<string, unknown> }
  | { type: "update_linked"; linkFieldId: string; values: Record<string, unknown> }
  | { type: "create_record"; tableId: string; values: Record<string, unknown>; linkFieldId?: string }
  | { type: "add_comment"; body: string }
  | { type: "ai_generate"; fieldId: string; prompt: string }
  | { type: "webhook"; url: string }
  /** In-app notification: @mentions the people (and anyone in the chosen person field) in a record comment → their My work. */
  | { type: "notify"; userIds: string[]; userFieldId?: string; message: string; email?: boolean; slack?: boolean }
  /** Find records in a table of this base matching conditions, and update each (≤ 200). */
  | { type: "find_update"; tableId: string; conditions: NonNullable<ViewConfig["filters"]>; values: Record<string, unknown> }
  /** Pause: the remaining steps run later for the same record (top level only). */
  | { type: "wait"; amount: number; unit: "minutes" | "hours" | "days" }
  /** Pause until a person approves (creators of the base, or the record's assignee in the approver field). */
  | { type: "request_approval"; message: string }
  | { type: "branch"; conditions: NonNullable<ViewConfig["filters"]>; then: Action[]; else: Action[] }
  /** Event-triggered agent work: queue a task for an AI agent (runs in the background, proposals need approval). */
  | { type: "assign_agent_task"; agentId: string; title: string; instructions?: string }
  /** Variables & transformations: evaluate a formula over the record's fields and earlier {$variables}. */
  | { type: "set_variable"; name: string; formula: string }
  /** Loop: run the nested steps once for each linked record (max 200), with that record as "this record". */
  | { type: "for_each"; linkFieldId: string; steps: Action[] }
  /** Parallel: run 2-4 branches at the same time; the step fails if any branch fails. */
  | { type: "parallel"; branches: Action[][] }
  /** Reusable sub-workflow: run another (callable) automation's steps on this record. */
  | { type: "run_subworkflow"; automationId: string };
const MAX_DEPTH = 3;
const ACTION_TYPES = ["update_record", "update_linked", "create_record", "add_comment", "ai_generate", "webhook", "branch", "notify", "find_update", "wait", "request_approval", "assign_agent_task", "set_variable", "for_each", "parallel", "run_subworkflow"];
const TRIGGER_TYPES = ["record_created", "record_updated", "record_matches", "schedule", "webhook", "form_submitted", "manual"];

export async function listAutomations(ctx: Ctx, baseId: string) {
  const { role } = await baseAccess(ctx, baseId);
  const rows = await db.select().from(baseAutomations).where(and(eq(baseAutomations.baseId, baseId), eq(baseAutomations.orgId, ctx.orgId), isNull(baseAutomations.archivedAt))).orderBy(baseAutomations.createdAt);
  // The webhook secret is only shown to people who can manage automations.
  return rows.map((r) => ({ ...r, webhookToken: role === "owner" || role === "creator" ? r.webhookToken : null }));
}

async function validate(baseId: string, trigger: Trigger, actions: Action[]) {
  const tables = await db.select({ id: baseTables.id }).from(baseTables).where(and(eq(baseTables.baseId, baseId), isNull(baseTables.archivedAt)));
  const ids = new Set(tables.map((t) => t.id));
  if (!TRIGGER_TYPES.includes(trigger?.type)) throw invalid("Choose a trigger.");
  if (!ids.has(trigger.tableId)) throw invalid("The trigger table must be in this base.");
  if (trigger.type === "schedule" && !["hour", "day", "week"].includes(trigger.schedule?.every ?? "")) throw invalid("Choose how often the schedule runs.");
  if (trigger.type === "form_submitted" && trigger.formViewId) {
    const [v] = await db.select({ id: baseViews.id }).from(baseViews).where(and(eq(baseViews.id, trigger.formViewId), eq(baseViews.tableId, trigger.tableId), eq(baseViews.type, "form"), isNull(baseViews.archivedAt))).limit(1);
    if (!v) throw invalid("Choose a form on the trigger table.");
  }
  const orgId = (await db.select({ o: baseTables.orgId }).from(baseTables).where(eq(baseTables.id, trigger.tableId)).limit(1))[0]?.o;
  let count = 0;
  const walk = (list: Action[], depth: number) => {
    if (!Array.isArray(list)) throw invalid("Steps are malformed.");
    if (depth > 3) throw invalid("Branches can be nested at most 3 deep.");
    for (const a of list) {
      if (++count > 25) throw invalid("Automations hold up to 25 steps.");
      if (!ACTION_TYPES.includes(a.type)) throw invalid("Unknown step.");
      if (a.type === "create_record" && !ids.has(a.tableId)) throw invalid("Records can only be created in tables of this base.");
      if (a.type === "add_comment" && !a.body?.trim()) throw invalid("Comment steps need text.");
      if (a.type === "ai_generate" && (!a.fieldId || !a.prompt?.trim())) throw invalid("AI steps need a field and a prompt.");
      if (a.type === "webhook" && !/^https:\/\//.test(a.url ?? "")) throw invalid("Webhook URLs must start with https://");
      if (a.type === "notify") { if (!a.message?.trim()) throw invalid("Notification steps need a message."); if (!(a.userIds?.length || a.userFieldId)) throw invalid("Choose who to notify."); if ((a.userIds?.length ?? 0) > 50) throw invalid("Notify at most 50 people per step."); notifyIds.push(...(a.userIds ?? [])); }
      if (a.type === "find_update") { if (!ids.has(a.tableId)) throw invalid("Find steps must search a table of this base."); if (!Object.keys(a.values ?? {}).length) throw invalid("Choose what to update on the found records."); }
      if (a.type === "assign_agent_task" && (!a.agentId || !a.title?.trim())) throw invalid("Choose an agent and give the task a title.");
      if (a.type === "set_variable") {
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(a.name ?? "")) throw invalid("Variable names use letters, numbers and _ (e.g. total_due).");
        if (!a.formula?.trim()) throw invalid("Give the variable a formula.");
        try { parse(a.formula.replace(VAR_REF, "{x}")); } catch (e) { throw invalid(`Variable formula: ${(e as Error).message}`); }
      }
      if (a.type === "for_each") { if (!a.linkFieldId) throw invalid("Choose the link field to loop over."); if (depth > 1) throw invalid("Loops can be nested at most two deep."); walk(a.steps, depth + 1); }
      if (a.type === "parallel") { if (!Array.isArray(a.branches) || a.branches.length < 2 || a.branches.length > 4) throw invalid("Parallel steps need 2-4 branches."); for (const b of a.branches) walk(b, depth + 1); }
      if (a.type === "run_subworkflow") { if (!a.automationId) throw invalid("Choose the sub-workflow to run."); subs.push(a.automationId); }
      if (a.type === "request_approval") { if (depth > 0) throw invalid("Approval steps can't go inside a branch, loop or parallel step."); if (!String(a.message ?? "").trim()) throw invalid("Describe what needs approving."); }
      if (a.type === "wait") { if (depth > 0) throw invalid("Wait steps can't go inside an if/else branch."); if (!(a.amount >= 1 && a.amount <= 365) || !["minutes", "hours", "days"].includes(a.unit)) throw invalid("Wait between 1 and 365 minutes, hours or days."); }
      if (a.type === "branch") { walk(a.then, depth + 1); walk(a.else, depth + 1); }
    }
  };
  const notifyIds: string[] = []; const subs: string[] = [];
  walk(actions, 0);
  if (subs.length) {
    const rows = await db.select({ id: baseAutomations.id, baseId: baseAutomations.baseId, trigger: baseAutomations.trigger }).from(baseAutomations).where(and(inArray(baseAutomations.id, subs), isNull(baseAutomations.archivedAt)));
    if (rows.length !== new Set(subs).size || rows.some((r) => r.baseId !== baseId || (r.trigger as { type?: string }).type !== "manual")) throw invalid("Sub-workflows must be callable automations (trigger: only when called) in this base.");
  }
  if (!count) throw invalid("Add at least one step.");
  if (notifyIds.length) {
    const ok = await db.select({ u: memberships.userId }).from(memberships).where(and(eq(memberships.orgId, orgId!), inArray(memberships.userId, [...new Set(notifyIds)])));
    if (ok.length !== new Set(notifyIds).size) throw invalid("Only members of this workspace can be notified.");
  }
}

export async function saveAutomation(ctx: Ctx, baseId: string, input: { id?: string; name: string; trigger: Trigger; actions: Action[]; isEnabled?: boolean }) {
  const a = await baseAccess(ctx, baseId); requireRole(a, "creator", "manage automations");
  if (!input.name?.trim()) throw invalid("Name the automation.");
  await validate(baseId, input.trigger, input.actions);
  const needsToken = input.trigger.type === "webhook";
  const values = { name: input.name.trim().slice(0, 120), trigger: input.trigger as unknown as Record<string, unknown>, actions: input.actions as unknown as Record<string, unknown>[], isEnabled: !!input.isEnabled, updatedAt: new Date() };
  if (input.id) {
    const [cur] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.id, input.id), eq(baseAutomations.baseId, baseId), eq(baseAutomations.orgId, ctx.orgId))).limit(1);
    if (!cur) throw notFound();
    // Saving makes the editor the run identity (they now vouch for the steps) and records a new immutable version.
    const [row] = await db.update(baseAutomations).set({ ...values, createdBy: ctx.userId, version: sql`${baseAutomations.version} + 1`, webhookToken: needsToken ? cur.webhookToken ?? randomBytes(24).toString("base64url") : null }).where(eq(baseAutomations.id, cur.id)).returning();
    await recordVersion(row, ctx.userId);
    await audit(db, ctx, "update_automation", "base_automations", row.id, { meta: { name: row.name, enabled: row.isEnabled, version: row.version } });
    return row;
  }
  const [row] = await db.insert(baseAutomations).values({ ...values, orgId: ctx.orgId, baseId, createdBy: ctx.userId, webhookToken: needsToken ? randomBytes(24).toString("base64url") : null }).returning();
  await recordVersion(row, ctx.userId);
  await audit(db, ctx, "create_automation", "base_automations", row.id, { meta: { name: row.name } });
  return row;
}

async function recordVersion(row: typeof baseAutomations.$inferSelect, userId: string) {
  await db.insert(automationVersions).values({ orgId: row.orgId, automationId: row.id, version: row.version, name: row.name, trigger: row.trigger, actions: row.actions, isEnabled: row.isEnabled, createdBy: userId }).onConflictDoNothing();
}

export async function automationHistory(ctx: Ctx, id: string) {
  const [row] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.id, id), eq(baseAutomations.orgId, ctx.orgId))).limit(1);
  if (!row) throw notFound();
  requireRole(await baseAccess(ctx, row.baseId), "creator", "see automation history");
  return db.select().from(automationVersions).where(eq(automationVersions.automationId, id)).orderBy(desc(automationVersions.version));
}

/** Restore an earlier definition as a new version (history is never rewritten). Restored automations start switched off. */
export async function restoreAutomationVersion(ctx: Ctx, id: string, version: number) {
  const [row] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.id, id), eq(baseAutomations.orgId, ctx.orgId))).limit(1);
  if (!row) throw notFound();
  const [v] = await db.select().from(automationVersions).where(and(eq(automationVersions.automationId, id), eq(automationVersions.version, version))).limit(1);
  if (!v) throw notFound("Version not found.");
  return saveAutomation(ctx, row.baseId, { id, name: v.name, trigger: v.trigger as unknown as Trigger, actions: v.actions as unknown as Action[], isEnabled: false });
}

export async function deleteAutomation(ctx: Ctx, id: string) {
  const [row] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.id, id), eq(baseAutomations.orgId, ctx.orgId))).limit(1);
  if (!row) throw notFound();
  requireRole(await baseAccess(ctx, row.baseId), "creator", "manage automations");
  await db.update(baseAutomations).set({ archivedAt: new Date(), webhookToken: null }).where(eq(baseAutomations.id, id));
  await audit(db, ctx, "delete_automation", "base_automations", id, { meta: { name: row.name } });
}

export async function automationRuns(ctx: Ctx, id: string) {
  const [row] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.id, id), eq(baseAutomations.orgId, ctx.orgId))).limit(1);
  if (!row) throw notFound();
  await baseAccess(ctx, row.baseId);
  return db.select().from(workflowRuns).where(and(eq(workflowRuns.orgId, ctx.orgId), like(workflowRuns.idempotencyKey, `auto:${id}:%`))).orderBy(desc(workflowRuns.startedAt)).limit(50);
}

// ───────── Execution ─────────
/*
 * Execution model
 *  - Identity: a run acts as the automation's creator, re-resolved at run time. If the creator was
 *    removed, suspended, disabled or is no longer a creator on the base, the run is BLOCKED (never run
 *    with stale or elevated rights). The run's role is the creator's live base role — not "owner".
 *  - Claiming: each run has a unique idempotency key. A run is claimed atomically (insert-or-reclaim),
 *    so concurrent workers never execute the same run twice. Crashed runs are reclaimed after a lease.
 *  - Checkpoints: every side-effecting step records completion; a retried run skips finished steps, so
 *    records, comments, emails and approvals are never duplicated by a partial failure.
 *  - Failures: transient errors leave the run `failed` (retryable) and make the outbox event retry with
 *    backoff, then dead-letter. Permission/validation errors fail permanently. Nothing is reported as
 *    success unless every step completed.
 */
/** Replace {Field name} tokens with the trigger record's plain-text values. */
const VAR_REF = /\{\$([A-Za-z0-9_]+)\}/g;
function fill(v: unknown, text: Record<string, string>, vars?: Map<string, unknown>): unknown {
  if (typeof v !== "string") return v;
  return v.replace(/\{([^{}]+)\}/g, (m, n: string) => {
    const k = n.trim();
    if (k.startsWith("$")) { const x = vars?.get(k.slice(1)); return x === undefined || x === null ? "" : String(x); }
    return text[k.toLowerCase()] ?? m;
  });
}
type Auto = typeof baseAutomations.$inferSelect;
type Snapshot = { values: Record<string, unknown>; text: Record<string, string>; fields: Awaited<ReturnType<typeof runView>>["fields"] };
type RunCtx = { ctx: Ctx; role: string };
const RUN_LEASE_MS = 10 * 60_000;

async function snapshot(rc: RunCtx, tableId: string, recordId: string, conditions?: ViewConfig["filters"]): Promise<Snapshot | null> {
  const v = await runView(rc.ctx, rc.role, tableId, conditions?.conditions?.length ? { filters: conditions } : {}, { recordIds: [recordId] });
  if (!v.rows.length) return null;
  const text: Record<string, string> = {};
  for (const f of v.fields) text[f.name.toLowerCase()] = cellText(f, v.rows[0].values[f.id]);
  return { values: v.rows[0].values, text, fields: v.fields };
}

/** Re-resolve and revalidate the identity an automation runs as. */
export async function automationIdentity(a: Pick<Auto, "createdBy" | "orgId" | "baseId" | "name">): Promise<RunCtx | { blocked: string }> {
  const owner = a.createdBy ? await contextForUser(a.createdBy, a.orgId) : null;
  if (!owner) return { blocked: "the automation's owner no longer has access to this workspace" };
  let role: string;
  try { role = (await baseAccess(owner, a.baseId)).role; } catch { return { blocked: "the automation's owner no longer has access to this base" }; }
  if (rank(role) < rank("creator")) return { blocked: "the automation's owner is no longer a creator on this base" };
  return { ctx: { ...owner, name: `Automation: ${a.name}`, via: "automation", baseScope: [a.baseId] }, role };
}

/** TEST-ONLY fault injection (ignored outside NODE_ENV=test): return true to make a step fail transiently. */
export const __automationTestHooks: { failStep: null | ((stepKey: string) => boolean) } = { failStep: null };

type Checkpoint = { done: Set<string>; save: () => Promise<void>; runKey?: string };
const noCheckpoint = (): Checkpoint => ({ done: new Set(), save: async () => {} });

/** Run (or, with dryRun, describe) the steps for one record. Returns a human-readable step log. */
async function executeSteps(rc: RunCtx, a: Auto, tableId: string, recordId: string, steps: Action[], depth: number, dryRun: boolean, log: string[], ck: Checkpoint = noCheckpoint(), path = "", vars: Map<string, unknown> = new Map(), stack: string[] = []) {
  const { ctx } = rc;
  const snap = await snapshot(rc, tableId, recordId);
  if (!snap) { log.push("record no longer exists — stopped"); return; }
  const fieldName = (id: string) => snap.fields.find((f) => f.id === id)?.name ?? id;
  const resolved = (vals: Record<string, unknown>) => Object.fromEntries(Object.entries(vals).map(([k, x]) => [k, fill(x, snap.text, vars)]));
  const describe = (vals: Record<string, unknown>, tid = tableId) => Object.entries(vals).map(([k, v]) => `${tid === tableId ? fieldName(k) : k} = ${JSON.stringify(v)}`).join(", ");
  for (const [idx, act] of steps.entries()) {
    const key = `${path}${idx}`;
    if (act.type === "branch") {
      // The branch decision is checkpointed so a retry follows the same path even if the record changed.
      const prior = ck.done.has(`${key}=then`) ? true : ck.done.has(`${key}=else`) ? false : null;
      const match = prior ?? !!(await snapshot(rc, tableId, recordId, act.conditions));
      if (prior === null && !dryRun) { ck.done.add(`${key}=${match ? "then" : "else"}`); await ck.save(); }
      log.push(`if conditions → ${match ? "then" : "else"}`);
      await executeSteps(rc, a, tableId, recordId, match ? act.then : act.else, depth, dryRun, log, ck, `${key}.${match ? "t" : "e"}.`, vars, stack);
      continue;
    }
    if (act.type === "set_variable") {
      // Pure: recomputed on every (re)run, so it isn't checkpointed.
      const varFields = [...vars.keys()].map((n) => ({ id: `var:${n}`, name: `$${n}` }));
      const ast = parse(toStoredFormula(act.formula, [...snap.fields.map((f) => ({ id: f.id, name: f.name })), ...varFields]));
      const value = evaluate(ast, (id) => (id.startsWith("var:") ? vars.get(id.slice(4)) : snap.values[id]) as never);
      vars.set(act.name, value);
      log.push(`set {$${act.name}} = ${JSON.stringify(value)}`);
      continue;
    }
    if (act.type === "for_each") {
      const [lf] = await db.select().from(baseFields).where(eq(baseFields.id, act.linkFieldId)).limit(1);
      const items = ((snap.values[act.linkFieldId] as { id: string }[] | null) ?? []).map((x) => x.id).slice(0, 200);
      log.push(`for each of ${items.length} linked record(s) via ${fieldName(act.linkFieldId)}`);
      const linked = (lf?.options as { linkedTableId?: string } | undefined)?.linkedTableId;
      if (!linked) continue;
      for (const item of items) await executeSteps(rc, a, linked, item, act.steps, depth, dryRun, log, ck, `${key}.i${item}.`, new Map(vars), stack);
      continue;
    }
    if (act.type === "parallel") {
      log.push(`in parallel: ${act.branches.length} branches`);
      const logs = act.branches.map(() => [] as string[]);
      const settled = await Promise.allSettled(act.branches.map((b, bi) => executeSteps(rc, a, tableId, recordId, b, depth, dryRun, logs[bi], ck, `${key}.p${bi}.`, new Map(vars), stack)));
      logs.forEach((l, bi) => log.push(...l.map((x) => `  [branch ${bi + 1}] ${x}`)));
      const failed = settled.find((s) => s.status === "rejected") as PromiseRejectedResult | undefined;
      if (failed) throw failed.reason;
      continue;
    }
    if (act.type === "run_subworkflow") {
      if (stack.includes(act.automationId) || act.automationId === a.id) throw new AppError("validation", "Sub-workflow cycle detected - a workflow can't call itself.");
      if (stack.length >= 3) throw new AppError("validation", "Sub-workflows can be nested at most three deep.");
      const [sub] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.id, act.automationId), eq(baseAutomations.baseId, a.baseId), isNull(baseAutomations.archivedAt))).limit(1);
      if (!sub) throw new AppError("not_found", "The sub-workflow no longer exists.");
      log.push(`run sub-workflow "${sub.name}" (v${sub.version})`);
      await executeSteps(rc, sub, tableId, recordId, sub.actions as unknown as Action[], depth, dryRun, log, ck, `${key}.s.`, vars, [...stack, a.id]);
      continue;
    }
    if (!dryRun && ck.done.has(key)) { log.push(`step ${key} already completed — skipped on retry`); continue; }
    if (!dryRun && process.env.NODE_ENV === "test" && __automationTestHooks.failStep?.(key)) throw new Error(`simulated transient failure at step ${key}`);
    if (act.type === "request_approval") {
      const rest = steps.slice(idx + 1);
      const message = String(fill(act.message, snap.text, vars));
      log.push(`waiting for approval: ${message}`);
      if (dryRun) continue;
      const [w] = await db.insert(automationWaits).values({ orgId: a.orgId, automationId: a.id, tableId, recordId, steps: rest as unknown[], depth, runAt: new Date("9999-01-01T00:00:00Z"), status: "awaiting_approval" }).returning();
      await fileApproval({ orgId: a.orgId, baseId: a.baseId, source: "automation", sourceId: a.id, requestedBy: a.createdBy, kind: "automation_step", payload: { waitId: w.id, recordId, remaining: rest.length }, summary: `${a.name}: ${message}`.slice(0, 500) });
      ck.done.add(key); await ck.save();
      return;
    }
    if (act.type === "wait") {
      const ms = act.amount * (act.unit === "minutes" ? 60_000 : act.unit === "hours" ? 3_600_000 : 86_400_000);
      const rest = steps.slice(idx + 1);
      log.push(`wait ${act.amount} ${act.unit}, then ${rest.length} more step(s)`);
      if (dryRun) continue;
      if (rest.length) await db.insert(automationWaits).values({ orgId: a.orgId, automationId: a.id, tableId, recordId, steps: rest as unknown[], depth, runAt: new Date(Date.now() + ms) });
      ck.done.add(key); await ck.save();
      return;
    }
    if (act.type === "update_record") {
      const vals = resolved(act.values);
      log.push(`update this record: ${describe(vals)}`);
      if (!dryRun) await updateRecord(ctx, recordId, vals, { automationDepth: depth + 1 });
    } else if (act.type === "update_linked") {
      const linked = ((snap.values[act.linkFieldId] as { id: string }[] | null) ?? []).map((x) => x.id).slice(0, 200);
      const vals = resolved(act.values);
      log.push(`update ${linked.length} linked record(s) via ${fieldName(act.linkFieldId)}: ${Object.keys(vals).length} field(s)`);
      if (!dryRun) for (const id of linked) await updateRecord(ctx, id, vals, { automationDepth: depth + 1 });
    } else if (act.type === "create_record") {
      const vals: Record<string, unknown> = resolved(act.values);
      if (act.linkFieldId) {
        const [lf] = await db.select().from(baseFields).where(eq(baseFields.id, act.linkFieldId)).limit(1);
        if (lf?.tableId === act.tableId && lf.type === "link" && lf.options?.linkedTableId === tableId) vals[act.linkFieldId] = [recordId];
      }
      log.push(`create a record${act.linkFieldId ? " linked to this one" : ""} with ${Object.keys(vals).length} value(s)`);
      // Normal permission checks apply (table create permission + field edit permissions) for the run's identity.
      if (!dryRun) { const [id] = await createRecords(ctx, act.tableId, [vals], { origin: "system", automationDepth: depth + 1 }); log.push(`  → created ${id}`); }
    } else if (act.type === "add_comment") {
      const body = String(fill(act.body, snap.text, vars));
      log.push(`comment: “${body.slice(0, 120)}”`);
      if (!dryRun) await addComment(ctx, recordId, body);
    } else if (act.type === "ai_generate") {
      const { aiConfigured, generateAiText } = await import("./ai");
      const prompt = String(fill(act.prompt, snap.text, vars));
      log.push(`AI: fill ${fieldName(act.fieldId)} from “${prompt.slice(0, 80)}”`);
      if (!dryRun) {
        if (!(await aiConfigured(ctx))) throw new AppError("blocked", "No AI provider is connected for this automation's owner.");
        await updateRecord(ctx, recordId, { [act.fieldId]: await generateAiText(prompt, ctx, "automation") }, { automationDepth: depth + 1 });
      }
    } else if (act.type === "notify") {
      const fromField = act.userFieldId ? ((snap.values[act.userFieldId] as unknown[] | null) ?? []).map((x) => (typeof x === "string" ? x : (x as { id?: string })?.id)).filter(Boolean) as string[] : [];
      const ids = [...new Set([...(act.userIds ?? []), ...fromField])].slice(0, 50);
      const people = ids.length ? await db.select({ id: users.id, name: users.name }).from(users).innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.orgId, ctx.orgId), isNull(memberships.disabledAt))).where(and(inArray(users.id, ids), isNull(users.disabledAt))) : [];
      const msg = String(fill(act.message, snap.text, vars));
      log.push(`notify ${people.map((p) => p.name).join(", ") || "nobody (no recipients on this record)"}: “${msg.slice(0, 100)}”`);
      if (!dryRun && people.length) await addComment(ctx, recordId, `${people.map((p) => `@[${p.name}](${p.id})`).join(" ")} ${msg}`);
      if (act.email && people.length) {
        const st = mailStatus();
        if (!st.enabled) log.push(`email not sent: ${st.reason}`);
        else if (!dryRun) {
          const emails = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, people.map((p) => p.id)));
          for (const u of emails) {
            // Idempotency key is stable per automation + record + recipient + step, so retries never re-send.
            try { await sendMail({ to: u.email, subject: `${a.name}: ${Object.values(snap.text)[0] ?? "update"}`, body: `${msg}\n\n— Sent by the “${a.name}” automation in Bang On OS.`, idempotencyKey: `notify:${a.id}:${recordId}:${u.id}:${key}:${ck.done.size}` }); log.push(`  emailed ${u.email}`); }
            catch (e) { log.push(`  email to ${u.email} failed: ${(e as Error).message}`); }
          }
        } else log.push(`email ${people.length} recipient(s)`);
      }
      if (act.slack) {
        const url = process.env.SLACK_WEBHOOK_URL;
        if (!url || !/^https:\/\/hooks\.slack\.com\//.test(url)) log.push("Slack not sent: SLACK_WEBHOOK_URL is not configured");
        else if (dryRun) log.push("post to Slack");
        else {
          const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: `${people.length ? `${people.map((p) => p.name).join(", ")}: ` : ""}${msg}` }), redirect: "error", signal: AbortSignal.timeout(10_000) }).catch((e) => ({ ok: false, status: String(e) } as const));
          log.push(r.ok ? "  posted to Slack" : `  Slack post failed (${r.status})`);
        }
      }
    } else if (act.type === "find_update") {
      const found = await runView(ctx, rc.role, act.tableId, act.conditions?.conditions?.length ? { filters: act.conditions } : {});
      const targets = found.rows.slice(0, 200);
      const vals = resolved(act.values);
      log.push(`find ${found.rows.length} record(s)${found.rows.length > 200 ? " (first 200)" : ""} and update each: ${Object.keys(vals).length} field(s)`);
      if (!dryRun) for (const r of targets) await updateRecord(ctx, r.id, vals, { automationDepth: depth + 1 });
    } else if (act.type === "assign_agent_task") {
      const title = String(fill(act.title, snap.text)).slice(0, 200);
      log.push(`assign agent task “${title}”`);
      if (!dryRun) {
        const { createTask } = await import("../agents/workforce");
        const task = await createTask(ctx, { agentId: act.agentId, title, instructions: `${String(fill(act.instructions ?? "", snap.text))}\n\nTriggered by automation “${a.name}” on record ${recordId}.`.trim(), trigger: "event", dedupeKey: `auto-task:${ck.runKey ?? a.id}:${recordId}:${key}` });
        log.push(`  → task ${task.id}`);
      }
    } else if (act.type === "webhook") {
      const body = { automation: a.name, recordId, fields: snap.text };
      log.push(`outbound POST to ${act.url} — queued for a creator's approval`);
      if (!dryRun) await fileApproval({ orgId: a.orgId, baseId: a.baseId, source: "automation", sourceId: a.id, requestedBy: a.createdBy, kind: "webhook", payload: { url: act.url, body }, summary: `${a.name}: POST record “${Object.values(snap.text)[0] ?? recordId}” to ${new URL(act.url).host}` });
    }
    if (!dryRun) { ck.done.add(key); await ck.save(); }
  }
}

/** Atomically claim a run: a fresh insert, or reclaim of a retryable failure / an expired lease. */
async function claimRun(a: Auto, key: string): Promise<{ checkpoint: string[] } | null> {
  const [fresh] = await db.insert(workflowRuns).values({ orgId: a.orgId, workflowKey: `auto:${a.id}`, ruleVersion: a.version ?? 1, eventId: null, idempotencyKey: key, status: "running", attempts: 1, result: { checkpoint: [] } })
    .onConflictDoNothing({ target: workflowRuns.idempotencyKey }).returning({ id: workflowRuns.id });
  if (fresh) return { checkpoint: [] };
  const [re] = await db.update(workflowRuns).set({ status: "running", attempts: sql`${workflowRuns.attempts} + 1`, startedAt: new Date(), finishedAt: null })
    .where(and(eq(workflowRuns.idempotencyKey, key), sql`((${workflowRuns.status} = 'failed' and coalesce(${workflowRuns.result} ->> 'retryable', 'true') = 'true')
      or (${workflowRuns.status} = 'running' and ${workflowRuns.startedAt} < ${new Date(Date.now() - RUN_LEASE_MS).toISOString()}::timestamptz))`)).returning({ result: workflowRuns.result });
  if (!re) return null;
  return { checkpoint: ((re.result as { checkpoint?: string[] } | null)?.checkpoint ?? []) };
}

const isPermanent = (e: unknown) => e instanceof AppError && ["forbidden", "validation", "not_found", "blocked"].includes(e.code);

export type RunOutcome = { id: string; status: "succeeded" | "skipped" | "blocked" | "failed" | "duplicate"; detail?: string; retryable?: boolean };

async function runOne(a: Auto, key: string, tableId: string, recordId: string, depth: number): Promise<RunOutcome> {
  const claim = await claimRun(a, key);
  if (!claim) return { id: a.id, status: "duplicate" };
  const ck: Checkpoint = { runKey: key, done: new Set(claim.checkpoint), save: async () => { await db.update(workflowRuns).set({ result: sql`coalesce(${workflowRuns.result}, '{}'::jsonb) || ${JSON.stringify({ checkpoint: [...ck.done] })}::jsonb` }).where(eq(workflowRuns.idempotencyKey, key)); } };
  const finish = async (status: RunOutcome["status"], result: Record<string, unknown>, err?: string, retryable = false): Promise<RunOutcome> => {
    await db.update(workflowRuns).set({ status, result: { ...result, checkpoint: [...ck.done], retryable }, lastError: err ?? null, finishedAt: new Date() }).where(eq(workflowRuns.idempotencyKey, key));
    await db.update(baseAutomations).set({ lastRunAt: new Date(), runCount: sql`${baseAutomations.runCount} + ${status === "succeeded" ? 1 : 0}`, failCount: sql`${baseAutomations.failCount} + ${status === "failed" || status === "blocked" ? 1 : 0}` }).where(eq(baseAutomations.id, a.id));
    return { id: a.id, status, detail: err ?? (result.reason as string | undefined), retryable };
  };
  if (depth >= MAX_DEPTH) return finish("skipped", { reason: "chain depth limit" });
  const ident = await automationIdentity(a);
  if ("blocked" in ident) return finish("blocked", { reason: ident.blocked }, `Blocked: ${ident.blocked}`);
  const t = a.trigger as unknown as Trigger;
  const log: string[] = [];
  try {
    if (!(await snapshot(ident, tableId, recordId, t.conditions))) return finish("skipped", { reason: "conditions not met" });
    await executeSteps(ident, a, tableId, recordId, a.actions as unknown as Action[], depth, false, log, ck);
    return finish("succeeded", { recordId, steps: log });
  } catch (err) {
    const permanent = isPermanent(err);
    return finish("failed", { recordId, steps: log }, String((err as Error)?.message ?? err).slice(0, 500), !permanent);
  }
}

type Ev = { id: string; orgId: string; type: string; entityId: string | null; payload: unknown; origin: string };
/**
 * Called by the outbox worker for record events. Throws when any run failed transiently so the event is
 * retried (succeeded runs are idempotent duplicates on retry; failed runs resume from their checkpoint).
 */
export async function runAutomationsForEvent(e: Ev) {
  if (e.type !== "record.created" && e.type !== "record.updated") return [];
  const p = (e.payload ?? {}) as { tableId?: string; baseId?: string; changed?: string[]; depth?: number; viaAutomation?: string };
  if (!p.baseId || !p.tableId || !e.entityId) return [];
  const autos = await db.select().from(baseAutomations).where(and(eq(baseAutomations.baseId, p.baseId), eq(baseAutomations.orgId, e.orgId), eq(baseAutomations.isEnabled, true), isNull(baseAutomations.archivedAt)));
  const out: RunOutcome[] = [];
  for (const a of autos) {
    const t = a.trigger as unknown as Trigger;
    if (t.tableId !== p.tableId || t.type === "schedule" || t.type === "webhook" || t.type === "manual") continue;
    if (t.type === "form_submitted" && (e.type !== "record.created" || !(p as { formViewId?: string }).formViewId || (t.formViewId && t.formViewId !== (p as { formViewId?: string }).formViewId))) continue;
    if (t.type === "record_created" && e.type !== "record.created") continue;
    if (t.type === "record_updated" && (e.type !== "record.updated" || (t.watchFieldIds?.length && !t.watchFieldIds.some((f) => p.changed?.includes(f))))) continue;
    out.push(await runOne(a, `auto:${a.id}:${e.id}`, p.tableId, e.entityId, p.depth ?? 0));
  }
  const transient = out.filter((r) => r.status === "failed" && r.retryable);
  if (transient.length) throw new Error(`${transient.length} automation run(s) failed and will be retried: ${transient.map((r) => r.detail).join("; ").slice(0, 400)}`);
  return out;
}

// ───────── Schedules (timezone- and DST-aware) ─────────
/** Local calendar parts for an instant in an IANA timezone. */
export function localParts(now: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(now).map((p) => [p.type, p.value]));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24, weekday };
}
const validTz = (tz: string | undefined) => { try { if (!tz) return false; new Intl.DateTimeFormat("en-GB", { timeZone: tz }); return true; } catch { return false; } };

/**
 * Which period (if any) a schedule is due for at `now`. Daily/weekly schedules run once per LOCAL date at
 * the first worker tick at or after the configured local hour — so a skipped (spring-forward) hour still
 * runs, and a repeated (fall-back) hour runs once. Precision = the job runner's interval.
 */
export function duePeriod(s: Schedule, now: Date, timeZone: string): string | null {
  const l = localParts(now, timeZone);
  if (s.every === "hour") return `${l.date}T${String(l.hour).padStart(2, "0")}`;
  if (l.hour < (s.hour ?? 6)) return null;
  if (s.every === "week") return l.weekday === (s.weekday ?? 1) ? `${l.date}-w` : null;
  return l.date;
}

/** Job runner: run due scheduled automations over their matching records (≤ 200 per run). */
export async function runScheduledAutomations(now = new Date()) {
  const autos = await db.select({ a: baseAutomations, tz: organisations.timezone }).from(baseAutomations).innerJoin(organisations, eq(organisations.id, baseAutomations.orgId))
    .where(and(eq(baseAutomations.isEnabled, true), isNull(baseAutomations.archivedAt), sql`${baseAutomations.trigger} ->> 'type' = 'schedule'`));
  const results: { id: string; records: number; blocked?: string }[] = [];
  for (const { a, tz } of autos) {
    const s = (a.trigger as unknown as Trigger).schedule!;
    const zone = validTz(s.tz) ? s.tz! : validTz(tz) ? tz : "UTC";
    const period = duePeriod(s, now, zone);
    if (!period) continue;
    const ident = await automationIdentity(a);
    if ("blocked" in ident) { results.push({ id: a.id, records: 0, blocked: ident.blocked }); continue; }
    const t = a.trigger as unknown as Trigger;
    const v = await runView(ident.ctx, ident.role, t.tableId, t.conditions?.conditions?.length ? { filters: t.conditions } : {}, {});
    let n = 0;
    for (const r of v.rows.slice(0, 200)) { const res = await runOne(a, `auto:${a.id}:sched:${period}:${r.id}`, t.tableId, r.id, 0); if (res.status !== "duplicate") n++; }
    await db.update(baseAutomations).set({ lastScheduledAt: now }).where(eq(baseAutomations.id, a.id));
    results.push({ id: a.id, records: n });
  }
  return results;
}

/** Inbound webhook: create a record from a JSON object (keys = field names), then run the steps on it. */
export async function receiveWebhook(token: string, body: unknown, deliveryId?: string | null) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw notFound();
  const [a] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.webhookToken, token), isNull(baseAutomations.archivedAt))).limit(1);
  if (!a || !a.isEnabled) throw notFound("No active automation for this URL.");
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid("Send a JSON object whose keys are field names.");
  if (JSON.stringify(body).length > 256_000) throw invalid("The payload is too large (256 KB maximum).");
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(workflowRuns).where(and(eq(workflowRuns.workflowKey, `auto:${a.id}`), gt(workflowRuns.startedAt, new Date(Date.now() - 60_000))));
  if (n >= 60) throw invalid("Rate limit: at most 60 webhook calls per minute.");
  const ident = await automationIdentity(a);
  if ("blocked" in ident) throw new AppError("blocked", `This automation can't run: ${ident.blocked}.`);
  // Replay protection: a sender-supplied delivery id is processed once.
  const delivery = deliveryId && /^[A-Za-z0-9._:-]{6,120}$/.test(deliveryId) ? deliveryId : null;
  if (delivery) {
    const [seen] = await db.select({ result: workflowRuns.result }).from(workflowRuns).where(eq(workflowRuns.idempotencyKey, `auto:${a.id}:delivery:${delivery}`)).limit(1);
    if (seen) return { recordId: (seen.result as { recordId?: string } | null)?.recordId ?? "", status: "duplicate" as const };
  }
  const t = a.trigger as unknown as Trigger;
  const fields = await db.select().from(baseFields).where(and(eq(baseFields.tableId, t.tableId), isNull(baseFields.archivedAt)));
  const values: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    const f = fields.find((x) => x.name.toLowerCase() === k.toLowerCase());
    if (f && !["link", "user", "attachment", "lookup", "rollup", "count", "formula", "autonumber", "button"].includes(f.type)) values[f.id] = v;
  }
  const [recordId] = await createRecords({ ...ident.ctx, name: `Webhook: ${a.name}` }, t.tableId, [values], { origin: "system", automationDepth: 1 });
  if (delivery) await db.insert(workflowRuns).values({ orgId: a.orgId, workflowKey: `auto:${a.id}:delivery`, ruleVersion: a.version ?? 1, eventId: null, idempotencyKey: `auto:${a.id}:delivery:${delivery}`, status: "succeeded", attempts: 1, result: { recordId }, finishedAt: new Date() }).onConflictDoNothing();
  const res = await runOne(a, `auto:${a.id}:hook:${recordId}`, t.tableId, recordId, 0);
  return { recordId, status: res.status };
}

/** Dry run: what the steps would do for a record — nothing is written, nothing is sent. Reads as the caller. */
export async function previewAutomation(ctx: Ctx, baseId: string, input: { trigger: Trigger; actions: Action[]; name?: string }, recordId: string) {
  const access = await baseAccess(ctx, baseId);
  requireRole(access, "creator", "test automations");
  await validate(baseId, input.trigger, input.actions);
  const fake = { id: "preview", orgId: ctx.orgId, baseId, name: input.name ?? "Preview", createdBy: ctx.userId, trigger: input.trigger, actions: input.actions } as unknown as Auto;
  const rc: RunCtx = { ctx, role: access.role };
  const log: string[] = [];
  const matches = !!(await snapshot(rc, input.trigger.tableId, recordId, input.trigger.conditions));
  if (!matches) return { matches, steps: ["this record doesn't meet the trigger conditions — nothing would run"] };
  await executeSteps(rc, fake, input.trigger.tableId, recordId, input.actions, 0, true, log);
  return { matches, steps: log };
}

/**
 * Run one automation's steps for one record on demand (button fields). The caller must be able to edit
 * records in the automation's table; steps run as the automation's (revalidated) owner, once per click.
 */
export async function runAutomationForRecord(ctx: Ctx, automationId: string, recordId: string, clickId: string = String(Date.now())) {
  const [a] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.id, automationId), eq(baseAutomations.orgId, ctx.orgId), isNull(baseAutomations.archivedAt))).limit(1);
  if (!a) throw notFound("Automation not found.");
  if (!a.isEnabled) throw invalid("That automation is turned off.");
  const t = a.trigger as unknown as Trigger;
  const [table] = await db.select().from(baseTables).where(eq(baseTables.id, t.tableId)).limit(1);
  if (!table || table.baseId !== a.baseId) throw notFound("Automation not found.");
  requireRole(await baseAccess(ctx, a.baseId), table.permissions?.edit ?? "editor", "run automations on this table");
  const res = await runOne(a, `auto:${a.id}:button:${recordId}:${clickId.slice(0, 64)}`, t.tableId, recordId, 0);
  await audit(db, ctx, "run_automation", "base_automations", a.id, { meta: { recordId, status: res.status } });
  return res;
}

/** Job runner: resume automations paused by a wait step (≤ 100 per run). Each wait runs once; crashed claims are recovered. */
export async function runDueWaits(now = new Date()) {
  // Recover waits whose worker died mid-run (lease expired).
  await db.update(automationWaits).set({ status: "waiting" }).where(and(eq(automationWaits.status, "running"), lte(automationWaits.claimedAt, new Date(now.getTime() - RUN_LEASE_MS))));
  const due = await db.select().from(automationWaits).where(and(eq(automationWaits.status, "waiting"), lte(automationWaits.runAt, now))).limit(100);
  let done = 0, failed = 0, cancelled = 0;
  for (const w of due) {
    const [claimed] = await db.update(automationWaits).set({ status: "running", claimedAt: new Date(), attempts: sql`${automationWaits.attempts} + 1` }).where(and(eq(automationWaits.id, w.id), eq(automationWaits.status, "waiting"))).returning();
    if (!claimed) continue;
    const [a] = await db.select().from(baseAutomations).where(eq(baseAutomations.id, w.automationId)).limit(1);
    if (!a || !a.isEnabled || a.archivedAt) { await db.update(automationWaits).set({ status: "cancelled", finishedAt: new Date(), error: !a?.isEnabled ? "automation turned off" : "automation unavailable" }).where(eq(automationWaits.id, w.id)); cancelled++; continue; }
    const ident = await automationIdentity(a);
    if ("blocked" in ident) { await db.update(automationWaits).set({ status: "cancelled", finishedAt: new Date(), error: `blocked: ${ident.blocked}` }).where(eq(automationWaits.id, w.id)); cancelled++; continue; }
    const key = `auto:${a.id}:wait:${w.id}`;
    const claim = await claimRun(a, key);
    if (!claim) { await db.update(automationWaits).set({ status: "done", finishedAt: new Date() }).where(eq(automationWaits.id, w.id)); continue; }
    const ck: Checkpoint = { done: new Set(claim.checkpoint), save: async () => { await db.update(workflowRuns).set({ result: { checkpoint: [...ck.done] } }).where(eq(workflowRuns.idempotencyKey, key)); } };
    const log: string[] = ["resumed after wait"];
    try {
      await executeSteps(ident, a, w.tableId, w.recordId, w.steps as Action[], w.depth, false, log, ck);
      await db.update(automationWaits).set({ status: "done", finishedAt: new Date() }).where(eq(automationWaits.id, w.id));
      await db.update(workflowRuns).set({ status: "succeeded", result: { recordId: w.recordId, steps: log, checkpoint: [...ck.done] }, finishedAt: new Date() }).where(eq(workflowRuns.idempotencyKey, key));
      done++;
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 500);
      const retry = !isPermanent(e) && (claimed.attempts ?? 1) < 5;
      await db.update(automationWaits).set(retry ? { status: "waiting", runAt: new Date(now.getTime() + 60_000 * 2 ** (claimed.attempts ?? 1)), error: msg } : { status: "failed", finishedAt: new Date(), error: msg }).where(eq(automationWaits.id, w.id));
      await db.update(workflowRuns).set({ status: "failed", result: { recordId: w.recordId, steps: log, checkpoint: [...ck.done], retryable: retry }, lastError: msg, finishedAt: new Date() }).where(eq(workflowRuns.idempotencyKey, key));
      failed++;
    }
  }
  return { due: due.length, done, failed, cancelled };
}
