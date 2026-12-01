/**
 * Reusable form templates. A template is a form's questions, layout, logic and settings with every field,
 * choice and table reference replaced by a portable name token, so it can be installed on any table whose
 * fields match by name and compatible type. Templates never carry records, published-choice views, people
 * lists, passwords, notification recipients or links. Saved templates live in org_templates under a
 * "form:" key (versioned, organisation-scoped); a few built-in starters are included.
 */
import { and, desc, eq, isNull, like, max } from "drizzle-orm";
import { db } from "@/db";
import { baseFields, baseTables, baseViews, orgTemplates } from "@/db/schema";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { invalid, notFound } from "../errors";
import { baseAccess, requireRole } from "./access";
import { formByView, type FormConfig } from "./forms";

type TField = { name: string; type: string; choices?: string[] };
export type FormTemplate = {
  format: "bang-on-os/form-template"; version: 1;
  /** Fields the template uses: "main" = the form's table; otherwise the name of a link field in it (line items, link display). */
  fields: Record<string, TField & { scope: string }>;
  config: Record<string, unknown>;
};
const GROUPS = [["singleLineText", "longText", "email", "url", "phone"], ["number", "currency", "percent", "rating", "duration"], ["date", "dateTime"]];
const compatible = (a: string, b: string) => a === b || GROUPS.some((g) => g.includes(a) && g.includes(b));
const norm = (s: string) => s.trim().toLowerCase();
const STRIP = ["passwordHash", "notify", "viewId", "userIds", "logoUrl", "coverUrl", "redirectUrl"];

/** Deep-replace strings via `map`; a string mapped to null removes its array entry / condition / item. */
function rewrite(v: unknown, map: (s: string) => string | null | undefined): unknown {
  if (typeof v === "string") { const r = map(v); return r === undefined ? v : r; }
  if (Array.isArray(v)) return v.map((x) => rewrite(x, map)).filter((x) => x !== null);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (STRIP.includes(k)) continue;
      const r = rewrite(x, map);
      if (r === null && k === "fieldId") return null; // a question or condition whose field is missing is dropped
      if (r !== null) out[k] = r;
    }
    if ("conditions" in out && Array.isArray(out.conditions) && !out.conditions.length) return null;
    return out;
  }
  return v;
}

async function fieldsOf(tableId: string) {
  return db.select().from(baseFields).where(and(eq(baseFields.tableId, tableId), isNull(baseFields.archivedAt)));
}
const choicesOf = (f: { options: unknown }) => ((f.options as { choices?: { id: string; name: string }[] })?.choices ?? []);

/** Turn a form into a portable template (no ids). */
export async function buildFormTemplate(ctx: Ctx, viewId: string): Promise<{ template: FormTemplate; title: string }> {
  const [v] = await db.select().from(baseViews).where(and(eq(baseViews.id, viewId), eq(baseViews.orgId, ctx.orgId), eq(baseViews.type, "form"), isNull(baseViews.archivedAt))).limit(1);
  if (!v) throw notFound("Form not found.");
  const [table] = await db.select().from(baseTables).where(eq(baseTables.id, v.tableId)).limit(1);
  requireRole(await baseAccess(ctx, table.baseId), "creator", "save form templates");
  // The questions respondents actually see (a form still on its default questions has none stored).
  const live = await formByView(ctx, viewId);
  const cfg = { ...live.cfg, items: live.items.map(({ f: _f, ...it }) => it) } as FormConfig; // eslint-disable-line @typescript-eslint/no-unused-vars
  const main = await fieldsOf(v.tableId);
  const tokens = new Map<string, string>(); const fields: FormTemplate["fields"] = {};
  const add = (f: (typeof main)[number], scope: string) => {
    const t = `@f:${scope}:${f.name}`; tokens.set(f.id, t);
    fields[t] = { name: f.name, type: f.type, scope, ...(choicesOf(f).length ? { choices: choicesOf(f).map((c) => c.name) } : {}) };
    for (const c of choicesOf(f)) tokens.set(c.id, `@c:${t}:${c.name}`);
  };
  for (const f of main) add(f, "main");
  for (const lf of main.filter((f) => f.type === "link")) {
    const linked = (lf.options as { linkedTableId?: string }).linkedTableId;
    if (linked && linked !== v.tableId) for (const f of await fieldsOf(linked)) if (!tokens.has(f.id)) add(f, lf.name);
  }
  const config = rewrite({ ...cfg, fields: undefined, isPublic: undefined, access: cfg.access ? { mode: cfg.access.mode === "password" ? "organisation" : cfg.access.mode } : undefined }, (s) => tokens.get(s)) as Record<string, unknown>;
  const used = JSON.stringify(config);
  for (const k of Object.keys(fields)) if (!used.includes(JSON.stringify(k).slice(1, -1))) delete fields[k];
  return { template: { format: "bang-on-os/form-template", version: 1, fields, config }, title: String(cfg.title ?? v.name) };
}

export async function saveFormTemplate(ctx: Ctx, viewId: string, input: { name: string; description?: string }) {
  if (!input.name?.trim()) throw invalid("Name the template.");
  const { template } = await buildFormTemplate(ctx, viewId);
  const key = "form:" + (input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "form");
  const [{ v }] = await db.select({ v: max(orgTemplates.version) }).from(orgTemplates).where(and(eq(orgTemplates.orgId, ctx.orgId), eq(orgTemplates.key, key)));
  const [row] = await db.insert(orgTemplates).values({ orgId: ctx.orgId, key, version: (v ?? 0) + 1, name: input.name.trim().slice(0, 80), description: input.description?.slice(0, 500) ?? null, package: template as unknown as Record<string, unknown>, createdBy: ctx.userId }).returning();
  await audit(db, ctx, "save_form_template", "org_templates", row.id, { meta: { key, version: row.version } });
  return { id: row.id, key, version: row.version };
}

const q = (name: string, type: string, extra: Partial<TField> = {}) => ({ [`@f:main:${name}`]: { name, type, scope: "main", ...extra } });
const item = (name: string, extra: Record<string, unknown> = {}) => ({ fieldId: `@f:main:${name}`, ...extra });
/** Built-in starters (installed against any table with matching fields). */
export const BUILTIN_FORM_TEMPLATES: { id: string; name: string; description: string; template: FormTemplate }[] = [
  { id: "builtin:contact", name: "Contact request", description: "Name, email, phone and message, with a heading.", template: { format: "bang-on-os/form-template", version: 1,
    fields: { ...q("Name", "singleLineText"), ...q("Email", "email"), ...q("Phone", "phone"), ...q("Message", "longText") },
    config: { title: "Contact us", submitLabel: "Send", successMessage: "Thanks — we'll be in touch.", access: { mode: "public" }, items: [{ fieldId: "blk:intro", block: { type: "text", text: "Tell us how we can help." } }, item("Name", { required: true }), item("Email", { required: true, width: "half" }), item("Phone", { width: "half" }), item("Message", { required: true })] } } },
  { id: "builtin:feedback", name: "Feedback", description: "Rating with a follow-up question shown for low scores.", template: { format: "bang-on-os/form-template", version: 1,
    fields: { ...q("Name", "singleLineText"), ...q("Rating", "rating"), ...q("What went wrong", "longText"), ...q("Comments", "longText") },
    config: { title: "How did we do?", access: { mode: "public" }, onePerRespondent: false, items: [item("Name"), item("Rating", { required: true }), item("What went wrong", { when: { fieldId: "@f:main:Rating", op: "lt", value: "3" } }), item("Comments")] } } },
  { id: "builtin:request", name: "Internal request", description: "Signed-in staff request with priority and due date.", template: { format: "bang-on-os/form-template", version: 1,
    fields: { ...q("Name", "singleLineText"), ...q("Details", "longText"), ...q("Priority", "singleSelect", { choices: ["Low", "Medium", "High"] }), ...q("Due", "date") },
    config: { title: "New request", access: { mode: "organisation" }, items: [item("Name", { label: "Request", required: true }), item("Details"), item("Priority", { width: "half" }), item("Due", { width: "half", default: "{today}" })] } } },
];

async function templateById(ctx: Ctx, id: string) {
  const b = BUILTIN_FORM_TEMPLATES.find((t) => t.id === id);
  if (b) return { id: b.id, name: b.name, description: b.description, template: b.template };
  const [t] = await db.select().from(orgTemplates).where(and(eq(orgTemplates.id, id), eq(orgTemplates.orgId, ctx.orgId), like(orgTemplates.key, "form:%"), isNull(orgTemplates.archivedAt))).limit(1);
  if (!t) throw notFound("Template not found.");
  return { id: t.id, name: t.name, description: t.description, template: t.package as unknown as FormTemplate };
}

const describe_ = (t: FormTemplate) => {
  const items = ((t.config.items as { fieldId: string; label?: string; block?: { type: string; text?: string } }[]) ?? []);
  return { title: String(t.config.title ?? ""), access: (t.config.access as { mode?: string } | undefined)?.mode ?? "organisation",
    questions: items.filter((i) => !i.fieldId.startsWith("blk:")).map((i) => ({ label: i.label || t.fields[i.fieldId]?.name || "?", field: t.fields[i.fieldId]?.name ?? "?", type: t.fields[i.fieldId]?.type ?? "?" })),
    blocks: items.filter((i) => i.fieldId.startsWith("blk:")).length };
};

/** Gallery: built-in starters plus the organisation's saved templates (latest version of each). */
export async function listFormTemplates(ctx: Ctx) {
  const rows = await db.select().from(orgTemplates).where(and(eq(orgTemplates.orgId, ctx.orgId), like(orgTemplates.key, "form:%"), isNull(orgTemplates.archivedAt))).orderBy(desc(orgTemplates.version));
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.key)) latest.set(r.key, r);
  return [
    ...[...latest.values()].map((r) => ({ id: r.id, name: r.name, description: r.description ?? "", builtin: false, version: r.version, preview: describe_(r.package as unknown as FormTemplate) })),
    ...BUILTIN_FORM_TEMPLATES.map((b) => ({ id: b.id, name: b.name, description: b.description, builtin: true, version: 1, preview: describe_(b.template) })),
  ];
}

/** Match a template against a table: which questions can be installed, and which fields are missing. */
async function resolve(ctx: Ctx, t: FormTemplate, tableId: string) {
  const [table] = await db.select().from(baseTables).where(and(eq(baseTables.id, tableId), eq(baseTables.orgId, ctx.orgId), isNull(baseTables.archivedAt))).limit(1);
  if (!table) throw notFound("Table not found.");
  const access = await baseAccess(ctx, table.baseId);
  const main = await fieldsOf(tableId);
  const byScope = new Map<string, typeof main>([["main", main]]);
  const map = new Map<string, string>(); const missing: string[] = [];
  for (const [tok, f] of Object.entries(t.fields)) {
    let pool = byScope.get(f.scope);
    if (!pool) {
      const lf = main.find((x) => x.type === "link" && norm(x.name) === norm(f.scope));
      const linked = lf && (lf.options as { linkedTableId?: string }).linkedTableId;
      pool = linked ? await fieldsOf(linked) : [];
      if (lf) map.set(`@f:main:${f.scope}`, lf.id);
      byScope.set(f.scope, pool);
    }
    const hit = pool.find((x) => norm(x.name) === norm(f.name) && compatible(x.type, f.type));
    if (!hit) { missing.push(f.scope === "main" ? `${f.name} (${f.type})` : `${f.scope} → ${f.name} (${f.type})`); continue; }
    map.set(tok, hit.id);
    for (const c of f.choices ?? []) { const cc = choicesOf(hit).find((x) => norm(x.name) === norm(c)); if (cc) map.set(`@c:${tok}:${c}`, cc.id); }
  }
  const mapped = rewrite(t.config, (s) => (s.startsWith("@f:") || s.startsWith("@c:") ? map.get(s) ?? null : undefined)) as FormConfig;
  const questions = (mapped.items ?? []).filter((i) => !i.fieldId.startsWith("blk:")).length;
  return { table, access, mapped, missing, questions };
}

export async function previewFormTemplate(ctx: Ctx, templateId: string, tableId: string) {
  const t = await templateById(ctx, templateId);
  const r = await resolve(ctx, t.template, tableId);
  const total = describe_(t.template).questions.length;
  return { name: t.name, ...describe_(t.template), table: r.table.name, installable: r.questions, total, missing: r.missing, compatible: r.questions > 0 };
}

export async function installFormTemplate(ctx: Ctx, templateId: string, tableId: string, name?: string) {
  const t = await templateById(ctx, templateId);
  const r = await resolve(ctx, t.template, tableId);
  requireRole(r.access, "creator", "add forms");
  if (!r.questions) throw invalid(`“${r.table.name}” has none of the fields this template asks for (${r.missing.slice(0, 4).join(", ")}).`);
  const S = await import("./schema");
  const v = await S.createView(ctx, tableId, { name: (name ?? t.name).trim().slice(0, 120) || t.name, type: "form" });
  await S.updateViewConfig(ctx, v.id, { form: r.mapped } as never);
  await audit(db, ctx, "install_form_template", "base_views", v.id, { meta: { template: templateId, missing: r.missing.length } });
  return { viewId: v.id, installed: r.questions, missing: r.missing };
}
