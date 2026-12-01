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
