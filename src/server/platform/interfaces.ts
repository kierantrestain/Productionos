/**
 * Interfaces: dashboards of widgets computed server-side from live records, through the same view
 * engine and permission checks as the grid (role-hidden fields are never aggregated for that user).
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { baseInterfaces, baseTables, baseViews } from "@/db/schema";
import { cellText } from "@/lib/platform/cell-text";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { invalid, notFound } from "../errors";
import { atLeast, baseAccess, requireRole } from "./access";
import { runView } from "./query";

export type DateRange = "today" | "last_7_days" | "last_30_days" | "last_90_days" | "this_month" | "last_month" | "this_quarter" | "this_year" | "custom";
export type Widget = {
  id: string; type: "number" | "bar" | "line" | "pie" | "list"; title: string; tableId: string; viewId?: string;
  agg?: "count" | "sum" | "avg" | "min" | "max" | "median" | "distinct"; fieldId?: string; groupFieldId?: string; dateUnit?: "day" | "week" | "month"; limit?: number; width?: 1 | 2 | 3;
  /** Date filter: only records whose `dateFieldId` falls in the range (UTC dates; `custom` uses from/to YYYY-MM-DD). */
  dateFieldId?: string; dateRange?: DateRange; from?: string; to?: string;
  /** Cross-table grouping: group by `groupFieldId` of the record(s) linked through `groupLinkFieldId`. */
  groupLinkFieldId?: string;
};
export type WidgetData = { id: string; value?: number | null; series?: { label: string; value: number; color?: string }[]; rows?: { id: string; cells: string[] }[]; columns?: string[]; error?: string };

export async function listInterfaces(ctx: Ctx, baseId: string) {
  await baseAccess(ctx, baseId);
  return db.select().from(baseInterfaces).where(and(eq(baseInterfaces.baseId, baseId), eq(baseInterfaces.orgId, ctx.orgId), isNull(baseInterfaces.archivedAt))).orderBy(baseInterfaces.sortOrder, baseInterfaces.createdAt);
}

export async function saveInterface(ctx: Ctx, baseId: string, input: { id?: string; name: string; widgets: Widget[] }) {
  requireRole(await baseAccess(ctx, baseId), "creator", "edit interfaces");
  if (!input.name?.trim()) throw invalid("Name the interface.");
  if (!Array.isArray(input.widgets) || input.widgets.length > 40) throw invalid("Interfaces hold up to 40 widgets.");
  const tids = [...new Set(input.widgets.map((w) => String(w.tableId)))];
  if (tids.some((t) => !/^[0-9a-f-]{36}$/i.test(t))) throw invalid("Every widget needs a table.");
  const own = tids.length ? await db.select({ id: baseTables.id }).from(baseTables).where(and(inArray(baseTables.id, tids), eq(baseTables.baseId, baseId), eq(baseTables.orgId, ctx.orgId), isNull(baseTables.archivedAt))) : [];
  if (own.length !== tids.length) throw invalid("Widgets can only use tables from this base.");
  const widgets = input.widgets.map((w) => ({ ...w, title: String(w.title ?? "").slice(0, 120) })) as unknown as Record<string, unknown>[];
  if (input.id) {
    const [row] = await db.update(baseInterfaces).set({ name: input.name.trim(), widgets, updatedAt: new Date() }).where(and(eq(baseInterfaces.id, input.id), eq(baseInterfaces.baseId, baseId), eq(baseInterfaces.orgId, ctx.orgId))).returning();
    if (!row) throw notFound(); return row;
  }
  const [row] = await db.insert(baseInterfaces).values({ orgId: ctx.orgId, baseId, name: input.name.trim(), widgets, createdBy: ctx.userId }).returning();
  await audit(db, ctx, "create_interface", "base_interfaces", row.id, { meta: { name: row.name } });
  return row;
}

export async function deleteInterface(ctx: Ctx, id: string) {
  const [row] = await db.select().from(baseInterfaces).where(and(eq(baseInterfaces.id, id), eq(baseInterfaces.orgId, ctx.orgId))).limit(1);
  if (!row) throw notFound();
  requireRole(await baseAccess(ctx, row.baseId), "creator", "delete interfaces");
  await db.update(baseInterfaces).set({ archivedAt: new Date() }).where(eq(baseInterfaces.id, id));
}

function bucket(d: Date, unit: "day" | "week" | "month") {
  if (unit === "month") return d.toISOString().slice(0, 7);
  if (unit === "week") { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); }
  return d.toISOString().slice(0, 10);
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** Inclusive [from, to] UTC dates for a relative range. */
export function dateBounds(range: DateRange | undefined, now: Date, custom?: { from?: string; to?: string }): { from?: string; to?: string } | null {
  if (!range) return null;
  const y = now.getUTCFullYear(), m = now.getUTCMonth(), today = ymd(now);
  const back = (days: number) => ymd(new Date(now.getTime() - days * 864e5));
  switch (range) {
    case "today": return { from: today, to: today };
    case "last_7_days": return { from: back(6), to: today };
    case "last_30_days": return { from: back(29), to: today };
    case "last_90_days": return { from: back(89), to: today };
    case "this_month": return { from: ymd(new Date(Date.UTC(y, m, 1))), to: ymd(new Date(Date.UTC(y, m + 1, 0))) };
    case "last_month": return { from: ymd(new Date(Date.UTC(y, m - 1, 1))), to: ymd(new Date(Date.UTC(y, m, 0))) };
    case "this_quarter": { const q = Math.floor(m / 3) * 3; return { from: ymd(new Date(Date.UTC(y, q, 1))), to: ymd(new Date(Date.UTC(y, q + 3, 0))) }; }
    case "this_year": return { from: `${y}-01-01`, to: `${y}-12-31` };
    case "custom": {
      const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
      return { from: ok(custom?.from), to: ok(custom?.to) };
    }
  }
  return null;
}

type ViewResult = Awaited<ReturnType<typeof runView>>;
type Row = ViewResult["rows"][number];
type Prepared = { error: string } | { r: ViewResult; rows: Row[]; config: object; groups?: Map<string, Row[]>; f?: ViewResult["fields"][number]; g?: ViewResult["fields"][number] };

const DATE_TYPES = ["date", "dateTime", "createdTime", "lastModifiedTime"];

/** Load, filter and group a widget's records with the viewer's own permissions. Shared by charts and drill-down. */
async function prepare(ctx: Ctx, baseId: string, role: string, own: Set<string>, cache: Map<string, ViewResult>, w: Widget, now: Date): Promise<Prepared> {
  if (!own.has(w.tableId)) return { error: "This widget's table isn't part of this base." };
  let config = {};
  if (w.viewId) {
    const [v] = await db.select().from(baseViews).where(and(eq(baseViews.id, w.viewId), eq(baseViews.orgId, ctx.orgId), isNull(baseViews.archivedAt))).limit(1);
    if (!v || v.tableId !== w.tableId || (v.ownerUserId && v.ownerUserId !== ctx.userId) || !atLeast(role, v.visibleTo)) return { error: "This widget's view isn't available to you." };
    config = v.config;
  }
  const load = async (tableId: string, cfg: object, key: string) => { if (!cache.has(key)) cache.set(key, await runView(ctx, role, tableId, cfg, {})); return cache.get(key)!; };
  const r = await load(w.tableId, config, `${w.tableId}:${w.viewId ?? ""}`);
  let rows = r.rows;
  if (w.dateFieldId && w.dateRange) {
    const df = r.fields.find((x) => x.id === w.dateFieldId);
    if (!df || !DATE_TYPES.includes(df.type)) return { error: "The date filter's field is missing or hidden from you." };
    const b = dateBounds(w.dateRange, now, { from: w.from, to: w.to });
    if (b) rows = rows.filter((x) => { const v = df.type === "createdTime" ? x.createdAt : df.type === "lastModifiedTime" ? x.updatedAt : x.values[df.id]; if (!v) return false; const d = String(v).slice(0, 10); return (!b.from || d >= b.from) && (!b.to || d <= b.to); });
  }
  const f = w.fieldId ? r.fields.find((x) => x.id === w.fieldId) : undefined;
  if (w.fieldId && !f) return { error: "A field this widget uses is missing or hidden from you." };
  if (w.type === "number" || w.type === "list") return { r, rows, config, f };
  // Grouping — either on this table, or (cross-table) on a field of the linked table.
  let g: ViewResult["fields"][number] | undefined; let keyOf: (row: Row) => string[];
  if (w.groupLinkFieldId) {
    const lf = r.fields.find((x) => x.id === w.groupLinkFieldId);
    const target = lf?.type === "link" ? lf.options.linkedTableId : undefined;
    if (!lf || !target) return { error: "The linked field this widget groups through is missing or hidden from you." };
    if (!own.has(target)) {
      const [same] = await db.select({ id: baseTables.id }).from(baseTables).where(and(eq(baseTables.id, target), eq(baseTables.baseId, baseId), eq(baseTables.orgId, ctx.orgId), isNull(baseTables.archivedAt))).limit(1);
      if (!same) return { error: "The linked table isn't part of this base." };
      own.add(target);
    }
    const lr = await load(target, {}, `${target}:`); // hidden linked records are simply absent (record policies apply)
    g = lr.fields.find((x) => x.id === w.groupFieldId);
    if (!g) return { error: "A field this widget uses is missing or hidden from you." };
    const gf = g;
    const label = new Map(lr.rows.map((x) => [x.id, labelsOf(gf, x.values[gf.id], w)]));
    keyOf = (row) => { const ids = Array.isArray(row.values[lf.id]) ? (row.values[lf.id] as unknown[]).map((x) => (typeof x === "string" ? x : (x as { id?: string })?.id ?? "")) : []; const ks = [...new Set(ids.flatMap((id) => label.get(id) ?? []))]; return ks.length ? ks : ["(No link)"]; };
  } else {
    g = w.groupFieldId ? r.fields.find((x) => x.id === w.groupFieldId) : undefined;
    if (!g) return { error: w.groupFieldId ? "A field this widget uses is missing or hidden from you." : "Choose a field to group by." };
    const gf = g;
    keyOf = (row) => labelsOf(gf, gf.type === "createdTime" ? row.createdAt : gf.type === "lastModifiedTime" ? row.updatedAt : row.values[gf.id], w);
  }
  const groups = new Map<string, Row[]>();
  for (const row of rows) for (const key of keyOf(row)) groups.set(key, [...(groups.get(key) ?? []), row]);
  return { r, rows, config, f, g, groups };
}

function labelsOf(g: ViewResult["fields"][number], v: unknown, w: Widget): string[] {
  if (DATE_TYPES.includes(g.type)) return v ? [bucket(new Date(String(v)), w.dateUnit ?? "month")] : [];
  if (g.type === "multipleSelects" && Array.isArray(v)) return (v as string[]).map((id) => g.options.choices?.find((c) => c.id === id)?.name ?? "");
  return [cellText(g, v) || "(Empty)"];
}

function aggregate(w: Widget, f: ViewResult["fields"][number] | undefined, rows: Row[]) {
  if (!w.agg || w.agg === "count" || !f) return rows.length;
  if (w.agg === "distinct") return new Set(rows.map((x) => JSON.stringify(x.values[f.id] ?? null)).filter((s) => s !== "null" && s !== '""' && s !== "[]")).size;
  const nums = rows.map((x) => Number(Array.isArray(x.values[f.id]) ? NaN : x.values[f.id])).filter((n) => Number.isFinite(n));
  if (!nums.length) return 0;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (w.agg === "sum") return r2(nums.reduce((a, b) => a + b, 0));
  if (w.agg === "avg") return r2(nums.reduce((a, b) => a + b, 0) / nums.length);
  if (w.agg === "median") { const s = [...nums].sort((a, b) => a - b); const mid = Math.floor(s.length / 2); return r2(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2); }
  return w.agg === "min" ? Math.min(...nums) : Math.max(...nums);
}

async function ownTables(ctx: Ctx, baseId: string, widgets: Widget[]) {
  const ids = [...new Set(widgets.map((w) => w.tableId).filter((x) => /^[0-9a-f-]{36}$/i.test(String(x))))];
  return new Set(ids.length ? (await db.select({ id: baseTables.id }).from(baseTables).where(and(inArray(baseTables.id, ids), eq(baseTables.baseId, baseId), eq(baseTables.orgId, ctx.orgId), isNull(baseTables.archivedAt)))).map((t) => t.id) : []);
}

export async function computeWidgets(ctx: Ctx, baseId: string, widgets: Widget[], now = new Date()): Promise<WidgetData[]> {
  const { role } = await baseAccess(ctx, baseId);
  const cache = new Map<string, ViewResult>();
  // Every widget must read tables of THIS base (the role above was checked for this base only).
  const own = await ownTables(ctx, baseId, widgets);
  const out: WidgetData[] = [];
  for (const w of widgets) {
    try {
      const p = await prepare(ctx, baseId, role, own, cache, w, now);
      if ("error" in p) { out.push({ id: w.id, error: p.error }); continue; }
      if (w.type === "number") { out.push({ id: w.id, value: aggregate(w, p.f, p.rows) }); continue; }
      if (w.type === "list") {
        const cols = p.r.fields.filter((x) => !(p.config as { hidden?: string[] }).hidden?.includes(x.id)).slice(0, 5);
        out.push({ id: w.id, columns: cols.map((c) => c.name), rows: p.rows.slice(0, Math.min(w.limit ?? 10, 50)).map((x) => ({ id: x.id, cells: cols.map((c) => cellText(c, x.values[c.id])) })) });
        continue;
      }
      const g = p.g!;
      const isDate = DATE_TYPES.includes(g.type);
      let series = [...p.groups!.entries()].map(([label, rows]) => ({ label, value: aggregate(w, p.f, rows), color: g.options.choices?.find((c) => c.name === label)?.color }));
      if (isDate || w.type === "line") series.sort((a, b) => a.label.localeCompare(b.label));
      else if (g.options.choices?.length) series.sort((a, b) => (g.options.choices!.findIndex((c) => c.name === a.label) + 1 || 999) - (g.options.choices!.findIndex((c) => c.name === b.label) + 1 || 999));
      else series.sort((a, b) => b.value - a.value);
      series = series.slice(0, 50);
      out.push({ id: w.id, series });
    } catch (err) {
      out.push({ id: w.id, error: String((err as Error)?.message ?? err) });
    }
  }
  return out;
}

/**
 * Drill-down: the records behind one number or one chart segment, read with the viewer's permissions
 * (the same filters, date range and grouping as the widget). Up to 200 rows; `total` is the full count.
 */
export async function drillDown(ctx: Ctx, baseId: string, w: Widget, label?: string, now = new Date()) {
  const { role } = await baseAccess(ctx, baseId);
  const own = await ownTables(ctx, baseId, [w]);
  const p = await prepare(ctx, baseId, role, own, new Map(), w, now);
  if ("error" in p) throw invalid(p.error);
  const rows = label !== undefined && p.groups ? (p.groups.get(label) ?? []) : p.rows;
  const [t] = await db.select({ primaryFieldId: baseTables.primaryFieldId }).from(baseTables).where(eq(baseTables.id, w.tableId)).limit(1);
  const hidden = (p.config as { hidden?: string[] }).hidden ?? [];
  const cols = [...p.r.fields.filter((x) => x.id === t?.primaryFieldId), ...p.r.fields.filter((x) => x.id !== t?.primaryFieldId && !hidden.includes(x.id))].slice(0, 6);
  return { tableId: w.tableId, total: rows.length, columns: cols.map((c) => c.name), rows: rows.slice(0, 200).map((x) => ({ id: x.id, cells: cols.map((c) => cellText(c, x.values[c.id])) })) };
}
