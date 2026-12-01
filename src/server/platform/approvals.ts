/**
 * Human-in-the-loop approval queue. AI agents never write directly and automations never call external
 * URLs directly: they file an approval. On approval the action runs with the APPROVER's permissions
 * (so an approval can't escalate access), the outcome is stored, and everything is audited.
 */
import { safeFetcher } from "@/server/net/safe-fetch";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { baseApprovals } from "@/db/schema";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { forbidden, invalid, notFound } from "../errors";
import { atLeast, baseAccess } from "./access";
import { addComment, createRecords, deleteRecords, updateRecord } from "./records";

export type ApprovalKind = "create_record" | "update_record" | "add_comment" | "webhook" | "app_action" | "create_field" | "create_table" | "delete_records" | "app_patch" | "app_publish" | "automation_step";
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetcher = safeFetcher;
/** Test seam (mock-only). */
export function __setApprovalFetcher(f: Fetcher | null) { fetcher = f ?? safeFetcher; }

export async function fileApproval(input: { orgId: string; baseId: string; source: "agent" | "automation" | "mcp"; sourceId?: string; threadId?: string; requestedBy?: string | null; kind: ApprovalKind; payload: Record<string, unknown>; summary: string }) {
  const [row] = await db.insert(baseApprovals).values({ ...input, summary: input.summary.slice(0, 500), requestedBy: input.requestedBy ?? null }).returning();
  return row;
}

export async function listApprovals(ctx: Ctx, baseId: string, status: "pending" | "all" = "pending") {
  const { role } = await baseAccess(ctx, baseId);
  const rows = await db.select().from(baseApprovals).where(and(eq(baseApprovals.baseId, baseId), eq(baseApprovals.orgId, ctx.orgId), ...(status === "pending" ? [eq(baseApprovals.status, "pending")] : []))).orderBy(desc(baseApprovals.createdAt)).limit(100);
  // Creators see the whole queue; everyone else sees only what they asked for.
  return rows.filter((r) => atLeast(role, "creator") || r.requestedBy === ctx.userId);
}

export async function decideApproval(ctx: Ctx, id: string, approve: boolean) {
  const [a] = await db.select().from(baseApprovals).where(and(eq(baseApprovals.id, id), eq(baseApprovals.orgId, ctx.orgId))).limit(1);
  if (!a) throw notFound("Approval not found.");
  if (a.status !== "pending") throw invalid(`This request was already ${a.status}.`);
  // Approvals are a human decision: API/MCP tokens, automations and agents can never approve anything.
  if (ctx.via && ctx.via !== "session") throw forbidden("Approvals must be decided by a signed-in person.");
  const { role } = await baseAccess(ctx, a.baseId);
  // App actions run with the requester's own connected account, so only they can approve them.
  if (a.kind === "app_publish" && ctx.platformRole !== "owner") throw forbidden("Only workspace owners approve publishing under this organisation's policy.");
  if (a.kind === "app_publish" && a.requestedBy === ctx.userId) throw forbidden("You can't approve your own publish request.");
  const mayDecide = a.kind === "app_publish" ? true : a.kind === "app_action" ? a.requestedBy === ctx.userId : a.kind === "webhook" || a.kind === "create_field" || a.kind === "create_table" || a.kind === "app_patch" ? atLeast(role, "creator") : atLeast(role, "creator") || (a.requestedBy === ctx.userId && atLeast(role, "editor"));
  if (!mayDecide) throw forbidden(a.kind === "app_action" ? "Only the person whose connected account it uses can approve this." : a.kind === "webhook" ? "Only creators can approve outbound requests." : "You can't approve this request.");
  // Claim atomically so two people can't both execute it.
  const [claimed] = await db.update(baseApprovals).set({ status: approve ? "approved" : "rejected", decidedBy: ctx.userId, decidedAt: new Date() }).where(and(eq(baseApprovals.id, id), eq(baseApprovals.status, "pending"))).returning();
  if (!claimed) throw invalid("Someone else just decided this request.");
  await audit(db, ctx, approve ? "approve" : "reject", "base_approvals", id, { meta: { kind: a.kind, source: a.source, summary: a.summary } });
  // Human approval step inside an automation: approving resumes the paused run; rejecting stops it.
  if (a.kind === "automation_step") {
    const { automationWaits } = await import("@/db/schema");
    const waitId = String((a.payload as { waitId?: string }).waitId ?? "");
    await db.update(automationWaits).set(approve ? { status: "waiting", runAt: new Date() } : { status: "cancelled", finishedAt: new Date(), error: `Rejected by ${ctx.name}` })
      .where(and(eq(automationWaits.id, waitId), eq(automationWaits.status, "awaiting_approval")));
    return { status: approve ? "approved" as const : "rejected" as const, result: { resumed: approve } };
  }
  if (!approve) return { status: "rejected" as const };
  const p = a.payload as Record<string, unknown>;
  try {
    let result: Record<string, unknown> = {};
    if (a.kind === "create_record") { const [rid] = await createRecords(ctx, String(p.tableId), [p.values as Record<string, unknown>]); result = { recordId: rid }; }
    else if (a.kind === "update_record") { await updateRecord(ctx, String(p.recordId), p.values as Record<string, unknown>); result = { recordId: p.recordId }; }
    else if (a.kind === "app_publish") { const { promoteVersion } = await import("../apps/apps"); const v = await promoteVersion(ctx, String(p.appId), String(p.versionId)); result = { version: v.version }; }
    else if (a.kind === "app_patch") { const { applyPatch } = await import("../apps/architect"); const r = await applyPatch(ctx, String(p.appId), p.ops as never, { request: a.summary, source: "ai" }); result = { runId: r.runId, acceptanceOk: r.acceptance.every((x) => x.ok) }; }
    else if (a.kind === "delete_records") { const ids = (p.recordIds as string[]).slice(0, 200); await deleteRecords(ctx, ids); result = { deleted: ids.length }; }
    else if (a.kind === "add_comment") { const c = await addComment(ctx, String(p.recordId), String(p.body)); result = { commentId: c.id }; }
    else if (a.kind === "create_field") {
      const { createField } = await import("./schema");
      const type = String(p.type) as never; const choices = (p.choices as string[] | undefined) ?? [];
      const f = await createField(ctx, String(p.tableId), { name: String(p.name), type, options: choices.length ? { choices: choices.map((name) => ({ id: "", name, color: "blue" })) } as never : {} });
      result = { fieldId: f.id };
    }
    else if (a.kind === "create_table") {
      const { createBaseFromSpec } = await import("./spec");
      const fields = ((p.fields as { name: string; type: string }[] | undefined) ?? []);
      const r = await createBaseFromSpec(ctx, { name: String(p.name), tables: [{ name: String(p.name), fields: (fields.length ? fields : [{ name: "Name", type: "singleLineText" }]) as never }] }, { intoBaseId: a.baseId });
      result = { tableId: Object.values(r.tableIds)[0] };
    }
    else if (a.kind === "app_action") {
      const { runAppTool } = await import("../integrations/composio");
      const data = await runAppTool(ctx, String(p.action), (p.arguments ?? {}) as Record<string, unknown>);
      result = { ok: true, preview: JSON.stringify(data).slice(0, 500) };
    }
    else if (a.kind === "webhook") {
      const { assertPublicUrl } = await import("./sync");
      const u = await assertPublicUrl(String(p.url));
      const r = await fetcher(u.toString(), { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": a.id }, body: JSON.stringify(p.body ?? {}), redirect: "error", signal: AbortSignal.timeout(15_000) });
      result = { status: r.status };
      if (!r.ok) throw new Error(`The endpoint returned HTTP ${r.status}.`);
    }
    await db.update(baseApprovals).set({ result }).where(eq(baseApprovals.id, id));
    return { status: "approved" as const, result };
  } catch (err) {
    const msg = String((err as Error)?.message ?? err).slice(0, 500);
    await db.update(baseApprovals).set({ status: "failed", result: { error: msg } }).where(eq(baseApprovals.id, id));
    throw invalid(`Approved, but it couldn't be carried out: ${msg}`);
  }
}
