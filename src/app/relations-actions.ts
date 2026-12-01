"use server";
/** Relational Data Studio actions. Permission checks live in the services. */
import { revalidatePath } from "next/cache";
import { requireContext } from "@/server/auth/request";
import { toResult } from "@/server/errors";
import * as R from "@/server/platform/relations";
import type { FieldType } from "@/lib/platform/fields";

const done = () => revalidatePath("/", "layout");
export async function linkChoicesAction(fieldId: string, recordId: string | null, q: string) {
  return toResult(async () => R.linkChoices(await requireContext(), fieldId, recordId, q));
}
export async function relatedRecordsAction(tableId: string, recordId: string) {
  return toResult(async () => R.relatedRecords(await requireContext(), tableId, recordId));
}
export async function createRelatedAction(fieldId: string, recordId: string, values: Record<string, unknown>) {
  return toResult(async () => { const r = await R.createRelated(await requireContext(), fieldId, recordId, values); done(); return r; });
}
export async function bulkLinkAction(fieldId: string, recordIds: string[], targetIds: string[], mode: "add" | "replace" = "add") {
  return toResult(async () => { const r = await R.bulkLink(await requireContext(), fieldId, recordIds, targetIds, mode); done(); return r; });
}
export async function relationshipGraphAction(baseId: string) {
  return toResult(async () => R.relationshipGraph(await requireContext(), baseId));
}
export async function createRelationshipAction(input: { fromTableId: string; toTableId: string; name: string; inverseName?: string; cardinality: R.Cardinality }) {
  return toResult(async () => { const r = await R.createRelationship(await requireContext(), input); done(); return r; });
}
export async function createJunctionAction(input: { aTableId: string; bTableId: string; name: string; attributes?: { name: string; type: FieldType }[] }) {
  return toResult(async () => { const r = await R.createJunction(await requireContext(), input); done(); return r; });
}
export async function findDuplicatesAction(tableId: string, fieldIds: string[]) {
  return toResult(async () => R.findDuplicates(await requireContext(), tableId, fieldIds));
}
export async function mergeRecordsAction(tableId: string, keepId: string, mergeIds: string[]) {
  return toResult(async () => { const r = await R.mergeRecords(await requireContext(), tableId, keepId, mergeIds); done(); return r; });
}

/** Inline creation from a link picker: a new record in the linked table with just its primary field. */
export async function quickCreateLinkedAction(tableId: string, title: string) {
  return toResult(async () => {
    const ctx = await requireContext();
    const { tableContext } = await import("@/server/platform/schema");
    const { createRecords } = await import("@/server/platform/records");
    const { table } = await tableContext(ctx, tableId);
    if (!table.primaryFieldId) throw new Error("This table has no primary field.");
    const [id] = await createRecords(ctx, tableId, [{ [table.primaryFieldId]: title.slice(0, 500) }]);
    return { id };
  });
}

/** Collaborative views of a table (for a link field's "choose from view" setting). */
export async function tableViewsAction(tableId: string) {
  return toResult(async () => {
    const ctx = await requireContext();
    const { tableContext } = await import("@/server/platform/schema");
    await tableContext(ctx, tableId);
    const { db } = await import("@/db");
    const { baseViews } = await import("@/db/schema");
    const { and, eq, isNull } = await import("drizzle-orm");
    const rows = await db.select({ id: baseViews.id, name: baseViews.name, type: baseViews.type, owner: baseViews.ownerUserId }).from(baseViews).where(and(eq(baseViews.tableId, tableId), isNull(baseViews.archivedAt)));
    return rows.filter((v) => !v.owner && v.type !== "form").map((v) => ({ id: v.id, name: v.name }));
  });
}

/** Shared datasets in this organisation that the caller can open (excluding the given base). */
export async function sharedDatasetsAction(excludeBaseId: string) {
  return toResult(async () => {
    const ctx = await requireContext();
    const { db } = await import("@/db");
    const { baseTables, bases } = await import("@/db/schema");
    const { and, eq, isNull, ne, sql } = await import("drizzle-orm");
    const { baseRoles } = await import("@/server/platform/access");
    const rows = await db.select({ id: baseTables.id, name: baseTables.name, baseId: baseTables.baseId, baseName: bases.name }).from(baseTables).innerJoin(bases, eq(bases.id, baseTables.baseId))
      .where(and(eq(baseTables.orgId, ctx.orgId), ne(baseTables.baseId, excludeBaseId), isNull(baseTables.archivedAt), isNull(bases.archivedAt), sql`(${baseTables.permissions} -> 'shared' ->> 'enabled')::boolean is true`));
    const roles = await baseRoles(ctx, [...new Set(rows.map((r) => r.baseId))]);
    return rows.filter((r) => roles.has(r.baseId)).map((r) => ({ id: r.id, name: r.name, baseName: r.baseName }));
  });
}
export async function fieldDependentsAction(fieldId: string) {
  return toResult(async () => R.fieldDependents(await requireContext(), fieldId));
}
export async function restoreFieldAction(fieldId: string) {
  return toResult(async () => { await R.restoreField(await requireContext(), fieldId); done(); });
}
export async function deletedFieldsAction(tableId: string) {
  return toResult(async () => R.deletedFields(await requireContext(), tableId));
}
export async function adviseBaseAction(baseId: string) {
  return toResult(async () => { const { adviseBase } = await import("@/server/apps/advisor"); return adviseBase(await requireContext(), baseId); });
}
export async function applySuggestionAction(baseId: string, id: string) {
  return toResult(async () => { const { applySuggestion } = await import("@/server/apps/advisor"); const r = await applySuggestion(await requireContext(), baseId, id); done(); return r; });
}
