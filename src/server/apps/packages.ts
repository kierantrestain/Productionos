/**
 * Portable, versioned application packages (export / import / clone) and organisation templates.
 *
 * A package is plain JSON: the base's structure (tables, fields, select choices, views), the app config
 * and the automations, with every internal id replaced by a name-based token. Import creates fresh ids,
 * so packages move between organisations and installations (hosted ↔ dedicated) with no vendor lock-in.
 *
 * Never included: customer records (unless the exporter explicitly opts into a capped sample), webhook
 * secrets, sync credentials, connector tokens, members, comments or history. Imported automations are
 * always created switched OFF. Import is a journalled architect run, so a failure leaves nothing behind.
 */
import { and, desc, eq, isNull, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { apps, baseAutomations, baseFields, baseTables, baseViews, orgTemplates } from "@/db/schema";
import type { AppConfig } from "@/lib/apps/types";
import type { FieldOptions, FieldType } from "@/lib/platform/fields";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { forbidden, invalid, notFound } from "../errors";
import { baseAccess, requireRole } from "../platform/access";
import type { BaseSpec, SpecField } from "../platform/spec";

export const PACKAGE_FORMAT = "bang-on-os/app-package";
export const PACKAGE_VERSION = 1;
const SKIP_OPTION_KEYS = new Set(["linkedTableId", "inverseFieldId", "linkFieldId", "targetFieldId", "sourceFieldId", "automationId"]);

export type AppPackage = {
  format: typeof PACKAGE_FORMAT; formatVersion: number; exportedAt: string;
  app: { name: string; description: string | null; audience: string; icon: string; color: string; config: unknown };
  base: BaseSpec & { viewsByTable?: Record<string, { name: string; type: string; config: unknown }[]> };
  automations: { token: string; name: string; trigger: unknown; actions: unknown }[];
  /** Field references inside computed fields, kept as tokens and rebound on import. */
  computed: { table: string; field: string; options: unknown }[];
  includesRecords: boolean;
};

/** Replace every occurrence of known ids (exact string values or {id} formula refs) using `map`. */
function remap<T>(value: T, map: Map<string, string>): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") { if (map.has(v)) return map.get(v); return v.replace(/\{([0-9a-zA-Z_:.\-\u0000-￿]+?)\}/g, (m, id: string) => (map.has(id) ? `{${map.get(id)}}` : m)); }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [map.has(k) ? map.get(k)! : k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

export async function exportPackage(ctx: Ctx, appId: string, opts: { sampleRecords?: number } = {}): Promise<AppPackage> {
  const [app] = await db.select().from(apps).where(and(eq(apps.id, appId), eq(apps.orgId, ctx.orgId), isNull(apps.archivedAt))).limit(1);
  if (!app) throw notFound("App not found.");
  requireRole(await baseAccess(ctx, app.baseId), "creator", "export this app");
  const tables = await db.select().from(baseTables).where(and(eq(baseTables.baseId, app.baseId), isNull(baseTables.archivedAt))).orderBy(baseTables.sortOrder);
  const tIds = tables.map((t) => t.id);
  const fields = tIds.length ? (await db.select().from(baseFields).where(isNull(baseFields.archivedAt))).filter((f) => tIds.includes(f.tableId)).sort((a, b) => a.sortOrder - b.sortOrder) : [];
  const views = tIds.length ? (await db.select().from(baseViews).where(isNull(baseViews.archivedAt))).filter((v) => tIds.includes(v.tableId) && !v.ownerUserId) : [];
  const autos = await db.select().from(baseAutomations).where(and(eq(baseAutomations.baseId, app.baseId), isNull(baseAutomations.archivedAt)));
  const map = new Map<string, string>();
  const tName = (id: string) => tables.find((t) => t.id === id)?.name ?? "";
  for (const t of tables) map.set(t.id, `@table:${t.name}`);
  for (const f of fields) {
    map.set(f.id, `@field:${tName(f.tableId)}.${f.name}`);
    for (const c of ((f.options as FieldOptions).choices ?? [])) map.set(c.id, `@choice:${tName(f.tableId)}.${f.name}.${c.name}`);
  }
  for (const a of autos) map.set(a.id, `@automation:${a.name}`);
  const { runView } = await import("../platform/query");
  const spec: AppPackage["base"] = { name: tables.length ? (await db.query.bases.findFirst({ where: (b, { eq: e }) => e(b.id, app.baseId) }))!.name : app.name, tables: [], viewsByTable: {} };
  const computed: AppPackage["computed"] = [];
  for (const t of tables) {
    const tf = fields.filter((f) => f.tableId === t.id);
    const specFields: SpecField[] = [];
    for (const f of tf) {
      const o = f.options as FieldOptions;
      if (f.type === "link") { specFields.push({ name: f.name, type: "link", linkTo: tName(o.linkedTableId!), inverseName: fields.find((x) => x.id === o.inverseFieldId)?.name, ...(o.singleRecord ? { singleRecord: true } : {}) }); continue; }
      if (["lookup", "rollup", "count", "formula", "button", "aiText"].includes(f.type)) { computed.push({ table: t.name, field: f.name, options: remap(o, map) }); specFields.push({ name: f.name, type: "singleLineText" }); continue; }
      const options = Object.fromEntries(Object.entries(o).filter(([k]) => !SKIP_OPTION_KEYS.has(k) && k !== "choices"));
      specFields.push({ name: f.name, type: f.type as FieldType, ...(o.choices?.length ? { choices: o.choices.map((c) => ({ name: c.name, color: c.color })) } : {}), ...(Object.keys(options).length ? { options } : {}) } as SpecField);
    }
    // Inverse link fields are recreated from the declaring side.
    const declared = specFields.filter((f) => !(f.type === "link" && specFields.length && fields.some((x) => x.tableId === t.id && x.name === f.name && (x.options as FieldOptions).inverseFieldId && tables.findIndex((y) => y.id === (x.options as FieldOptions).linkedTableId) < tables.findIndex((y) => y.id === t.id))));
    let records: Record<string, unknown>[] | undefined;
    if (opts.sampleRecords && opts.sampleRecords > 0) {
      const v = await runView(ctx, "owner", t.id, {}, { limit: Math.min(opts.sampleRecords, 50) });
      records = v.rows.map((r) => Object.fromEntries(tf.filter((f) => !["link", "attachment", "user", "createdBy", "lastModifiedBy", "lookup", "rollup", "count", "formula", "autonumber", "createdTime", "lastModifiedTime", "button", "aiText"].includes(f.type)).map((f) => [f.name, f.type === "singleSelect" ? (f.options as FieldOptions).choices?.find((c) => c.id === r.values[f.id])?.name : r.values[f.id]]).filter(([, v2]) => v2 !== undefined && v2 !== null && v2 !== "")));
    }
    spec.tables.push({ name: t.name, description: t.description ?? undefined, fields: declared, ...(records ? { records } : {}) });
    spec.viewsByTable![t.name] = views.filter((v) => v.tableId === t.id).map((v) => ({ name: v.name, type: v.type, config: remap(v.config, map) }));
  }
  await audit(db, ctx, "export_app_package", "apps", app.id, { meta: { sampleRecords: opts.sampleRecords ?? 0 } });
  return {
    format: PACKAGE_FORMAT, formatVersion: PACKAGE_VERSION, exportedAt: new Date().toISOString(),
    app: { name: app.name, description: app.description, audience: app.audience, icon: app.icon, color: app.color, config: remap(app.draft, map) },
    base: spec, automations: autos.map((a) => ({ token: `@automation:${a.name}`, name: a.name, trigger: remap(a.trigger, map), actions: remap(a.actions, map) })),
    computed, includesRecords: !!opts.sampleRecords,
  };
}

const PackageSchema = z.object({
  format: z.literal(PACKAGE_FORMAT), formatVersion: z.number().int().max(PACKAGE_VERSION),
  app: z.object({ name: z.string().min(1).max(80), description: z.string().nullable(), audience: z.enum(["workspace", "portal"]), icon: z.string().max(40), color: z.string().max(20), config: z.unknown() }),
  base: z.object({ name: z.string(), tables: z.array(z.unknown()).max(60), viewsByTable: z.record(z.string(), z.array(z.unknown())).optional() }).passthrough(),
  automations: z.array(z.object({ token: z.string(), name: z.string(), trigger: z.unknown(), actions: z.unknown() })).max(100),
  computed: z.array(z.object({ table: z.string(), field: z.string(), options: z.unknown() })).max(500),
  includesRecords: z.boolean(),
}).passthrough();

/** Install a package as a NEW system (journalled; automations off; app left unpublished for review). */
export async function importPackage(ctx: Ctx, raw: unknown, opts: { name?: string } = {}) {
  if (!["owner", "creator"].includes(ctx.platformRole)) throw forbidden("Only owners and creators can install systems.");
  const parsed = PackageSchema.safeParse(raw);
  if (!parsed.success) throw invalid(`This isn't a valid Bang On OS package: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
  const pkg = parsed.data as unknown as AppPackage;
  if (JSON.stringify(pkg).length > 5_000_000) throw invalid("The package is too large (5 MB maximum).");
  const { architectRuns } = await import("@/db/schema");
  const [run] = await db.insert(architectRuns).values({ orgId: ctx.orgId, userId: ctx.userId, kind: "create_system", request: `Install package “${pkg.app.name}”`, plan: { package: pkg.app.name } }).returning();
  const jr = async (op: string, ref: Record<string, unknown>) => { const { sql } = await import("drizzle-orm"); await db.update(architectRuns).set({ journal: sql`${architectRuns.journal} || ${JSON.stringify([{ op, ref }])}::jsonb` }).where(eq(architectRuns.id, run.id)); };
  try {
    const { createBaseFromSpec } = await import("../platform/spec");
    const base: BaseSpec = { name: opts.name?.trim() || pkg.base.name, tables: pkg.base.tables as BaseSpec["tables"], icon: pkg.app.icon, color: pkg.app.color };
    const b = await createBaseFromSpec(ctx, base);
    await jr("create_base", { baseId: b.baseId });
    // Reverse map: tokens → new ids.
    const tables = await db.select().from(baseTables).where(eq(baseTables.baseId, b.baseId));
    const fields = (await db.select().from(baseFields).where(isNull(baseFields.archivedAt))).filter((f) => tables.some((t) => t.id === f.tableId));
    const back = new Map<string, string>();
    for (const t of tables) back.set(`@table:${t.name}`, t.id);
    for (const f of fields) {
      const tn = tables.find((t) => t.id === f.tableId)!.name;
      back.set(`@field:${tn}.${f.name}`, f.id);
      for (const c of ((f.options as FieldOptions).choices ?? [])) back.set(`@choice:${tn}.${f.name}.${c.name}`, c.id);
    }
    // Computed fields: convert the placeholder text fields to their real type with rebound options.
    const S = await import("../platform/schema");
    for (const c of pkg.computed) {
      const fid = back.get(`@field:${c.table}.${c.field}`); if (!fid) continue;
      const o = remap(c.options, back) as FieldOptions;
      const type = o.formula !== undefined ? "formula" : o.rollupFn ? "rollup" : o.targetFieldId ? "lookup" : o.linkFieldId ? "count" : o.prompt !== undefined ? "aiText" : o.label !== undefined || o.action ? "button" : null;
      if (type) await S.updateField(ctx, fid, { type: type as FieldType, options: o }).catch(() => {});
    }
    for (const [tn, vs] of Object.entries(pkg.base.viewsByTable ?? {})) {
      const tid = back.get(`@table:${tn}`); if (!tid) continue;
      for (const v of vs as { name: string; type: string; config: unknown }[]) {
        const created = await S.createView(ctx, tid, { name: v.name, type: v.type }).catch(() => null);
        if (created) await S.updateViewConfig(ctx, created.id, remap(v.config, back) as never).catch(() => {});
      }
    }
    const { saveAutomation } = await import("../platform/automations");
    for (const a of pkg.automations) {
      const row = await saveAutomation(ctx, b.baseId, { name: a.name, trigger: remap(a.trigger, back) as never, actions: remap(a.actions, back) as never, isEnabled: false });
      back.set(a.token, row.id);
      await jr("create_automation", { automationId: row.id });
    }
    const config = remap(pkg.app.config, back) as AppConfig;
    const { createApp } = await import("./apps");
    const row = await createApp(ctx, { baseId: b.baseId, name: opts.name?.trim() || pkg.app.name, audience: pkg.app.audience as "workspace" | "portal", config, description: pkg.app.description ?? undefined, icon: pkg.app.icon, color: pkg.app.color, templateKey: "package" });
    await jr("create_app", { appId: row.id });
    const { runAcceptance } = await import("./architect");
    const acceptance = await runAcceptance(ctx, row.id, { draft: true });
    await db.update(architectRuns).set({ status: "succeeded", appId: row.id, baseId: b.baseId, acceptance, finishedAt: new Date() }).where(eq(architectRuns.id, run.id));
    await audit(db, ctx, "import_app_package", "apps", row.id, { meta: { name: pkg.app.name, tables: pkg.base.tables.length, automations: pkg.automations.length } });
    return { appId: row.id, baseId: b.baseId, slug: row.slug, acceptance };
  } catch (e) {
    const [cur] = await db.select().from(architectRuns).where(eq(architectRuns.id, run.id));
    const { bases } = await import("@/db/schema");
    for (const j of [...cur.journal].reverse()) {
      if (j.op === "create_base") await db.update(bases).set({ archivedAt: new Date() }).where(eq(bases.id, String(j.ref.baseId)));
      if (j.op === "create_app") await db.update(apps).set({ archivedAt: new Date() }).where(eq(apps.id, String(j.ref.appId)));
      if (j.op === "create_automation") await db.update(baseAutomations).set({ archivedAt: new Date(), isEnabled: false }).where(eq(baseAutomations.id, String(j.ref.automationId)));
    }
    await db.update(architectRuns).set({ status: "failed", error: String((e as Error).message).slice(0, 1000), finishedAt: new Date() }).where(eq(architectRuns.id, run.id));
    throw e;
  }
}

export async function cloneApp(ctx: Ctx, appId: string, name?: string) {
  const pkg = await exportPackage(ctx, appId);
  return importPackage(ctx, pkg, { name: name ?? `${pkg.app.name} (copy)` });
}

// ───────── Organisation templates (save any system as a reusable, versioned template) ─────────
export async function saveAsTemplate(ctx: Ctx, appId: string, input: { name: string; description?: string; key?: string }) {
  const pkg = await exportPackage(ctx, appId); // structure only: never records or credentials
  const key = (input.key ?? input.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "template";
  const [{ v }] = await db.select({ v: max(orgTemplates.version) }).from(orgTemplates).where(and(eq(orgTemplates.orgId, ctx.orgId), eq(orgTemplates.key, key)));
  const [row] = await db.insert(orgTemplates).values({ orgId: ctx.orgId, key, version: (v ?? 0) + 1, name: input.name.trim().slice(0, 80), description: input.description?.slice(0, 500) ?? null, package: pkg as unknown as Record<string, unknown>, createdBy: ctx.userId }).returning();
  await audit(db, ctx, "save_template", "org_templates", row.id, { meta: { key, version: row.version } });
  return { id: row.id, key, version: row.version };
}

export async function listOrgTemplates(ctx: Ctx) {
  const rows = (await db.select().from(orgTemplates).where(and(eq(orgTemplates.orgId, ctx.orgId), isNull(orgTemplates.archivedAt))).orderBy(desc(orgTemplates.createdAt))).filter((r) => !r.key.startsWith("form:")); // form templates have their own gallery
  const latest = new Map<string, typeof rows[number]>();
  for (const r of rows) if (!latest.has(r.key) || latest.get(r.key)!.version < r.version) latest.set(r.key, r);
  return [...latest.values()].map((r) => ({ id: r.id, key: r.key, version: r.version, name: r.name, description: r.description, preview: previewPackage(r.package as unknown as AppPackage), versions: rows.filter((x) => x.key === r.key).map((x) => x.version) }));
}

/** What installing will create — shown before installation. */
export function previewPackage(p: AppPackage) {
  return {
    tables: p.base.tables.map((t) => ({ name: (t as { name: string }).name, fields: ((t as { fields: unknown[] }).fields ?? []).length })),
    pages: ((p.app.config as AppConfig).pages ?? []).filter((x) => !x.hidden).map((x) => x.title),
    automations: p.automations.map((a) => a.name), includesRecords: p.includesRecords,
  };
}

export async function installOrgTemplate(ctx: Ctx, templateId: string, name?: string) {
  const [t] = await db.select().from(orgTemplates).where(and(eq(orgTemplates.id, templateId), eq(orgTemplates.orgId, ctx.orgId))).limit(1);
  if (!t || t.key.startsWith("form:")) throw notFound("Template not found.");
  const r = await importPackage(ctx, t.package, { name: name ?? t.name });
  await db.update(apps).set({ templateKey: `org:${t.key}@${t.version}` }).where(eq(apps.id, r.appId));
  return r;
}
