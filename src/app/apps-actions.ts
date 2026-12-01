"use server";
/** Server actions for apps: builder (creator+) and runtime (viewer, re-validated from stored config). */
import { revalidatePath } from "next/cache";
import { requireContext } from "@/server/auth/request";
import { toResult } from "@/server/errors";
import type { AppConfig, Component, Page } from "@/lib/apps/types";
import * as A from "@/server/apps/apps";
import { componentData } from "@/server/apps/data";
import { runButton, submitAppForm, updateFromApp } from "@/server/apps/runtime-actions";
import { createInterfaceApp, type Layout } from "@/server/apps/presets";

const done = () => revalidatePath("/", "layout");

export async function createInterfaceAppAction(input: { baseId: string; name: string; layout: Layout; tableId?: string }) {
  return toResult(async () => { const a = await createInterfaceApp(await requireContext(), input); done(); return { id: a.id, slug: a.slug }; });
}
export async function createAppAction(input: { baseId: string; name: string; audience?: "workspace" | "portal" }) {
  return toResult(async () => { const a = await A.createApp(await requireContext(), input); done(); return { id: a.id, slug: a.slug }; });
}
export async function saveDraftAction(appId: string, config: AppConfig, revision: number) {
  return toResult(async () => A.saveDraft(await requireContext(), appId, config, revision));
}
export async function publishAppAction(appId: string, note?: string) {
  return toResult(async () => { const v = await A.publishApp(await requireContext(), appId, note); done(); return { version: v.version }; });
}
export async function rollbackAppAction(appId: string, versionId: string) {
  return toResult(async () => { const v = await A.rollbackApp(await requireContext(), appId, versionId); done(); return { version: v.version }; });
}
export async function listVersionsAction(appId: string) {
  return toResult(async () => (await A.listVersions(await requireContext(), appId)).map((v) => ({ ...v, publishedAt: v.publishedAt.toISOString() })));
}
export async function updateAppMetaAction(appId: string, patch: { name?: string; description?: string | null; icon?: string; color?: string }) {
  return toResult(async () => { await A.updateAppMeta(await requireContext(), appId, patch); done(); });
}
export async function archiveAppAction(appId: string) {
  return toResult(async () => { await A.archiveApp(await requireContext(), appId); done(); });
}

/** Builder live data: compute components from the *draft* the builder is editing (creator only). */
export async function previewDataAction(appId: string, page: Page, components: Component[], recordId?: string) {
  return toResult(async () => {
    const ctx = await requireContext();
    const { app, role } = await A.getAppForBuilder(ctx, appId);
    const rt = { app, config: app.draft as unknown as AppConfig, role: role as never, scopeIds: null };
    const out: Record<string, unknown> = {};
    for (const c of components.slice(0, 80)) out[c.id] = await componentData({ ctx, rt, page, recordId }, c);
    return out;
  });
}
/** Sample record ids for previewing detail pages in the builder. */
export async function sampleRecordsAction(appId: string, tableId: string) {
  return toResult(async () => {
    const ctx = await requireContext();
    const { app } = await A.getAppForBuilder(ctx, appId);
    const { runView } = await import("@/server/platform/query");
    const { cellText } = await import("@/lib/platform/cell-text");
    const { db } = await import("@/db"); const { baseTables } = await import("@/db/schema"); const { and, eq } = await import("drizzle-orm");
    const [t] = await db.select().from(baseTables).where(and(eq(baseTables.id, tableId), eq(baseTables.baseId, app.baseId))).limit(1);
    if (!t) throw new Error("Table not in this app's base.");
    const { baseAccess } = await import("@/server/platform/access");
    const v = await runView(ctx, (await baseAccess(ctx, app.baseId)).role, tableId, {}, { limit: 30 });
    const pf = v.fields.find((f) => f.id === t.primaryFieldId) ?? v.fields[0];
    if (!pf) return [];
    return v.rows.slice(0, 30).map((r) => ({ id: r.id, title: cellText(pf, r.values[pf.id]) || "Unnamed" }));
  });
}

// ───────── Runtime ─────────
export async function appFormAction(slug: string, pageId: string, componentId: string, values: Record<string, unknown>, opts: { preview?: boolean; recordId?: string } = {}) {
  return toResult(async () => submitAppForm(await requireContext(), slug, pageId, componentId, values, opts));
}
export async function appUpdateAction(slug: string, pageId: string, componentId: string, recordId: string, values: Record<string, unknown>, preview = false) {
  return toResult(async () => updateFromApp(await requireContext(), slug, pageId, componentId, recordId, values, preview));
}
export async function appButtonAction(slug: string, pageId: string, componentId: string, recordId?: string, preview = false) {
  return toResult(async () => runButton(await requireContext(), slug, pageId, componentId, recordId, preview));
}
export async function appCommentAction(slug: string, pageId: string, componentId: string, recordId: string, body: string, preview = false) {
  return toResult(async () => {
    const ctx = await requireContext();
    const rt = await A.resolveRuntime(ctx, slug, preview);
    if (rt.role === "portal") throw new Error("Comments aren't available to clients.");
    const page = rt.config.pages.find((p) => p.id === pageId); const comp = page && A.findComponent(page, componentId);
    if (!page || !comp || comp.type !== "record" || !comp.props.showComments) throw new Error("Comments aren't enabled here.");
    const { addComment } = await import("@/server/platform/records");
    await addComment(ctx, recordId, body); return true;
  });
}

export async function createAppFromTemplateAction(key: string) {
  return toResult(async () => { const { createAppFromTemplate } = await import("@/server/apps/templates"); const r = await createAppFromTemplate(await requireContext(), key); done(); return r; });
}

// ───────── AI full-system planner ─────────
export async function planSystemAction(description: string, previous?: import("@/server/apps/ai-plan").Plan, change?: string) {
  return toResult(async () => {
    const ctx = await requireContext();
    if (!["owner", "creator"].includes(ctx.platformRole)) throw new Error("Only owners and creators can design systems.");
    const { planSystem } = await import("@/server/apps/ai-plan");
    return planSystem(ctx, description, previous, change);
  });
}
/** Validate an edited blueprint (no side effects). */
export async function reviewPlanAction(plan: import("@/server/apps/ai-plan").Plan) {
  return toResult(async () => { await requireContext(); const { reviewPlan } = await import("@/server/apps/ai-plan"); return reviewPlan(plan); });
}
export async function blankPlanAction() {
  return toResult(async () => { await requireContext(); const { blankPlan } = await import("@/server/apps/ai-plan"); return blankPlan(); });
}
export async function applyPlanAction(plan: import("@/server/apps/ai-plan").Plan) {
  return toResult(async () => { const { applyPlan } = await import("@/server/apps/ai-plan"); const r = await applyPlan(await requireContext(), plan); done(); return r; });
}

// ───────── AI System Architect ─────────
export async function architectProposeAction(appId: string, request: string) {
  return toResult(async () => { const { proposePatch } = await import("@/server/apps/architect"); return proposePatch(await requireContext(), appId, request); });
}
export async function architectApplyAction(appId: string, ops: import("@/server/apps/architect").PatchOp[], request?: string) {
  return toResult(async () => { const { applyPatch } = await import("@/server/apps/architect"); const r = await applyPatch(await requireContext(), appId, ops, { request, source: "ai" }); revalidatePath("/", "layout"); return r; });
}
export async function architectInspectAction(appId: string) {
  return toResult(async () => { const { inspectSystem } = await import("@/server/apps/architect"); return inspectSystem(await requireContext(), appId); });
}
export async function architectRepairAction(appId: string) {
  return toResult(async () => {
    const ctx = await requireContext(); const A = await import("@/server/apps/architect");
    const r = await A.inspectSystem(ctx, appId);
    if (!r.repairs.length) return { runId: null, acceptance: [] as { name: string; ok: boolean; detail?: string }[] };
    return A.applyPatch(ctx, appId, r.repairs, { request: "Repair broken bindings", source: "user" });
  });
}
export async function architectRunsAction(appId: string) {
  return toResult(async () => { const { listRuns } = await import("@/server/apps/architect"); return listRuns(await requireContext(), appId); });
}
export async function architectRollbackAction(runId: string) {
  return toResult(async () => { const { rollbackRun } = await import("@/server/apps/architect"); const r = await rollbackRun(await requireContext(), runId); revalidatePath("/", "layout"); return r; });
}

// ───────── Release channels, packages, templates ─────────
export async function requestPublishAction(appId: string, note?: string) {
  return toResult(async () => { const { requestPublish } = await import("@/server/apps/apps"); const r = await requestPublish(await requireContext(), appId, note); revalidatePath("/", "layout"); return { version: r.published?.version ?? null, pending: r.pending }; });
}
export async function stageAppAction(appId: string, note?: string) {
  return toResult(async () => { const { stageApp } = await import("@/server/apps/apps"); const v = await stageApp(await requireContext(), appId, note); return { version: v.version }; });
}
export async function diffAppAction(appId: string, from: "production" | "staging", to: "staging" | "draft") {
  return toResult(async () => { const { diffApp } = await import("@/server/apps/apps"); return diffApp(await requireContext(), appId, from, to); });
}
export async function exportPackageAction(appId: string, sampleRecords = 0) {
  return toResult(async () => { const { exportPackage } = await import("@/server/apps/packages"); return exportPackage(await requireContext(), appId, { sampleRecords }); });
}
export async function importPackageAction(pkg: unknown, name?: string) {
  return toResult(async () => { const { importPackage } = await import("@/server/apps/packages"); const r = await importPackage(await requireContext(), pkg, { name }); revalidatePath("/", "layout"); return r; });
}
export async function cloneAppAction(appId: string) {
  return toResult(async () => { const { cloneApp } = await import("@/server/apps/packages"); const r = await cloneApp(await requireContext(), appId); revalidatePath("/", "layout"); return r; });
}
export async function saveAsTemplateAction(appId: string, name: string, description?: string) {
  return toResult(async () => { const { saveAsTemplate } = await import("@/server/apps/packages"); return saveAsTemplate(await requireContext(), appId, { name, description }); });
}
export async function installOrgTemplateAction(templateId: string) {
  return toResult(async () => { const { installOrgTemplate } = await import("@/server/apps/packages"); const r = await installOrgTemplate(await requireContext(), templateId); revalidatePath("/", "layout"); return r; });
}
