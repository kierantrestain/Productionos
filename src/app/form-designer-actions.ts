"use server";
/** Form designer actions for signed-in builders. Every call re-checks access in the forms engine. */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { baseFields, baseTables, baseViews, memberships, users } from "@/db/schema";
import { requireContext } from "@/server/auth/request";
import { toResult } from "@/server/errors";
import * as F from "@/server/platform/forms";
import { updateView } from "@/server/platform/schema";
import { baseAccess, requireRole } from "@/server/platform/access";

/** Everything the designer needs: tables/fields/views of the base (for linked questions), members, live state. */
export async function formDesignerDataAction(viewId: string) {
  return toResult(async () => {
    const ctx = await requireContext();
    const def = await F.formByView(ctx, viewId, { draft: true });
    const access = await baseAccess(ctx, def.table.baseId);
    requireRole(access, "creator", "design forms");
    const tables = await db.select().from(baseTables).where(and(eq(baseTables.baseId, def.table.baseId), isNull(baseTables.archivedAt)));
    const ids = tables.map((t) => t.id);
    const fields = ids.length ? await db.select().from(baseFields).where(and(inArray(baseFields.tableId, ids), isNull(baseFields.archivedAt))) : [];
    const views = ids.length ? await db.select({ id: baseViews.id, name: baseViews.name, tableId: baseViews.tableId, type: baseViews.type, owner: baseViews.ownerUserId }).from(baseViews).where(and(inArray(baseViews.tableId, ids), isNull(baseViews.archivedAt))) : [];
    const people = await db.select({ id: users.id, name: users.name }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.orgId, ctx.orgId), isNull(memberships.disabledAt), isNull(users.disabledAt)));
    const live = F.liveConfig(def.view);
    return {
      tableId: def.table.id, shareToken: def.view.shareToken, liveVersion: live.version,
      draftDiffers: !live.version || JSON.stringify(live.cfg) !== JSON.stringify(def.view.config.form ?? {}),
      tables: tables.map((t) => ({ id: t.id, name: t.name, primaryFieldId: t.primaryFieldId,
        fields: fields.filter((f) => f.tableId === t.id).map((f) => ({ id: f.id, name: f.name, type: f.type, options: f.options as Record<string, unknown>, writable: F.formWritable({ ...f, options: f.options as never, permissions: f.permissions as never } as never) })),
        views: views.filter((v) => v.tableId === t.id && v.type !== "form" && !v.owner).map((v) => ({ id: v.id, name: v.name })) })),
      people: people.map((p) => ({ id: p.id, name: p.name })),
    };
  });
}

export async function formPreviewAction(viewId: string) {
  return toResult(async () => { const ctx = await requireContext(); return F.formPayload(await F.formByView(ctx, viewId, { draft: true }), { session: ctx, preview: true }); });
}
export async function formPreviewChoicesAction(viewId: string, questionId: string, lineFieldId: string | undefined, q: string, answers: Record<string, unknown>) {
  return toResult(async () => { const ctx = await requireContext(); return F.formChoices(await F.formByView(ctx, viewId, { draft: true }), { session: ctx, preview: true }, { questionId, lineFieldId, q, answers }); });
}
/** In-app submission (form view, apps): the signed-in member answers the live form (draft when previewing). */
export async function submitInAppFormAction(viewId: string, input: { answers: Record<string, unknown>; submissionKey: string; preview?: boolean }) {
  return toResult(async () => {
    const ctx = await requireContext();
    const def = await F.formByView(ctx, viewId, { draft: !!input.preview });
    const r = await F.submitForm(def, { session: ctx, preview: !!input.preview }, { answers: input.answers, submissionKey: input.submissionKey });
    revalidatePath("/", "layout");
    return r;
  });
}
export async function inAppFormAction(viewId: string) {
  return toResult(async () => { const ctx = await requireContext(); return F.formPayload(await F.formByView(ctx, viewId), { session: ctx }); });
}
export async function inAppChoicesAction(viewId: string, questionId: string, lineFieldId: string | undefined, q: string, answers: Record<string, unknown>) {
  return toResult(async () => { const ctx = await requireContext(); return F.formChoices(await F.formByView(ctx, viewId), { session: ctx }, { questionId, lineFieldId, q, answers }); });
}
export async function publishFormAction(viewId: string) {
  return toResult(async () => { const r = await F.publishForm(await requireContext(), viewId); revalidatePath("/", "layout"); return r; });
}
export async function formVersionsAction(viewId: string) {
  return toResult(async () => (await F.listFormVersions(await requireContext(), viewId)).map((v) => ({ version: v.version, at: v.createdAt.toISOString() })));
}
export async function restoreFormVersionAction(viewId: string, version: number) {
  return toResult(async () => { await F.restoreFormVersion(await requireContext(), viewId, version); revalidatePath("/", "layout"); });
}
export async function setFormPasswordAction(viewId: string, password: string | null) {
  return toResult(async () => { await F.setFormPassword(await requireContext(), viewId, password); revalidatePath("/", "layout"); });
}
export async function createFormLinkAction(viewId: string, input: Parameters<typeof F.createFormLink>[2]) {
  return toResult(async () => F.createFormLink(await requireContext(), viewId, input));
}
export async function formSubmissionsAction(viewId: string) {
  return toResult(async () => F.listSubmissions(await requireContext(), viewId));
}
export async function shareFormAction(viewId: string, share: boolean) {
  return toResult(async () => { const v = await updateView(await requireContext(), viewId, { share }); revalidatePath("/", "layout"); return { shareToken: v.shareToken }; });
}

// ───────── Form templates ─────────
export async function formTemplatesAction() {
  return toResult(async () => { const { listFormTemplates } = await import("@/server/platform/form-templates"); return listFormTemplates(await requireContext()); });
}
export async function saveFormTemplateAction(viewId: string, input: { name: string; description?: string }) {
  return toResult(async () => { const { saveFormTemplate } = await import("@/server/platform/form-templates"); return saveFormTemplate(await requireContext(), viewId, input); });
}
export async function previewFormTemplateAction(templateId: string, tableId: string) {
  return toResult(async () => { const { previewFormTemplate } = await import("@/server/platform/form-templates"); return previewFormTemplate(await requireContext(), templateId, tableId); });
}
export async function installFormTemplateAction(templateId: string, tableId: string, name?: string) {
  return toResult(async () => { const { installFormTemplate } = await import("@/server/platform/form-templates"); const r = await installFormTemplate(await requireContext(), templateId, tableId, name); revalidatePath("/base", "layout"); return r; });
}
