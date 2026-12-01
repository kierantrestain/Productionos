/**
 * Relational Data Studio services: link pickers, related-record panels, the relationship graph, creating
 * relationships with explicit cardinality (and junction tables), duplicate detection, safe merging and bulk
 * linking. Every read goes through the permission-checked view engine (record policies, hidden fields);
 * every write goes through records.ts (constraints, cardinality, reciprocal links, audit).
 */
import { and, eq, inArray, isNull, sql as sqlTag } from "drizzle-orm";
import { db } from "@/db";
import { baseAutomations, baseFields, baseRecords, baseTables, baseViews } from "@/db/schema";
import { cellText } from "@/lib/platform/cell-text";
import { isComputed, type FieldDefLite, type FieldOptions, type FieldType } from "@/lib/platform/fields";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { invalid, notFound } from "../errors";
import { atLeast, baseAccess, fieldVisible, requireRole } from "./access";
import { runView } from "./query";
import { createRecords, updateRecord } from "./records";
import { asLite, createField, createTable, tableContext } from "./schema";

type Lite = FieldDefLite & { tableId: string };
async function fieldsOf(tableId: string): Promise<Lite[]> {
  return (await db.select().from(baseFields).where(and(eq(baseFields.tableId, tableId), isNull(baseFields.archivedAt)))).map((f) => ({ ...asLite(f), tableId }));
}
async function linkField(ctx: Ctx, fieldId: string) {
  const [f] = await db.select().from(baseFields).where(and(eq(baseFields.id, fieldId), eq(baseFields.orgId, ctx.orgId), isNull(baseFields.archivedAt))).limit(1);
  if (!f || f.type !== "link") throw notFound("Link field not found.");
  return { ...asLite(f), tableId: f.tableId };
}
const titleOf = (fields: Lite[], primaryId: string | null, values: Record<string, unknown>) => { const p = fields.find((f) => f.id === primaryId) ?? fields[0]; return (p ? cellText(p as never, values[p.id]) : "") || "Unnamed record"; };

/**
 * Choices for a link cell/picker: respects the field's choice view, dynamic filter (linked record's field must
 * match this record's field) and display fields, all under the caller's own permissions.
 */
export async function linkChoices(ctx: Ctx, fieldId: string, recordId: string | null, q: string) {
  const f = await linkField(ctx, fieldId);
  const { access } = await tableContext(ctx, f.tableId);
  const target = String(f.options.linkedTableId);
  const [tt] = await db.select().from(baseTables).where(eq(baseTables.id, target)).limit(1);
  if (!tt) throw notFound();
  let config = {};
  if (f.options.pickerViewId) {
    const [v] = await db.select().from(baseViews).where(and(eq(baseViews.id, f.options.pickerViewId), eq(baseViews.tableId, target), isNull(baseViews.archivedAt))).limit(1);
    if (v && (!v.visibleTo || atLeast(access.role, v.visibleTo)) && (!v.ownerUserId || v.ownerUserId === ctx.userId)) config = v.config;
  }
  const r = await runView(ctx, access.role, target, config, { search: q.trim().slice(0, 100) || undefined, limit: 300 });
  let rows = r.rows;
  if (f.options.pickerFilter && recordId) {
    const own = await runView(ctx, access.role, f.tableId, {}, { recordIds: [recordId], limit: 1 });
    const mine = own.rows[0]?.values[f.options.pickerFilter.matchFieldId];
    const want = (Array.isArray(mine) ? mine : mine === undefined || mine === null || mine === "" ? [] : [mine]).map((x) => (x && typeof x === "object" ? String((x as { id?: string }).id) : String(x)));
    if (want.length) rows = rows.filter((row) => { const v = row.values[f.options.pickerFilter!.fieldId]; const have = (Array.isArray(v) ? v : [v]).map((x) => (x && typeof x === "object" ? String((x as { id?: string }).id) : String(x ?? ""))); return want.some((w) => have.includes(w)); });
  }
  const details = (f.options.displayFieldIds ?? []).map((id) => r.fields.find((x) => x.id === id)).filter(Boolean) as typeof r.fields;
  return {
    filtered: !!(f.options.pickerViewId || (f.options.pickerFilter && recordId)),
    canCreate: atLeast((await tableContext(ctx, target)).access.role, tt.permissions?.create ?? "editor"),
    tableName: tt.name,
    choices: rows.slice(0, 50).map((row) => ({ id: row.id, title: titleOf(r.fields as Lite[], tt.primaryFieldId, row.values), details: details.map((d) => cellText(d as never, row.values[d.id])).filter(Boolean) })),
  };
}

/** Related records for a record's panels: per link field, the linked records (that the caller may see). */
export async function relatedRecords(ctx: Ctx, tableId: string, recordId: string) {
  const { access } = await tableContext(ctx, tableId);
  const me = await runView(ctx, access.role, tableId, {}, { recordIds: [recordId], limit: 1 });
  const row = me.rows[0];
  if (!row) throw notFound();
  const out: { fieldId: string; fieldName: string; tableId: string; tableName: string; primaryFieldId: string | null; inverseFieldId?: string; single: boolean; canCreate: boolean; columns: string[]; records: { id: string; title: string; cells: string[] }[] }[] = [];
  for (const f of me.fields.filter((x) => x.type === "link")) {
    const target = String(f.options.linkedTableId);
    const [tt] = await db.select().from(baseTables).where(and(eq(baseTables.id, target), isNull(baseTables.archivedAt))).limit(1);
    if (!tt) continue;
    const ids = ((row.values[f.id] as { id: string }[] | undefined) ?? []).map((x) => (typeof x === "string" ? x : x.id));
    const tAccess = (await tableContext(ctx, target)).access;
    const r = ids.length ? await runView(ctx, tAccess.role, target, {}, { recordIds: ids, limit: 200 }) : { rows: [], fields: await fieldsOf(target) };
    const visibleFields = (r.fields as Lite[]).filter((x) => fieldVisible(tAccess.role, x) && x.id !== tt.primaryFieldId && x.id !== f.options.inverseFieldId);
    const cols = (f.options.displayFieldIds?.length ? f.options.displayFieldIds.map((id) => visibleFields.find((x) => x.id === id)).filter(Boolean) as Lite[] : visibleFields.filter((x) => !["link", "longText", "attachment", "aiText", "button"].includes(x.type)).slice(0, 3));
    out.push({
      fieldId: f.id, fieldName: f.name, tableId: target, tableName: tt.name, primaryFieldId: tt.primaryFieldId, inverseFieldId: f.options.inverseFieldId, single: !!f.options.singleRecord,
      canCreate: atLeast(tAccess.role, tt.permissions?.create ?? "editor") && atLeast(access.role, f.permissions?.edit ?? "editor"),
      columns: cols.map((c) => c.name),
      records: r.rows.map((x) => ({ id: x.id, title: titleOf(r.fields as Lite[], tt.primaryFieldId, x.values), cells: cols.map((c) => cellText(c as never, x.values[c.id])) })),
    });
  }
  return out;
}

/** Contextual creation: a new record in the linked table, already linked back to this record. */
export async function createRelated(ctx: Ctx, fieldId: string, recordId: string, values: Record<string, unknown>) {
  const f = await linkField(ctx, fieldId);
  if (!f.options.inverseFieldId) throw invalid("This link has no reverse side.");
  const target = String(f.options.linkedTableId);
  const [id] = await createRecords(ctx, target, [{ ...values, [f.options.inverseFieldId]: [recordId] }]);
  return { id, tableId: target };
}

/** Link many records at once (add to, or replace, their links). */
export async function bulkLink(ctx: Ctx, fieldId: string, recordIds: string[], targetIds: string[], mode: "add" | "replace" = "add") {
  const f = await linkField(ctx, fieldId);
  if (recordIds.length > 500 || targetIds.length > 100) throw invalid("Link up to 500 records to up to 100 records at a time.");
  const { access } = await tableContext(ctx, f.tableId);
  const cur = await runView(ctx, access.role, f.tableId, {}, { recordIds, limit: 500 });
  if (cur.rows.length !== new Set(recordIds).size) throw notFound("Some records aren't available.");
  let n = 0;
  for (const row of cur.rows) {
    const have = ((row.values[f.id] as { id: string }[] | undefined) ?? []).map((x) => x.id);
    const next = mode === "replace" ? targetIds : [...new Set([...have, ...targetIds])];
    if (JSON.stringify(next) === JSON.stringify(have)) continue;
    await updateRecord(ctx, row.id, { [f.id]: next });
    n++;
  }
  return { updated: n };
}

export type Cardinality = "one_to_one" | "one_to_many" | "many_to_one" | "many_to_many";
/**
 * Create a relationship with explicit cardinality. "one_to_many" = each record here has many there and each
 * record there belongs to one here (e.g. Order → Order lines).
 */
export async function createRelationship(ctx: Ctx, input: { fromTableId: string; toTableId: string; name: string; inverseName?: string; cardinality: Cardinality }) {
  const singleHere = input.cardinality === "one_to_one" || input.cardinality === "many_to_one";
  const singleThere = input.cardinality === "one_to_one" || input.cardinality === "one_to_many";
  const f = await createField(ctx, input.fromTableId, { name: input.name, type: "link", options: { linkedTableId: input.toTableId, singleRecord: singleHere || undefined } as FieldOptions, inverse: { name: input.inverseName, singleRecord: singleThere } });
  return { fieldId: f.id };
}

/** Junction table (many-to-many with its own attributes): e.g. Enrolments between Students and Courses. */
export async function createJunction(ctx: Ctx, input: { aTableId: string; bTableId: string; name: string; attributes?: { name: string; type: FieldType }[] }) {
  const [a] = await db.select().from(baseTables).where(and(eq(baseTables.id, input.aTableId), eq(baseTables.orgId, ctx.orgId))).limit(1);
  const [b] = await db.select().from(baseTables).where(and(eq(baseTables.id, input.bTableId), eq(baseTables.orgId, ctx.orgId))).limit(1);
  if (!a || !b || a.baseId !== b.baseId) throw invalid("Choose two tables in the same base.");
  requireRole(await baseAccess(ctx, a.baseId), "creator", "create tables");
  const t = await createTable(ctx, a.baseId, input.name);
  await createRelationship(ctx, { fromTableId: t.id, toTableId: a.id, name: a.name.replace(/s$/, ""), inverseName: input.name, cardinality: "many_to_one" });
  await createRelationship(ctx, { fromTableId: t.id, toTableId: b.id, name: b.name.replace(/s$/, ""), inverseName: input.name, cardinality: "many_to_one" });
  for (const at of (input.attributes ?? []).slice(0, 10)) await createField(ctx, t.id, { name: at.name, type: at.type });
  return { tableId: t.id };
}

/** The base's relationship graph: tables, fields, links with cardinality, and what depends on what. */
export async function relationshipGraph(ctx: Ctx, baseId: string) {
  const { role } = await baseAccess(ctx, baseId);
  const tables = await db.select().from(baseTables).where(and(eq(baseTables.baseId, baseId), eq(baseTables.orgId, ctx.orgId), isNull(baseTables.archivedAt))).orderBy(baseTables.sortOrder);
  const ids = tables.map((t) => t.id);
  const fields = ids.length ? (await db.select().from(baseFields).where(and(inArray(baseFields.tableId, ids), isNull(baseFields.archivedAt)))).map((f) => ({ ...asLite(f), tableId: f.tableId })).filter((f) => fieldVisible(role, f)) : [];
  const counts = ids.length ? await db.execute(sqlCount(ids)) as unknown as { table_id: string; n: number }[] : [];
  const autos = await db.select({ id: baseAutomations.id, name: baseAutomations.name, trigger: baseAutomations.trigger }).from(baseAutomations).where(and(eq(baseAutomations.baseId, baseId), isNull(baseAutomations.archivedAt)));
  const links: { id: string; from: string; to: string; name: string; inverseId?: string; inverseName?: string; cardinality: Cardinality; self: boolean }[] = [];
  const seen = new Set<string>();
  for (const f of fields.filter((x) => x.type === "link")) {
    if (seen.has(f.id)) continue;
    const inv = fields.find((x) => x.id === f.options.inverseFieldId);
    if (inv) seen.add(inv.id);
    const a = !!f.options.singleRecord, b = !!inv?.options.singleRecord;
    links.push({ id: f.id, from: f.tableId, to: String(f.options.linkedTableId), name: f.name, inverseId: inv?.id, inverseName: inv?.name, cardinality: a && b ? "one_to_one" : a ? "many_to_one" : b ? "one_to_many" : "many_to_many", self: f.tableId === f.options.linkedTableId });
  }
  const deps = fields.filter((f) => ["lookup", "rollup", "count"].includes(f.type)).map((f) => ({ fieldId: f.id, tableId: f.tableId, via: f.options.linkFieldId, target: f.options.targetFieldId, conditional: !!f.options.conditions }));
  return {
    tables: tables.map((t) => ({ id: t.id, name: t.name, primaryFieldId: t.primaryFieldId, records: counts.find((c) => c.table_id === t.id)?.n ?? 0, fields: fields.filter((f) => f.tableId === t.id).map((f) => ({ id: f.id, name: f.name, type: f.type, computed: isComputed(f.type), linkedTableId: f.type === "link" ? f.options.linkedTableId : undefined })) })),
    links, deps,
    automations: autos.map((a) => ({ id: a.id, name: a.name, tableId: (a.trigger as { tableId?: string })?.tableId })),
  };
}
function sqlCount(ids: string[]) {
  return sqlTag`select table_id, count(*)::int as n from base_records where deleted_at is null and table_id = any(${`{${ids.join(",")}}`}::uuid[]) group by table_id`;
}

/** Likely duplicates: records whose chosen fields match (case- and space-insensitive). */
export async function findDuplicates(ctx: Ctx, tableId: string, fieldIds: string[]) {
  const { access } = await tableContext(ctx, tableId);
  if (!fieldIds.length || fieldIds.length > 3) throw invalid("Choose one to three fields to compare.");
  const r = await runView(ctx, access.role, tableId, {}, {});
  const fs = fieldIds.map((id) => r.fields.find((f) => f.id === id)).filter(Boolean) as typeof r.fields;
  if (fs.length !== fieldIds.length) throw invalid("A chosen field isn't available.");
  const groups = new Map<string, string[]>();
  for (const row of r.rows) {
    const parts = fs.map((f) => cellText(f as never, row.values[f.id]).trim().toLowerCase().replace(/\s+/g, " "));
    if (parts.every((p) => !p)) continue;
    const k = parts.join("\u0001");
    groups.set(k, [...(groups.get(k) ?? []), row.id]);
  }
  const [t] = await db.select().from(baseTables).where(eq(baseTables.id, tableId)).limit(1);
  return [...groups.entries()].filter(([, ids]) => ids.length > 1).slice(0, 100).map(([k, ids]) => ({ key: k.split("\u0001").join(" · "), records: ids.map((id) => ({ id, title: titleOf(r.fields as Lite[], t.primaryFieldId, r.rows.find((x) => x.id === id)!.values) })) }));
}

/**
 * Merge duplicates into one record, safely: empty fields of the kept record are filled from the others,
 * every link to the merged records is moved to the kept one (reciprocal links stay consistent), then the
 * merged records go to the recycle bin (restorable). One transaction per record write; audited.
 */
export async function mergeRecords(ctx: Ctx, tableId: string, keepId: string, mergeIds: string[]) {
  const { table, access } = await tableContext(ctx, tableId);
  requireRole(access, table.permissions?.edit ?? "editor", "merge records");
  requireRole(access, table.permissions?.delete ?? "editor", "merge records");
  const others = [...new Set(mergeIds)].filter((x) => x !== keepId);
  if (!others.length || others.length > 20) throw invalid("Choose 1–20 records to merge into the kept one.");
  const r = await runView(ctx, access.role, tableId, {}, { recordIds: [keepId, ...others], limit: 25 });
  if (r.rows.length !== others.length + 1) throw notFound("Some records aren't available.");
  const raw = await db.select().from(baseRecords).where(and(inArray(baseRecords.id, [keepId, ...others]), eq(baseRecords.tableId, tableId)));
  const keep = raw.find((x) => x.id === keepId)!;
  const fields = (await fieldsOf(tableId)).filter((f) => !isComputed(f.type) && f.type !== "button" && atLeast(access.role, f.permissions?.edit ?? "editor"));
  const patch: Record<string, unknown> = {};
  for (const f of fields) {
    const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
    if (f.type === "link" || f.type === "attachment" || f.type === "multipleSelects" || f.type === "user") {
      const all = [keep, ...raw.filter((x) => x.id !== keepId)].flatMap((x) => (Array.isArray(x.data[f.id]) ? (x.data[f.id] as unknown[]) : []));
      const uniq = f.type === "attachment" ? [...new Map(all.map((a) => [(a as { id: string }).id, a])).values()] : [...new Set(all.map(String))];
      const merged = f.type === "link" ? (uniq as string[]).filter((id) => !others.includes(id) && id !== keepId) : uniq;
      if (JSON.stringify(merged) !== JSON.stringify(keep.data[f.id] ?? [])) patch[f.id] = f.type === "link" && f.options.singleRecord ? merged.slice(0, 1) : merged;
    } else if (empty(keep.data[f.id])) {
      const donor = raw.find((x) => x.id !== keepId && !empty(x.data[f.id]));
      if (donor) patch[f.id] = donor.data[f.id];
    }
  }
  // Links pointing at the merged records from their link fields' other side are moved with the patch above
  // (reciprocal sync); clear the merged records' own links first so single-record limits don't clash.
  for (const o of raw.filter((x) => x.id !== keepId)) {
    const clear = Object.fromEntries(fields.filter((f) => f.type === "link" && Array.isArray(o.data[f.id]) && (o.data[f.id] as unknown[]).length).map((f) => [f.id, []]));
    if (Object.keys(clear).length) await updateRecord(ctx, o.id, clear);
  }
  if (Object.keys(patch).length) await updateRecord(ctx, keepId, patch);
  const { deleteRecords } = await import("./records");
  await deleteRecords(ctx, others);
  await audit(db, ctx, "merge_records", "base_tables", tableId, { meta: { keep: keepId, merged: others } });
  return { kept: keepId, merged: others.length };
}

/**
 * What depends on a field (shown before deleting or changing it): derived fields, formulas, conditional
 * relations, link filters, views, forms, automations and apps that mention it.
 */
export async function fieldDependents(ctx: Ctx, fieldId: string) {
  const [f] = await db.select().from(baseFields).where(and(eq(baseFields.id, fieldId), eq(baseFields.orgId, ctx.orgId), isNull(baseFields.archivedAt))).limit(1);
  if (!f) throw notFound();
  const { table } = await tableContext(ctx, f.tableId);
  const like = `%${fieldId}%`;
  const { apps } = await import("@/db/schema");
  const [derived, views, autos, appRows] = await Promise.all([
    db.select({ id: baseFields.id, name: baseFields.name, type: baseFields.type, tableId: baseFields.tableId }).from(baseFields).where(and(eq(baseFields.orgId, ctx.orgId), isNull(baseFields.archivedAt), sqlTag`${baseFields.id} <> ${fieldId}`, sqlTag`${baseFields.options}::text like ${like}`)),
    db.select({ id: baseViews.id, name: baseViews.name, type: baseViews.type }).from(baseViews).where(and(eq(baseViews.tableId, f.tableId), isNull(baseViews.archivedAt), sqlTag`${baseViews.config}::text like ${like}`)),
    db.select({ id: baseAutomations.id, name: baseAutomations.name }).from(baseAutomations).where(and(eq(baseAutomations.baseId, table.baseId), isNull(baseAutomations.archivedAt), sqlTag`(${baseAutomations.trigger}::text || ${baseAutomations.actions}::text) like ${like}`)),
    db.select({ id: apps.id, name: apps.name }).from(apps).where(and(eq(apps.baseId, table.baseId), isNull(apps.archivedAt), sqlTag`${apps.draft}::text like ${like}`)),
  ]);
  const tables = new Map((await db.select({ id: baseTables.id, name: baseTables.name }).from(baseTables).where(eq(baseTables.baseId, table.baseId))).map((t) => [t.id, t.name]));
  return {
    derived: derived.map((d) => ({ id: d.id, name: d.name, type: d.type, table: tables.get(d.tableId) ?? "another base", removedWithIt: ["lookup", "rollup", "count"].includes(d.type) })),
    views: views.filter((v) => v.type !== "form").map((v) => ({ id: v.id, name: v.name })),
    forms: views.filter((v) => v.type === "form").map((v) => ({ id: v.id, name: v.name })),
    automations: autos, apps: appRows,
  };
}

/** Restore a deleted field (and the link's reverse side). Values were never removed from records. */
export async function restoreField(ctx: Ctx, fieldId: string) {
  const [f] = await db.select().from(baseFields).where(and(eq(baseFields.id, fieldId), eq(baseFields.orgId, ctx.orgId))).limit(1);
  if (!f || !f.archivedAt) throw notFound("Deleted field not found.");
  const { access } = await tableContext(ctx, f.tableId);
  requireRole(access, "creator", "restore fields");
  const live = await db.select({ name: baseFields.name }).from(baseFields).where(and(eq(baseFields.tableId, f.tableId), isNull(baseFields.archivedAt)));
  if (live.some((x) => x.name.toLowerCase() === f.name.toLowerCase())) throw invalid(`A field called “${f.name}” exists now. Rename it first.`);
  const ids = [fieldId, ...((f.options as FieldOptions).inverseFieldId && f.type === "link" ? [(f.options as FieldOptions).inverseFieldId!] : [])];
  await db.update(baseFields).set({ archivedAt: null }).where(inArray(baseFields.id, ids));
  await audit(db, ctx, "restore_field", "base_fields", fieldId, { meta: { name: f.name } });
}

/** Recently deleted fields of a table (restorable). */
export async function deletedFields(ctx: Ctx, tableId: string) {
  const { access } = await tableContext(ctx, tableId);
  requireRole(access, "creator", "see deleted fields");
  const rows = await db.select({ id: baseFields.id, name: baseFields.name, type: baseFields.type, archivedAt: baseFields.archivedAt }).from(baseFields).where(and(eq(baseFields.tableId, tableId), sqlTag`${baseFields.archivedAt} is not null`));
  return rows.sort((a, b) => +b.archivedAt! - +a.archivedAt!).slice(0, 50).map((r) => ({ id: r.id, name: r.name, type: r.type, deletedAt: r.archivedAt!.toISOString() }));
}
