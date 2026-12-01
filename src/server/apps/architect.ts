/**
 * AI System Architect — creation, inspection, incremental change, repair, rollback and acceptance.
 *
 *  - Recoverable runs: every step a run performs is journalled in architect_runs. If a step fails (or the
 *    worker crashes — see recoverStaleRuns) the journal is replayed backwards to compensate, so failed
 *    creation never leaves orphaned bases, automations or half-configured apps.
 *  - Patches: small, typed operations against an EXISTING system (add table/field, rename field, add
 *    page/component/automation, set field rules). They are validated against the live structure before
 *    anything changes, previewed with their impact, applied with the journal, and can be rolled back.
 *    App changes land in the DRAFT; publishing remains a separate, deliberate step.
 *  - No destructive operations: patches never delete data; rollbacks archive what they created and
 *    restore what they renamed.
 *  - Acceptance checks run against the real system after creation/patching: every page component loads
 *    its data, every binding resolves, every automation validates on a sample record.
 *  - Generated automations are always created switched OFF; outbound steps still require approval.
 */
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { apps, architectRuns, baseAutomations, baseFields, baseTables, baseViews, bases } from "@/db/schema";
import { FIELD_TYPES, type FieldType } from "@/lib/platform/fields";
import { newId, type AppConfig, type Component, type Page } from "@/lib/apps/types";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { AppError, invalid, notFound } from "../errors";
import { baseAccess, requireRole } from "../platform/access";

type Journal = { op: string; ref: Record<string, unknown> }[];

// ───────── Runs and compensation ─────────
async function startRun(ctx: Ctx, kind: "create_system" | "patch", input: { appId?: string; baseId?: string; request?: string; plan: Record<string, unknown> }) {
  const [r] = await db.insert(architectRuns).values({ orgId: ctx.orgId, userId: ctx.userId, kind, appId: input.appId ?? null, baseId: input.baseId ?? null, request: input.request?.slice(0, 4000) ?? null, plan: input.plan }).returning();
  return r;
}
async function journal(runId: string, op: string, ref: Record<string, unknown>) {
  await db.update(architectRuns).set({ journal: sql`${architectRuns.journal} || ${JSON.stringify([{ op, ref }])}::jsonb`, heartbeatAt: new Date() }).where(eq(architectRuns.id, runId));
}
async function finishRun(runId: string, status: string, extra: Partial<typeof architectRuns.$inferInsert> = {}) {
  await db.update(architectRuns).set({ status, finishedAt: new Date(), heartbeatAt: new Date(), ...extra }).where(eq(architectRuns.id, runId));
}

/** Undo journal entries newest-first. Archives created resources, restores renamed/changed ones. Data is never deleted. */
async function compensate(ctx: Ctx, j: Journal) {
  const errors: string[] = [];
  const S = await import("../platform/schema");
  for (const e of [...j].reverse()) {
    try {
      const r = e.ref as Record<string, string>;
      if (e.op === "create_base") await db.update(bases).set({ archivedAt: new Date() }).where(and(eq(bases.id, r.baseId), eq(bases.orgId, ctx.orgId)));
      else if (e.op === "create_table") await db.update(baseTables).set({ archivedAt: new Date() }).where(and(eq(baseTables.id, r.tableId), eq(baseTables.orgId, ctx.orgId)));
      else if (e.op === "create_field") await S.archiveField(ctx, r.fieldId).catch(async () => { await db.update(baseFields).set({ archivedAt: new Date() }).where(and(eq(baseFields.id, r.fieldId), eq(baseFields.orgId, ctx.orgId))); });
      else if (e.op === "update_field") await db.update(baseFields).set({ name: String(r.name), options: e.ref.options as never }).where(and(eq(baseFields.id, r.fieldId), eq(baseFields.orgId, ctx.orgId)));
      else if (e.op === "create_automation") await db.update(baseAutomations).set({ archivedAt: new Date(), isEnabled: false, webhookToken: null }).where(and(eq(baseAutomations.id, r.automationId), eq(baseAutomations.orgId, ctx.orgId)));
      else if (e.op === "create_app") await db.update(apps).set({ archivedAt: new Date() }).where(and(eq(apps.id, r.appId), eq(apps.orgId, ctx.orgId)));
      else if (e.op === "app_draft") await db.update(apps).set({ draft: e.ref.previous as never, draftRevision: sql`${apps.draftRevision} + 1`, updatedAt: new Date() }).where(and(eq(apps.id, r.appId), eq(apps.orgId, ctx.orgId)));
    } catch (err) { errors.push(`${e.op}: ${(err as Error).message}`); }
  }
  return errors;
}

/** Job runner: compensate runs whose worker died mid-way (no heartbeat for 15 minutes). */
export async function recoverStaleRuns(now = new Date()) {
  const stale = await db.select().from(architectRuns).where(and(eq(architectRuns.status, "running"), lt(architectRuns.heartbeatAt, new Date(now.getTime() - 15 * 60_000)))).limit(20);
  for (const r of stale) {
    const { contextForUser } = await import("../auth/sessions");
    const ctx = await contextForUser(r.userId, r.orgId);
    const errs = ctx ? await compensate(ctx, r.journal) : ["owner unavailable"];
    await finishRun(r.id, "failed", { error: `Interrupted; compensated automatically.${errs.length ? ` Issues: ${errs.join("; ")}` : ""}`.slice(0, 1000) });
  }
  return { recovered: stale.length };
}

// ───────── Recoverable system creation ─────────
/** Create base + automations (off unless a template enables them) + app (+ publish) as one recoverable run. */
export async function createSystemRun(ctx: Ctx, base: import("../platform/spec").BaseSpec, app: import("./templates").AppSpec, opts: { templateKey?: string; publish?: boolean; request?: string } = {}) {
  const run = await startRun(ctx, "create_system", { request: opts.request, plan: { base: base.name, app: app.name, templateKey: opts.templateKey ?? null } });
  try {
    const { createBaseFromSpec } = await import("../platform/spec");
    const b = await createBaseFromSpec(ctx, base);
    await journal(run.id, "create_base", { baseId: b.baseId });
    const { createAutomationsForApp, resolveAppSpec } = await import("./templates");
    const autoIds = await createAutomationsForApp(ctx, b.baseId, app.automations, (id) => journal(run.id, "create_automation", { automationId: id }));
    const config = await resolveAppSpec(b.baseId, app, autoIds);
    const { createApp, publishApp } = await import("./apps");
    const row = await createApp(ctx, { baseId: b.baseId, name: app.name, audience: app.audience ?? "workspace", config, description: app.description, templateKey: opts.templateKey, icon: base.icon, color: base.color });
    await journal(run.id, "create_app", { appId: row.id });
    if (opts.publish !== false) await publishApp(ctx, row.id, "Initial version");
    const acceptance = await runAcceptance(ctx, row.id);
    await finishRun(run.id, "succeeded", { appId: row.id, baseId: b.baseId, acceptance });
    return { baseId: b.baseId, appId: row.id, slug: row.slug, runId: run.id, acceptance };
  } catch (e) {
    const [cur] = await db.select().from(architectRuns).where(eq(architectRuns.id, run.id));
    const errs = await compensate(ctx, cur.journal);
    await finishRun(run.id, "failed", { error: `${(e as Error).message}${errs.length ? ` (cleanup issues: ${errs.join("; ")})` : ""}`.slice(0, 1000) });
    throw e;
  }
}

// ───────── Deep validation and inspection ─────────
type Problem = { severity: "error" | "warning"; where: string; message: string; repair?: PatchOp };

/** Every table/field/page/automation reference in an app config, checked against the live base. */
export async function bindingProblems(baseId: string, config: AppConfig): Promise<Problem[]> {
  const tables = await db.select().from(baseTables).where(and(eq(baseTables.baseId, baseId), isNull(baseTables.archivedAt)));
  const tIds = new Set(tables.map((t) => t.id));
  const fields = tables.length ? await db.select().from(baseFields).where(and(sql`${baseFields.tableId} = ANY(${`{${tables.map((t) => t.id).join(",")}}`}::uuid[])`, isNull(baseFields.archivedAt))) : [];
  const fIds = new Map(fields.map((f) => [f.id, f]));
  const autos = await db.select({ id: baseAutomations.id }).from(baseAutomations).where(and(eq(baseAutomations.baseId, baseId), isNull(baseAutomations.archivedAt)));
  const aIds = new Set(autos.map((a) => a.id));
  const formViews = tables.length ? await db.select({ id: baseViews.id }).from(baseViews).where(and(sql`${baseViews.tableId} = ANY(${`{${tables.map((t) => t.id).join(",")}}`}::uuid[])`, eq(baseViews.type, "form"), isNull(baseViews.archivedAt))) : [];
  const fvIds = new Set(formViews.map((v) => v.id));
  const pageIds = new Set(config.pages.map((p) => p.id));
  const out: Problem[] = [];
  const field = (where: string, id: string | undefined, tableId?: string, comp?: { pageId: string; componentId: string }) => {
    if (!id) return;
    const f = fIds.get(id);
    if (!f) out.push({ severity: "error", where, message: "refers to a field that no longer exists", repair: comp ? { op: "remove_component", pageId: comp.pageId, componentId: comp.componentId } : undefined });
    else if (tableId && f.tableId !== tableId && f.type !== "link") out.push({ severity: "warning", where, message: `uses field “${f.name}” from another table` });
  };
  for (const p of config.pages) {
    if (p.tableId && !tIds.has(p.tableId)) out.push({ severity: "error", where: `page “${p.title}”`, message: "is bound to a missing table" });
    if (p.parentId && !pageIds.has(p.parentId)) out.push({ severity: "warning", where: `page “${p.title}”`, message: "has a missing parent page" });
    for (const c of p.components) {
      const where = `page “${p.title}” → ${c.type}${c.props.title ? ` “${c.props.title}”` : ""}`;
      const ref = { pageId: p.id, componentId: c.id };
      const t = c.props.data?.tableId;
      if (t && !tIds.has(t)) { out.push({ severity: "error", where, message: "is bound to a missing table", repair: { op: "remove_component", ...ref } }); continue; }
      for (const k of ["fieldId", "groupFieldId", "titleFieldId", "subtitleFieldId", "dateFieldId", "imageFieldId"] as const) field(where, c.props[k], t, ref);
      for (const id of c.props.fieldIds ?? []) field(where, id, t, ref);
      if (c.props.formViewId && !fvIds.has(c.props.formViewId)) out.push({ severity: "error", where, message: "uses a form that no longer exists in this base", repair: { op: "remove_component", ...ref } });
      if (c.props.detailPageId && !pageIds.has(c.props.detailPageId)) out.push({ severity: "warning", where, message: "opens a missing detail page" });
      const a = c.props.action;
      if (a?.kind === "navigate" && a.pageId && !pageIds.has(a.pageId)) out.push({ severity: "error", where, message: "navigates to a missing page", repair: { op: "remove_component", ...ref } });
      if (a?.kind === "run_automation" && a.automationId && !aIds.has(a.automationId)) out.push({ severity: "error", where, message: "runs a missing automation", repair: { op: "remove_component", ...ref } });
      if ((a?.kind === "create_record" || a?.kind === "update_record") && a.tableId && !tIds.has(a.tableId)) out.push({ severity: "error", where, message: "writes to a missing table", repair: { op: "remove_component", ...ref } });
    }
  }
  if (config.portal && (!tIds.has(config.portal.tableId) || !fIds.has(config.portal.emailFieldId))) out.push({ severity: "error", where: "portal scope", message: "uses a missing table or email field" });
  return out;
}

/** Inspect an existing system: broken bindings, failing automations, empty pages, tables without a primary field. */
export async function inspectSystem(ctx: Ctx, appId: string) {
  const { appForEdit } = await import("./apps");
  const { app } = await appForEdit(ctx, appId);
  const config = app.draft as unknown as AppConfig;
  const problems = await bindingProblems(app.baseId, config);
  for (const p of config.pages) if (!p.components.length) problems.push({ severity: "warning", where: `page “${p.title}”`, message: "has no components" });
  const tables = await db.select().from(baseTables).where(and(eq(baseTables.baseId, app.baseId), isNull(baseTables.archivedAt)));
  for (const t of tables) if (!t.primaryFieldId) problems.push({ severity: "warning", where: `table “${t.name}”`, message: "has no primary field" });
  const autos = await db.select().from(baseAutomations).where(and(eq(baseAutomations.baseId, app.baseId), isNull(baseAutomations.archivedAt)));
  for (const a of autos) if (a.failCount > 0 && a.failCount >= a.runCount) problems.push({ severity: "warning", where: `automation “${a.name}”`, message: `has failed ${a.failCount} time(s) and never succeeded since — check its run log` });
  return { appId, baseId: app.baseId, problems, repairs: problems.flatMap((p) => (p.repair ? [p.repair] : [])) };
}

// ───────── Patches ─────────
const S = z.string().min(1).max(120);
const FieldSpec = z.object({ name: S, type: z.enum(FIELD_TYPES as unknown as [string, ...string[]]), choices: z.array(z.string().max(100)).max(50).optional(), linkTo: z.string().max(120).optional() });
export const PatchOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add_table"), name: S, fields: z.array(FieldSpec).min(1).max(40) }),
  z.object({ op: z.literal("add_field"), table: S, field: FieldSpec }),
  z.object({ op: z.literal("rename_field"), table: S, field: S, newName: S }),
  z.object({ op: z.literal("set_field_rules"), table: S, field: S, required: z.boolean().optional(), unique: z.boolean().optional() }),
  z.object({ op: z.literal("add_page"), title: S, kind: z.enum(["dashboard", "detail"]).default("dashboard"), table: z.string().max(120).optional() }),
  z.object({ op: z.literal("add_component"), page: S, type: z.enum(["heading", "text", "kpi", "chart", "table", "kanban", "calendar", "gallery", "form", "record", "progress"]), title: z.string().max(120).default(""), table: z.string().max(120).optional(), fields: z.array(z.string().max(120)).max(20).optional(), groupBy: z.string().max(120).optional(), aggregate: z.enum(["count", "sum", "avg", "min", "max"]).optional(), valueField: z.string().max(120).optional(), width: z.number().int().min(1).max(12).default(12) }),
  z.object({ op: z.literal("add_automation"), name: S, table: S, when: z.enum(["record_created", "record_updated"]), comment: z.string().max(500) }),
  z.object({ op: z.literal("remove_component"), pageId: z.string(), componentId: z.string() }),
]);
export type PatchOp = z.infer<typeof PatchOpSchema>;

type Live = { tables: { id: string; name: string }[]; fields: { id: string; tableId: string; name: string; type: string; options: Record<string, unknown> }[]; config: AppConfig };
async function live(ctx: Ctx, appId: string): Promise<{ app: typeof apps.$inferSelect; L: Live }> {
  const { appForEdit } = await import("./apps");
  const { app } = await appForEdit(ctx, appId);
  const tables = await db.select({ id: baseTables.id, name: baseTables.name }).from(baseTables).where(and(eq(baseTables.baseId, app.baseId), isNull(baseTables.archivedAt)));
  const fields = tables.length ? (await db.select().from(baseFields).where(and(sql`${baseFields.tableId} = ANY(${`{${tables.map((t) => t.id).join(",")}}`}::uuid[])`, isNull(baseFields.archivedAt)))).map((f) => ({ id: f.id, tableId: f.tableId, name: f.name, type: f.type, options: f.options as Record<string, unknown> })) : [];
  return { app, L: { tables, fields, config: structuredClone(app.draft as unknown as AppConfig) } };
}
const ci = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Static validation against the live structure, simulating earlier ops in the same patch. */
export function validatePatch(L: Live, ops: PatchOp[]): string[] {
  const problems: string[] = [];
  const tables = L.tables.map((t) => t.name); const fields = new Map(L.tables.map((t) => [t.name.toLowerCase(), L.fields.filter((f) => f.tableId === t.id).map((f) => f.name)]));
  const pages = L.config.pages.map((p) => p.title);
  const hasTable = (n?: string) => !!n && tables.some((t) => ci(t, n));
  const hasField = (t: string, f: string) => (fields.get(t.toLowerCase()) ?? []).some((x) => ci(x, f));
  ops.forEach((o, i) => {
    const at = `Step ${i + 1} (${o.op})`;
    if (o.op === "add_table") { if (hasTable(o.name)) problems.push(`${at}: a table called “${o.name}” already exists.`); else { tables.push(o.name); fields.set(o.name.toLowerCase(), o.fields.map((f) => f.name)); } for (const f of o.fields) if (f.type === "link" && !hasTable(f.linkTo)) problems.push(`${at}: link “${f.name}” points to unknown table “${f.linkTo}”.`); }
    else if (o.op === "add_field") { if (!hasTable(o.table)) problems.push(`${at}: unknown table “${o.table}”.`); else if (hasField(o.table, o.field.name)) problems.push(`${at}: “${o.table}.${o.field.name}” already exists.`); else { fields.get(o.table.toLowerCase())!.push(o.field.name); if (o.field.type === "link" && !hasTable(o.field.linkTo)) problems.push(`${at}: link points to unknown table “${o.field.linkTo}”.`); if (["lookup", "rollup", "count", "formula", "button", "aiText"].includes(o.field.type)) problems.push(`${at}: ${o.field.type} fields need configuration a patch can't express yet — add them in the field editor.`); } }
    else if (o.op === "rename_field" || o.op === "set_field_rules") { if (!hasTable(o.table) || !hasField(o.table, o.field)) problems.push(`${at}: unknown field “${o.table}.${o.field}”.`); else if (o.op === "rename_field") { if (hasField(o.table, o.newName)) problems.push(`${at}: “${o.newName}” already exists.`); else { const l = fields.get(o.table.toLowerCase())!; l[l.findIndex((x) => ci(x, o.field))] = o.newName; } } }
    else if (o.op === "add_page") { if (pages.some((p) => ci(p, o.title))) problems.push(`${at}: a page called “${o.title}” already exists.`); else pages.push(o.title); if (o.kind === "detail" && !hasTable(o.table)) problems.push(`${at}: detail pages need a table.`); }
    else if (o.op === "add_component") {
      if (!pages.some((p) => ci(p, o.page))) problems.push(`${at}: unknown page “${o.page}”.`);
      if (!["heading", "text"].includes(o.type) && !hasTable(o.table)) problems.push(`${at}: unknown table “${o.table ?? ""}”.`);
      for (const f of [...(o.fields ?? []), ...(o.groupBy ? [o.groupBy] : []), ...(o.valueField ? [o.valueField] : [])]) if (o.table && hasTable(o.table) && !hasField(o.table, f)) problems.push(`${at}: unknown field “${o.table}.${f}”.`);
      if (o.aggregate && o.aggregate !== "count" && !o.valueField) problems.push(`${at}: ${o.aggregate} needs a value field.`);
    }
    else if (o.op === "add_automation") { if (!hasTable(o.table)) problems.push(`${at}: unknown table “${o.table}”.`); }
    else if (o.op === "remove_component") { if (!L.config.pages.some((p) => p.id === o.pageId && p.components.some((c) => c.id === o.componentId))) problems.push(`${at}: that component no longer exists.`); }
  });
  return problems;
}

/** What a patch would change — shown for approval before anything is applied. */
export async function previewPatch(ctx: Ctx, appId: string, ops: PatchOp[]) {
  const { app, L } = await live(ctx, appId);
  requireRole(await baseAccess(ctx, app.baseId), "creator", "change this system");
  const problems = validatePatch(L, ops);
  const impact: string[] = [];
  for (const o of ops) {
    if (o.op === "add_table") impact.push(`New table “${o.name}” with ${o.fields.length} field(s).`);
    else if (o.op === "add_field") impact.push(`New field “${o.table}.${o.field.name}” (${o.field.type}); existing records start empty.`);
    else if (o.op === "rename_field") impact.push(`Rename “${o.table}.${o.field}” → “${o.newName}”; data, links and app bindings are kept (they use ids).`);
    else if (o.op === "set_field_rules") impact.push(`Rules on “${o.table}.${o.field}”: ${[o.required !== undefined ? `required ${o.required ? "on" : "off"}` : "", o.unique !== undefined ? `unique ${o.unique ? "on" : "off"}` : ""].filter(Boolean).join(", ")} — refused if existing records break it.`);
    else if (o.op === "add_page") impact.push(`New ${o.kind} page “${o.title}” in the app draft.`);
    else if (o.op === "add_component") impact.push(`New ${o.type} on page “${o.page}” (draft).`);
    else if (o.op === "add_automation") impact.push(`New automation “${o.name}” on ${o.table}, created switched OFF.`);
    else if (o.op === "remove_component") impact.push("Remove a broken component from the draft.");
  }
  return { problems, impact, destructive: false, appliesToDraft: ops.some((o) => ["add_page", "add_component", "remove_component"].includes(o.op)) };
}

function componentFor(L: Live, o: Extract<PatchOp, { op: "add_component" }>, pageIdByTitle: (t: string) => string | undefined): Component {
  const t = o.table ? L.tables.find((x) => ci(x.name, o.table!)) : undefined;
  const fid = (n?: string) => (n && t ? L.fields.find((f) => f.tableId === t.id && ci(f.name, n))?.id : undefined);
  const props: Component["props"] = { title: o.title };
  if (t) props.data = { tableId: t.id };
  if (o.fields?.length) props.fieldIds = o.fields.map((f) => fid(f)!).filter(Boolean);
  if (o.groupBy) props.groupFieldId = fid(o.groupBy);
  if (o.type === "kpi" || o.type === "chart" || o.type === "progress") { props.agg = o.aggregate ?? "count"; if (o.valueField) props.fieldId = fid(o.valueField); }
  if (o.type === "chart") props.chart = "bar";
  if (o.type === "heading") props.subtitle = "";
  void pageIdByTitle;
  return { id: newId(), type: o.type, w: o.width, props };
}

/** Apply a validated patch as one recoverable run. On any failure everything done so far is undone. */
export async function applyPatch(ctx: Ctx, appId: string, ops: PatchOp[], meta: { request?: string; source?: "ai" | "user" } = {}) {
  const parsed = z.array(PatchOpSchema).max(50).parse(ops);
  const { app, L } = await live(ctx, appId);
  requireRole(await baseAccess(ctx, app.baseId), "creator", "change this system");
  const problems = validatePatch(L, parsed);
  if (problems.length) throw invalid(`The change has problems: ${problems.slice(0, 3).join(" ")}`, problems);
  const run = await startRun(ctx, "patch", { appId, baseId: app.baseId, request: meta.request, plan: { ops: parsed, source: meta.source ?? "user" } });
  const Sch = await import("../platform/schema");
  const tableId = (name: string) => L.tables.find((t) => ci(t.name, name))?.id;
  try {
    let draftTouched = false; const previousDraft = structuredClone(app.draft);
    for (const o of parsed) {
      if (o.op === "add_table") {
        const { createBaseFromSpec } = await import("../platform/spec");
        const r = await createBaseFromSpec(ctx, { name: o.name, tables: [{ name: o.name, fields: o.fields.map((f) => ({ name: f.name, type: f.type as FieldType, ...(f.choices?.length ? { choices: f.choices } : {}), ...(f.type === "link" ? { linkTo: f.linkTo } : {}) })) }] }, { intoBaseId: app.baseId });
        const tid = Object.values(r.tableIds)[0];
        await journal(run.id, "create_table", { tableId: tid });
        L.tables.push({ id: tid, name: o.name });
        for (const f of await db.select().from(baseFields).where(eq(baseFields.tableId, tid))) L.fields.push({ id: f.id, tableId: tid, name: f.name, type: f.type, options: f.options as Record<string, unknown> });
      } else if (o.op === "add_field") {
        const tid = tableId(o.table)!;
        const opts: Record<string, unknown> = {};
        if (o.field.choices?.length) opts.choices = o.field.choices.map((name) => ({ id: "", name, color: "blue" }));
        if (o.field.type === "link") opts.linkedTableId = tableId(o.field.linkTo!);
        const f = await Sch.createField(ctx, tid, { name: o.field.name, type: o.field.type as FieldType, options: opts as never });
        await journal(run.id, "create_field", { fieldId: f.id });
        L.fields.push({ id: f.id, tableId: tid, name: o.field.name, type: o.field.type, options: opts });
      } else if (o.op === "rename_field" || o.op === "set_field_rules") {
        const tid = tableId(o.table)!; const f = L.fields.find((x) => x.tableId === tid && ci(x.name, o.field))!;
        await journal(run.id, "update_field", { fieldId: f.id, name: f.name, options: f.options });
        if (o.op === "rename_field") { await Sch.updateField(ctx, f.id, { name: o.newName }); f.name = o.newName; }
        else await Sch.updateField(ctx, f.id, { options: { ...(f.options as object), ...(o.required !== undefined ? { required: o.required } : {}), ...(o.unique !== undefined ? { unique: o.unique } : {}) } as never });
      } else if (o.op === "add_page") {
        const page: Page = { id: newId("p"), title: o.title, slug: o.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "page", kind: o.kind, ...(o.kind === "detail" ? { tableId: tableId(o.table!), hidden: true } : {}), components: [] };
        L.config.pages.push(page); draftTouched = true;
      } else if (o.op === "add_component") {
        const page = L.config.pages.find((p) => ci(p.title, o.page))!;
        page.components.push(componentFor(L, o, (t) => L.config.pages.find((p) => ci(p.title, t))?.id)); draftTouched = true;
      } else if (o.op === "remove_component") {
        const page = L.config.pages.find((p) => p.id === o.pageId)!; page.components = page.components.filter((c) => c.id !== o.componentId); draftTouched = true;
      } else if (o.op === "add_automation") {
        const { saveAutomation } = await import("../platform/automations");
        const a = await saveAutomation(ctx, app.baseId, { name: o.name, isEnabled: false, trigger: { type: o.when, tableId: tableId(o.table)! }, actions: [{ type: "add_comment", body: o.comment }] });
        await journal(run.id, "create_automation", { automationId: a.id });
      }
    }
    if (draftTouched) {
      const { saveDraft } = await import("./apps");
      const [cur] = await db.select({ rev: apps.draftRevision }).from(apps).where(eq(apps.id, appId));
      await journal(run.id, "app_draft", { appId, previous: previousDraft });
      await saveDraft(ctx, appId, L.config, cur.rev);
    }
    const acceptance = await runAcceptance(ctx, appId, { draft: true });
    await finishRun(run.id, "succeeded", { acceptance });
    await audit(db, ctx, "architect_patch", "apps", appId, { meta: { runId: run.id, ops: parsed.length, source: meta.source ?? "user" } });
    return { runId: run.id, acceptance };
  } catch (e) {
    const [cur] = await db.select().from(architectRuns).where(eq(architectRuns.id, run.id));
    const errs = await compensate(ctx, cur.journal);
    await finishRun(run.id, "failed", { error: `${(e as Error).message}${errs.length ? ` (undo issues: ${errs.join("; ")})` : ""}`.slice(0, 1000) });
    throw e instanceof AppError ? e : invalid(`The change couldn't be applied and was undone: ${(e as Error).message}`);
  }
}

/** Roll back a successful run (archives what it created, restores what it changed). */
export async function rollbackRun(ctx: Ctx, runId: string) {
  const [r] = await db.select().from(architectRuns).where(and(eq(architectRuns.id, runId), eq(architectRuns.orgId, ctx.orgId))).limit(1);
  if (!r) throw notFound("Run not found.");
  if (r.baseId) requireRole(await baseAccess(ctx, r.baseId), "creator", "roll back changes");
  if (r.status !== "succeeded") throw invalid(`Only successful runs can be rolled back (this one is ${r.status}).`);
  const [claimed] = await db.update(architectRuns).set({ status: "rolling_back" }).where(and(eq(architectRuns.id, runId), eq(architectRuns.status, "succeeded"))).returning();
  if (!claimed) throw invalid("This run is already being rolled back.");
  const errs = await compensate(ctx, r.journal);
  await finishRun(runId, "rolled_back", { error: errs.length ? errs.join("; ").slice(0, 1000) : null });
  await audit(db, ctx, "architect_rollback", "architect_runs", runId);
  return { ok: !errs.length, issues: errs };
}

export async function listRuns(ctx: Ctx, appId: string) {
  return db.select({ id: architectRuns.id, kind: architectRuns.kind, status: architectRuns.status, request: architectRuns.request, error: architectRuns.error, acceptance: architectRuns.acceptance, createdAt: architectRuns.createdAt, plan: architectRuns.plan })
    .from(architectRuns).where(and(eq(architectRuns.orgId, ctx.orgId), eq(architectRuns.appId, appId))).orderBy(desc(architectRuns.createdAt)).limit(30);
}

// ───────── Acceptance checks ─────────
/** Load every component of every page (draft or published) and validate every binding and automation. */
export async function runAcceptance(ctx: Ctx, appId: string, opts: { draft?: boolean } = {}) {
  const results: { name: string; ok: boolean; detail?: string }[] = [];
  const [app] = await db.select().from(apps).where(and(eq(apps.id, appId), eq(apps.orgId, ctx.orgId))).limit(1);
  if (!app) return [{ name: "app exists", ok: false, detail: "App not found" }];
  const config = (opts.draft || !app.publishedVersionId ? app.draft : (await db.query.appVersions.findFirst({ where: (v, { eq: e }) => e(v.id, app.publishedVersionId!) }))?.config) as unknown as AppConfig;
  const problems = await bindingProblems(app.baseId, config);
  results.push({ name: "all bindings resolve", ok: !problems.some((p) => p.severity === "error"), detail: problems.filter((p) => p.severity === "error").map((p) => `${p.where} ${p.message}`).join("; ") || undefined });
  const { componentData } = await import("./data");
  const rt = { app, config, role: "owner" as const, scopeIds: null };
  for (const page of config.pages.filter((p) => p.kind !== "detail")) {
    for (const c of page.components) {
      try { await componentData({ ctx, rt, page }, c); results.push({ name: `${page.title} → ${c.type}${c.props.title ? ` “${c.props.title}”` : ""} loads`, ok: true }); }
      catch (e) { results.push({ name: `${page.title} → ${c.type}${c.props.title ? ` “${c.props.title}”` : ""} loads`, ok: false, detail: (e as Error).message }); }
    }
  }
  const autos = await db.select().from(baseAutomations).where(and(eq(baseAutomations.baseId, app.baseId), isNull(baseAutomations.archivedAt)));
  const { previewAutomation } = await import("../platform/automations");
  const { runView } = await import("../platform/query");
  for (const a of autos) {
    const t = (a.trigger as { tableId?: string }).tableId;
    try {
      const sample = t ? (await runView(ctx, "owner", t, {}, { limit: 1 })).rows[0] : undefined;
      if (sample) await previewAutomation(ctx, app.baseId, { trigger: a.trigger as never, actions: a.actions as never, name: a.name }, sample.id);
      results.push({ name: `automation “${a.name}” validates${sample ? " on a sample record" : ""}`, ok: true });
    } catch (e) { results.push({ name: `automation “${a.name}” validates`, ok: false, detail: (e as Error).message }); }
  }
  return results;
}

// ───────── AI: propose a patch for an existing system ─────────
const ProposalSchema = z.object({ summary: z.string(), questions: z.array(z.string()).describe("Missing information worth asking the user; empty if none"), ops: z.array(PatchOpSchema) });

export async function proposePatch(ctx: Ctx, appId: string, request: string) {
  const text = request.trim();
  if (text.length < 4 || text.length > 4000) throw invalid("Describe the change in 4–4,000 characters.");
  const { app, L } = await live(ctx, appId);
  requireRole(await baseAccess(ctx, app.baseId), "creator", "change this system");
  const structure = L.tables.map((t) => `${t.name}: ${L.fields.filter((f) => f.tableId === t.id).map((f) => `${f.name} (${f.type})`).join(", ")}`).join("\n");
  const pages = L.config.pages.map((p) => `${p.title} [${p.kind}] — ${p.components.map((c) => `${c.type}${c.props.title ? ` “${c.props.title}”` : ""}`).join(", ")}`).join("\n");
  const { aiStructured } = await import("../ai/router");
  const system = `You change an EXISTING business system with the smallest set of typed operations. Never rebuild or delete; only add, rename or tighten rules.
Use exact existing table/field/page names. New automations only add comments and are created switched off.
Current tables and fields:\n${structure}\n\nCurrent app pages:\n${pages}`;
  let messages: { role: "user" | "assistant"; content: string }[] = [{ role: "user", content: text }];
  for (let i = 0; i < 2; i++) {
    const out = await aiStructured(ctx, { purpose: "planner", maxTokens: 8000, system, messages }, ProposalSchema, "system_patch");
    const problems = validatePatch(L, out.ops);
    if (!problems.length || i === 1) return { ...out, problems, preview: await previewPatch(ctx, appId, out.ops) };
    messages = [...messages, { role: "assistant", content: JSON.stringify(out) }, { role: "user", content: `Fix these problems and return the whole corrected proposal:\n- ${problems.join("\n- ")}` }];
  }
  throw invalid("The AI couldn't produce a valid change.");
}

/** Validation for proposals filed by people who can't apply them (e.g. MCP clients acting for editors). */
export async function validateProposal(ctx: Ctx, appId: string, ops: unknown) {
  const parsed = z.array(PatchOpSchema).max(50).safeParse(ops);
  if (!parsed.success) return { ok: false as const, problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 10) };
  const [app] = await db.select().from(apps).where(and(eq(apps.id, appId), eq(apps.orgId, ctx.orgId), isNull(apps.archivedAt))).limit(1);
  if (!app) throw notFound("App not found.");
  await baseAccess(ctx, app.baseId);
  const tables = await db.select({ id: baseTables.id, name: baseTables.name }).from(baseTables).where(and(eq(baseTables.baseId, app.baseId), isNull(baseTables.archivedAt)));
  const fields = tables.length ? (await db.select().from(baseFields).where(and(sql`${baseFields.tableId} = ANY(${`{${tables.map((x) => x.id).join(",")}}`}::uuid[])`, isNull(baseFields.archivedAt)))).map((f) => ({ id: f.id, tableId: f.tableId, name: f.name, type: f.type, options: f.options as Record<string, unknown> })) : [];
  const problems = validatePatch({ tables, fields, config: app.draft as unknown as AppConfig }, parsed.data);
  return { ok: !problems.length, problems, ops: parsed.data, baseId: app.baseId, appName: app.name };
}
