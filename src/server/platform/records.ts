/**
 * Records: create / update / delete / restore with two-way link sync, cell-level revision history,
 * row colours, ordering, comments and automation events. All writes respect table + field rules.
 */
import { and, asc, desc, eq, inArray, isNull, isNotNull, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { baseFields, baseRecords, baseTables, recordComments, recordRevisions, users } from "@/db/schema";
import { COLORS, coerceValue, isComputed, type FieldDefLite, type FieldOptions, type FieldType } from "@/lib/platform/fields";
import type { Ctx } from "../auth/context";
import { audit, emit } from "../audit";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { atLeast, fieldEditable, fieldVisible, requireRole } from "./access";
import { tableContext } from "./schema";
import { assertRecordAllowed } from "./record-policy";

type Tx = DbOrTx;
type Values = Record<string, unknown>;

async function fieldsOf(tx: Tx, tableId: string): Promise<FieldDefLite[]> {
  return (await tx.select().from(baseFields).where(and(eq(baseFields.tableId, tableId), isNull(baseFields.archivedAt))).orderBy(asc(baseFields.sortOrder)))
    .map((f) => ({ id: f.id, name: f.name, type: f.type as FieldType, options: f.options as FieldOptions, permissions: f.permissions }));
}

/** Validate a patch keyed by field id OR field name; returns coerced values keyed by id. */
function preparePatch(role: string, fields: FieldDefLite[], patch: Values): Values {
  const out: Values = {}; const errors: Record<string, string> = {};
  for (const [k, raw] of Object.entries(patch)) {
    const f = fields.find((x) => x.id === k) ?? fields.find((x) => x.name === k);
    if (!f) { errors[k] = "Unknown field"; continue; }
    if (!fieldVisible(role, f) || !fieldEditable(role, f)) { errors[f.name] = "You can't edit this field"; continue; }
    if (isComputed(f.type)) { errors[f.name] = "Calculated automatically"; continue; }
    try { out[f.id] = coerceValue(f, raw); } catch (e) { errors[f.name] = (e as Error).message; }
  }
  if (Object.keys(errors).length) throw invalid(Object.values(errors)[0], errors);
  return out;
}

const isEmptyValue = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

/**
 * Field constraints on the record's final values: required, validation rules and uniqueness.
 * Imports skip "required" (source data may be incomplete) but never uniqueness or validation.
 */
async function enforceConstraints(tx: Tx, tableId: string, fields: FieldDefLite[], data: Values, recordId: string | null, origin: string) {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const o = f.options ?? {}; const v = data[f.id];
    if (o.required && origin !== "import" && !isComputed(f.type) && isEmptyValue(v) && f.type !== "checkbox") { errors[f.name] = `${f.name} is required.`; continue; }
    if (isEmptyValue(v) || !o.validation) continue;
    const r = o.validation; const msg = r.message?.trim();
    if (typeof v === "number") {
      if (r.min !== undefined && v < r.min) errors[f.name] = msg || `${f.name} must be at least ${r.min}.`;
      else if (r.max !== undefined && v > r.max) errors[f.name] = msg || `${f.name} must be at most ${r.max}.`;
    } else if (typeof v === "string") {
      if (r.minLength !== undefined && v.length < r.minLength) errors[f.name] = msg || `${f.name} must be at least ${r.minLength} characters.`;
      else if (r.maxLength !== undefined && v.length > r.maxLength) errors[f.name] = msg || `${f.name} must be at most ${r.maxLength} characters.`;
      else if (r.pattern) { let ok = true; try { ok = new RegExp(r.pattern).test(v); } catch { ok = true; } if (!ok) errors[f.name] = msg || `${f.name} isn't in the expected format.`; }
    }
  }
  if (Object.keys(errors).length) throw invalid(Object.values(errors)[0], errors);
  for (const f of fields.filter((x) => x.options?.unique && !isComputed(x.type) && !isEmptyValue(data[x.id]))) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`unique:${tableId}:${f.id}`}))`);
    const [dup] = await tx.select({ id: baseRecords.id }).from(baseRecords).where(and(eq(baseRecords.tableId, tableId), isNull(baseRecords.deletedAt), sql`${baseRecords.data} -> ${f.id} = ${JSON.stringify(data[f.id])}::jsonb`, ...(recordId ? [sql`${baseRecords.id} <> ${recordId}::uuid`] : []))).limit(1);
    if (dup) throw conflict(`${f.name} must be unique — another record already has this value.`);
  }
}

/** Defaults for fields the caller didn't set (never overriding an explicit value). */
function withDefaults(fields: FieldDefLite[], vals: Values): Values {
  const out = { ...vals };
  for (const f of fields) if (f.options?.defaultValue !== undefined && !(f.id in out) && !isComputed(f.type)) { try { out[f.id] = coerceValue(f, f.options.defaultValue); } catch { /* invalid default: ignore */ } }
  return out;
}

async function assertLinkTargets(tx: Tx, fields: FieldDefLite[], vals: Values, ctx?: Ctx) {
  for (const f of fields.filter((x) => x.type === "link" && x.id in vals)) {
    const ids = (vals[f.id] as string[]) ?? [];
    if (!ids.length) continue;
    const ok = await tx.select({ id: baseRecords.id }).from(baseRecords).where(and(eq(baseRecords.tableId, f.options.linkedTableId!), inArray(baseRecords.id, ids), isNull(baseRecords.deletedAt)));
    if (ok.length !== new Set(ids).size) throw invalid(`${f.name}: some linked records no longer exist`);
    // Shared datasets from another base: the writer must be able to see each referenced record there.
    if (f.options.crossBase && ctx && ctx.via !== "system") {
      const { runView } = await import("./query");
      const { tableContext: tc } = await import("./schema");
      const { access } = await tc(ctx, f.options.linkedTableId!).catch(() => { throw forbidden(`${f.name}: you don't have access to the shared dataset.`); });
      const seen = await runView(ctx, access.role, f.options.linkedTableId!, {}, { recordIds: ids, limit: 500 });
      if (seen.rows.length !== new Set(ids).size) throw forbidden(`${f.name}: some records of the shared dataset aren't available to you.`);
    }
  }
}

/**
 * Mirror link changes onto the inverse field of each affected record, enforcing cardinality: when the
 * inverse side allows only one record (one-to-many / one-to-one), a target already linked elsewhere is
 * refused. Targets are row-locked first, so two concurrent writers can't both claim the same record.
 */
async function syncInverse(tx: Tx, f: FieldDefLite, recordId: string, before: string[], after: string[]) {
  const inv = f.options.inverseFieldId; if (!inv) return;
  const added = after.filter((x) => !before.includes(x)), removed = before.filter((x) => !after.includes(x));
  if (added.length) {
    const [invField] = await tx.select({ name: baseFields.name, options: baseFields.options }).from(baseFields).where(eq(baseFields.id, inv)).limit(1);
    if ((invField?.options as FieldOptions | undefined)?.singleRecord) {
      const locked = await tx.select({ id: baseRecords.id, data: baseRecords.data }).from(baseRecords).where(inArray(baseRecords.id, added)).orderBy(baseRecords.id).for("update");
      for (const t of locked) {
        const cur = ((t.data as Record<string, unknown>)[inv] as string[] | undefined) ?? [];
        if (cur.some((x) => x !== recordId)) throw conflict(`${f.name}: that record is already linked through “${invField!.name}”, which allows only one. Unlink it there first.`);
      }
    }
  }
  for (const id of added) await tx.execute(sql`update base_records set data = jsonb_set(data, ${`{${inv}}`}::text[], (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(coalesce(data -> ${inv}, '[]'::jsonb) || ${JSON.stringify([recordId])}::jsonb) x)), updated_at = now() where id = ${id}`);
  for (const id of removed) await tx.execute(sql`update base_records set data = jsonb_set(data, ${`{${inv}}`}::text[], (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements_text(coalesce(data -> ${inv}, '[]'::jsonb)) x where x <> ${recordId})), updated_at = now() where id = ${id}`);
}

async function nextAutonumber(tx: Tx, tableId: string) {
  const [{ seq }] = await tx.update(baseTables).set({ autonumberSeq: sql`${baseTables.autonumberSeq} + 1` }).where(eq(baseTables.id, tableId)).returning({ seq: baseTables.autonumberSeq });
  return seq;
}

export async function createRecords(ctx: Ctx, tableId: string, rows: Values[], opts: { tx?: Tx; afterRecordId?: string; origin?: "user" | "import" | "system"; skipPermission?: boolean; automationDepth?: number; formViewId?: string } = {}) {
  const run = async (tx: Tx) => {
    const { table, access } = await tableContext(ctx, tableId, tx);
    if (!opts.skipPermission) { requireRole(access, table.permissions?.create ?? "editor", "add records to this table"); }
    const role = opts.skipPermission ? "owner" : access.role;
    const fields = await fieldsOf(tx, tableId);
    let base = 0;
    if (opts.afterRecordId) { const [a] = await tx.select({ s: baseRecords.sortOrder }).from(baseRecords).where(eq(baseRecords.id, opts.afterRecordId)).limit(1); base = a?.s ?? 0; }
    const created: string[] = [];
    for (const [i, row] of rows.entries()) {
      const vals = withDefaults(fields, preparePatch(role, fields, row));
      await assertLinkTargets(tx, fields, vals, ctx);
      await enforceConstraints(tx, tableId, fields, vals, null, opts.origin ?? "user");
      const seq = await nextAutonumber(tx, tableId);
      const sortOrder = opts.afterRecordId ? base + (i + 1) / (rows.length + 1) : seq;
      const [r] = await tx.insert(baseRecords).values({ orgId: ctx.orgId, tableId, data: vals, autonumber: seq, sortOrder, createdBy: ctx.userId, updatedBy: ctx.userId }).returning();
      for (const f of fields.filter((x) => x.type === "link" && x.id in vals)) await syncInverse(tx, f, r.id, [], (vals[f.id] as string[]) ?? []);
      await tx.insert(recordRevisions).values({ orgId: ctx.orgId, recordId: r.id, tableId, action: "create", changes: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, { from: null, to: v }])), actorUserId: ctx.userId, actorLabel: ctx.name });
      await emit(tx, { orgId: ctx.orgId, type: "record.created", entityType: "base_records", entityId: r.id, idempotencyKey: `record.created:${r.id}`, origin: opts.origin ?? "user", actorUserId: ctx.userId, payload: { ...(opts.formViewId ? { formViewId: opts.formViewId } : {}), tableId, baseId: table.baseId, values: vals, depth: opts.automationDepth ?? 0 } });
      created.push(r.id);
    }
    if (created.length > 1) await audit(tx, ctx, "create_records", "base_tables", tableId, { meta: { count: created.length } });
    return created;
  };
  return opts.tx ? run(opts.tx) : db.transaction(run);
}

/** Empty-ish values compare equal (null, undefined, "", false, []), so "unchanged" isn't a false conflict. */
const norm = (v: unknown) => (v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length) ? null : v);
const sameValue = (a: unknown, b: unknown) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

export async function updateRecord(ctx: Ctx, recordId: string, patch: Values, opts: { tx?: Tx; expectedVersion?: number; expectedValues?: Values; automationDepth?: number; origin?: "user" | "import" | "system" } = {}) {
  const run = async (tx: Tx) => {
    // Row lock: concurrent writers to the same record are serialised, then checked below.
    const [cur] = await tx.select().from(baseRecords).where(and(eq(baseRecords.id, recordId), eq(baseRecords.orgId, ctx.orgId), isNull(baseRecords.deletedAt))).for("update").limit(1);
    if (!cur) throw notFound("Record not found.");
    if (opts.expectedVersion !== undefined && cur.version !== opts.expectedVersion) throw conflict("This record changed while you were editing. Your view has been refreshed.");
    // Per-cell optimistic check: other fields may change freely; the edited cell must still hold what the editor saw.
    for (const [k, expected] of Object.entries(opts.expectedValues ?? {})) {
      if (k in patch && !sameValue(cur.data[k], expected) && !sameValue(cur.data[k], patch[k])) throw conflict("Someone else just changed this cell. The latest value has been loaded — re-apply your edit if it's still needed.");
    }
    const { table, access } = await tableContext(ctx, cur.tableId, tx);
    requireRole(access, table.permissions?.edit ?? "editor", "edit records in this table");
    await assertRecordAllowed(ctx, access.role, table.permissions, cur, "edit", tx);
    const fields = await fieldsOf(tx, cur.tableId);
    const vals = preparePatch(access.role, fields, patch);
    await assertLinkTargets(tx, fields, vals, ctx);
    await enforceConstraints(tx, cur.tableId, fields, { ...cur.data, ...vals }, cur.id, opts.origin ?? "user");
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [k, v] of Object.entries(vals)) if (JSON.stringify(cur.data[k] ?? null) !== JSON.stringify(v ?? null)) changes[k] = { from: cur.data[k] ?? null, to: v };
    if (!Object.keys(changes).length) return cur;
    const next = { ...cur.data, ...Object.fromEntries(Object.entries(changes).map(([k, c]) => [k, c.to])) };
    const [row] = await tx.update(baseRecords).set({ data: next, updatedAt: new Date(), updatedBy: ctx.userId, version: cur.version + 1 }).where(eq(baseRecords.id, recordId)).returning();
    for (const f of fields.filter((x) => x.type === "link" && x.id in changes)) await syncInverse(tx, f, recordId, (changes[f.id].from as string[]) ?? [], (changes[f.id].to as string[]) ?? []);
    await tx.insert(recordRevisions).values({ orgId: ctx.orgId, recordId, tableId: cur.tableId, action: "update", changes, actorUserId: ctx.userId, actorLabel: ctx.name });
    await emit(tx, { orgId: ctx.orgId, type: "record.updated", entityType: "base_records", entityId: recordId, idempotencyKey: `record.updated:${recordId}:v${row.version}`, origin: opts.origin ?? (opts.automationDepth ? "system" : "user"), actorUserId: ctx.userId,
      payload: { tableId: cur.tableId, baseId: table.baseId, changed: Object.keys(changes), values: Object.fromEntries(Object.entries(changes).map(([k, c]) => [k, c.to])), depth: opts.automationDepth ?? 0 } });
    return row;
  };
  return opts.tx ? run(opts.tx) : db.transaction(run);
}

/** Bulk cell writes (paste, fill, batch edit) in one transaction. */
export async function updateCells(ctx: Ctx, cells: { recordId: string; fieldId: string; value: unknown; expected?: unknown }[]) {
  if (cells.length > 5000) throw invalid("Too many cells at once (max 5,000).");
  const byRecord = new Map<string, { patch: Values; expected: Values }>();
  for (const c of cells) {
    const e = byRecord.get(c.recordId) ?? { patch: {}, expected: {} };
    e.patch[c.fieldId] = c.value;
    if ("expected" in c) e.expected[c.fieldId] = c.expected;
    byRecord.set(c.recordId, e);
  }
  await db.transaction(async (tx) => { for (const [id, e] of byRecord) await updateRecord(ctx, id, e.patch, { tx, expectedValues: e.expected }); });
  return byRecord.size;
}

export async function deleteRecords(ctx: Ctx, ids: string[], restore = false) {
  if (!ids.length) return 0;
  return db.transaction(async (tx) => {
    const recs = await tx.select().from(baseRecords).where(and(eq(baseRecords.orgId, ctx.orgId), inArray(baseRecords.id, ids), restore ? isNotNull(baseRecords.deletedAt) : isNull(baseRecords.deletedAt)));
    for (const r of recs) {
      const { table, access } = await tableContext(ctx, r.tableId, tx);
      requireRole(access, table.permissions?.delete ?? "editor", "delete records in this table");
      await assertRecordAllowed(ctx, access.role, table.permissions, r, "edit", tx);
      const fields = await fieldsOf(tx, r.tableId);
      // Deleting removes this record from the other side of its links; restoring puts it back.
      for (const f of fields.filter((x) => x.type === "link")) { const linked = (r.data[f.id] as string[]) ?? []; await syncInverse(tx, f, r.id, restore ? [] : linked, restore ? linked : []); }
      await tx.update(baseRecords).set({ deletedAt: restore ? null : new Date(), updatedAt: new Date(), updatedBy: ctx.userId }).where(eq(baseRecords.id, r.id));
      await tx.insert(recordRevisions).values({ orgId: ctx.orgId, recordId: r.id, tableId: r.tableId, action: restore ? "restore" : "delete", changes: {}, actorUserId: ctx.userId, actorLabel: ctx.name });
    }
    await audit(tx, ctx, restore ? "restore_records" : "delete_records", "base_records", null, { meta: { count: recs.length } });
    return recs.length;
  });
}

export async function setRowColor(ctx: Ctx, ids: string[], color: string | null) {
  if (color && !COLORS.includes(color as never)) throw invalid("Unknown colour");
  for (const id of ids.slice(0, 1000)) {
    const [r] = await db.select().from(baseRecords).where(and(eq(baseRecords.id, id), eq(baseRecords.orgId, ctx.orgId))).limit(1);
    if (!r) continue;
    const { table, access } = await tableContext(ctx, r.tableId);
    requireRole(access, table.permissions?.edit ?? "editor", "colour records");
    await assertRecordAllowed(ctx, access.role, table.permissions, r, "edit");
    await db.update(baseRecords).set({ rowColor: color }).where(eq(baseRecords.id, id));
  }
}

/** Manual ordering (drag in grid/kanban): place record between neighbours. */
export async function moveRecord(ctx: Ctx, recordId: string, beforeId: string | null, afterId: string | null) {
  const [r] = await db.select().from(baseRecords).where(and(eq(baseRecords.id, recordId), eq(baseRecords.orgId, ctx.orgId))).limit(1);
  if (!r) throw notFound();
  const { access, table } = await tableContext(ctx, r.tableId); requireRole(access, "editor", "reorder records");
  await assertRecordAllowed(ctx, access.role, table.permissions, r, "edit");
  const get = async (id: string | null) => (id ? (await db.select({ s: baseRecords.sortOrder }).from(baseRecords).where(eq(baseRecords.id, id)).limit(1))[0]?.s ?? null : null);
  const [b, a] = [await get(beforeId), await get(afterId)];
  const s = b !== null && a !== null ? (b + a) / 2 : b !== null ? b + 1 : a !== null ? a - 1 : r.sortOrder;
  await db.update(baseRecords).set({ sortOrder: s }).where(eq(baseRecords.id, recordId));
}

// ───────────── History & comments ─────────────

async function recordAccess(ctx: Ctx, recordId: string) {
  const [r] = await db.select().from(baseRecords).where(and(eq(baseRecords.id, recordId), eq(baseRecords.orgId, ctx.orgId))).limit(1);
  if (!r) throw notFound("Record not found.");
  const tc = await tableContext(ctx, r.tableId);
  await assertRecordAllowed(ctx, tc.access.role, tc.table.permissions, r, "read");
  return { record: r, ...tc };
}

export async function recordHistory(ctx: Ctx, recordId: string) {
  const { access, record } = await recordAccess(ctx, recordId);
  const fields = await fieldsOf(db, record.tableId);
  const hidden = new Set(fields.filter((f) => !fieldVisible(access.role, f)).map((f) => f.id));
  const revs = await db.select().from(recordRevisions).where(eq(recordRevisions.recordId, recordId)).orderBy(desc(recordRevisions.at)).limit(200);
  return revs.map((r) => ({ id: r.id, action: r.action, actor: r.actorLabel, at: r.at.toISOString(), changes: Object.fromEntries(Object.entries(r.changes).filter(([k]) => !hidden.has(k))) }));
}

export async function addComment(ctx: Ctx, recordId: string, body: string) {
  const { access, table } = await recordAccess(ctx, recordId);
  if (!atLeast(access.role, "commenter")) throw forbidden("You need commenter access to comment.");
  const text = body.trim(); if (!text || text.length > 10_000) throw invalid("Comments must be 1–10,000 characters.");
  const mentions = [...text.matchAll(/@\[[^\]]+\]\(([0-9a-f-]{36})\)/g)].map((m) => m[1]);
  const [c] = await db.insert(recordComments).values({ orgId: ctx.orgId, recordId, body: text, mentions, createdBy: ctx.userId }).returning();
  await audit(db, ctx, "comment", "base_records", recordId, { meta: { commentId: c.id, tableId: table.id } });
  return c;
}

export async function listComments(ctx: Ctx, recordId: string) {
  await recordAccess(ctx, recordId);
  return db.select({ id: recordComments.id, body: recordComments.body, createdAt: recordComments.createdAt, editedAt: recordComments.editedAt, author: users.name, authorId: recordComments.createdBy })
    .from(recordComments).leftJoin(users, eq(users.id, recordComments.createdBy)).where(and(eq(recordComments.recordId, recordId), isNull(recordComments.deletedAt))).orderBy(asc(recordComments.createdAt));
}

export async function deleteComment(ctx: Ctx, commentId: string) {
  const [c] = await db.select().from(recordComments).where(and(eq(recordComments.id, commentId), eq(recordComments.orgId, ctx.orgId))).limit(1);
  if (!c) throw notFound();
  const { access } = await recordAccess(ctx, c.recordId);
  if (c.createdBy !== ctx.userId && !atLeast(access.role, "creator")) throw forbidden("You can only delete your own comments.");
  await db.update(recordComments).set({ deletedAt: new Date() }).where(eq(recordComments.id, commentId));
}

export async function commentCounts(ctx: Ctx, recordIds: string[]) {
  if (!recordIds.length) return {};
  const rows = await db.select({ id: recordComments.recordId, n: sql<number>`count(*)::int` }).from(recordComments).where(and(eq(recordComments.orgId, ctx.orgId), inArray(recordComments.recordId, recordIds), isNull(recordComments.deletedAt))).groupBy(recordComments.recordId);
  return Object.fromEntries(rows.map((r) => [r.id, r.n]));
}

// ───────────── Sharing (record-level policies) & recycle bin ─────────────

/** Share one record with a workspace member (tables with a record-level policy). Needs edit rights on the record. */
export async function shareRecord(ctx: Ctx, recordId: string, userId: string, role: "reader" | "editor") {
  const { record, table, access } = await recordAccess(ctx, recordId);
  requireRole(access, table.permissions?.edit ?? "editor", "share records");
  await assertRecordAllowed(ctx, access.role, table.permissions, record, "edit");
  if (!["reader", "editor"].includes(role)) throw invalid("Share as reader or editor.");
  const { memberships } = await import("@/db/schema");
  const [m] = await db.select().from(memberships).where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, userId), isNull(memberships.disabledAt))).limit(1);
  if (!m || m.platformRole === "portal") throw invalid("You can only share with members of this workspace.");
  if (role === "editor" && !atLeast(m.platformRole, "editor")) throw invalid("That person's workspace role can't edit records.");
  const { recordShares } = await import("@/db/schema");
  await db.insert(recordShares).values({ orgId: ctx.orgId, recordId, userId, role, sharedBy: ctx.userId }).onConflictDoUpdate({ target: [recordShares.recordId, recordShares.userId], set: { role } });
  await audit(db, ctx, "share_record", "base_records", recordId, { meta: { userId, role } });
}

export async function unshareRecord(ctx: Ctx, recordId: string, userId: string) {
  const { record, table, access } = await recordAccess(ctx, recordId);
  await assertRecordAllowed(ctx, access.role, table.permissions, record, "edit");
  const { recordShares } = await import("@/db/schema");
  await db.delete(recordShares).where(and(eq(recordShares.recordId, recordId), eq(recordShares.userId, userId)));
  await audit(db, ctx, "unshare_record", "base_records", recordId, { meta: { userId } });
}

export async function listRecordShares(ctx: Ctx, recordId: string) {
  await recordAccess(ctx, recordId);
  const { recordShares } = await import("@/db/schema");
  return db.select({ userId: recordShares.userId, role: recordShares.role, name: users.name }).from(recordShares).innerJoin(users, eq(users.id, recordShares.userId)).where(eq(recordShares.recordId, recordId));
}

/**
 * Recycle bin: deleted records of a table (most recent first), visible to people who can delete in it and
 * subject to the record-level policy. Restoring goes through deleteRecords(..., restore = true).
 */
export async function listDeletedRecords(ctx: Ctx, tableId: string, limit = 100) {
  const { table, access } = await tableContext(ctx, tableId);
  requireRole(access, table.permissions?.delete ?? "editor", "see deleted records");
  const rows = await db.select().from(baseRecords).where(and(eq(baseRecords.tableId, tableId), isNotNull(baseRecords.deletedAt))).orderBy(desc(baseRecords.deletedAt)).limit(Math.min(limit, 500));
  const fields = await fieldsOf(db, tableId);
  const primary = fields.find((f) => f.id === table.primaryFieldId) ?? fields[0];
  const out = [];
  for (const r of rows) {
    try { await assertRecordAllowed(ctx, access.role, table.permissions, r, "edit"); } catch { continue; }
    out.push({ id: r.id, title: primary && fieldVisible(access.role, primary) ? String(r.data[primary.id] ?? "") || "Unnamed record" : "Record", deletedAt: r.deletedAt!.toISOString(), deletedBy: r.updatedBy });
  }
  return out;
}
