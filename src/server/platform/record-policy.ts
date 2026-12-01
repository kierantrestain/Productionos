/**
 * Record-level access policies (row security) layered on top of base/table/field permissions.
 *
 * A table may restrict which records people BELOW a role threshold (default: creator) can see and edit:
 *   - "own":             records they created;
 *   - "own_or_assigned": records they created OR where they appear in the chosen person field;
 * plus records explicitly shared with them (record_shares: reader or editor).
 * People at or above the threshold (creators, owners by default) see every record.
 *
 * Enforced on the server everywhere records are read or changed: views and API reads, search, single-record
 * reads, edits, deletes, comments, history and attachments. Aggregates are computed only over visible rows.
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { baseRecords, recordShares, type TablePermissions } from "@/db/schema";
import type { Ctx } from "../auth/context";
import { atLeast } from "./access";
import { forbidden, notFound } from "../errors";

export type RecordPolicy = NonNullable<TablePermissions["records"]>;

export function policyApplies(policy: RecordPolicy | undefined | null, role: string): policy is RecordPolicy {
  return !!policy && policy.mode !== "all" && !atLeast(role, (policy.appliesBelow ?? "creator") as never);
}

/** SQL predicate over base_records for the visible rows (used by the large-table fast path and lookups). */
export function policySql(ctx: Ctx, policy: RecordPolicy): SQL {
  const own = sql`${baseRecords.createdBy} = ${ctx.userId}::uuid`;
  const shared = sql`EXISTS (SELECT 1 FROM record_shares s WHERE s.record_id = ${baseRecords.id} AND s.user_id = ${ctx.userId}::uuid)`;
  const assigned = policy.mode === "own_or_assigned" && policy.assigneeFieldId ? sql`coalesce(${baseRecords.data} -> ${policy.assigneeFieldId}, '[]'::jsonb) ? ${ctx.userId}` : sql`false`;
  return sql`(${own} OR ${assigned} OR ${shared})`;
}

/** Ids of records explicitly shared with the caller (for in-memory filtering). */
export async function sharedIds(ctx: Ctx, recordIds: string[], tx: DbOrTx = db) {
  if (!recordIds.length) return new Map<string, string>();
  const rows = await tx.select({ id: recordShares.recordId, role: recordShares.role }).from(recordShares).where(and(eq(recordShares.userId, ctx.userId), inArray(recordShares.recordId, recordIds)));
  return new Map(rows.map((r) => [r.id, r.role]));
}

type Rec = { id: string; createdBy: string | null; data: Record<string, unknown> };
export function visibleUnderPolicy(ctx: Ctx, policy: RecordPolicy, r: Rec, shares: Map<string, string>) {
  if (r.createdBy === ctx.userId || shares.has(r.id)) return true;
  if (policy.mode === "own_or_assigned" && policy.assigneeFieldId) {
    const v = r.data[policy.assigneeFieldId];
    return Array.isArray(v) && v.some((x) => (typeof x === "string" ? x : (x as { id?: string })?.id) === ctx.userId);
  }
  return false;
}

/** Throws not-found (no existence leak) when the record isn't visible, forbidden when it's read-only for the caller. */
export async function assertRecordAllowed(ctx: Ctx, role: string, perms: TablePermissions | null | undefined, rec: Rec, need: "read" | "edit", tx: DbOrTx = db) {
  const policy = perms?.records;
  if (!policyApplies(policy, role)) return;
  const shares = await sharedIds(ctx, [rec.id], tx);
  if (!visibleUnderPolicy(ctx, policy, rec, shares)) throw notFound("Record not found.");
  if (need === "edit" && shares.get(rec.id) === "reader" && rec.createdBy !== ctx.userId && !(policy.mode === "own_or_assigned" && visibleUnderPolicy(ctx, policy, rec, new Map()))) throw forbidden("This record was shared with you read-only.");
}
