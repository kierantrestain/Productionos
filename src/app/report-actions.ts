"use server";
/** Reporting Studio server actions: drill-down, scheduled reports, notifications. All checks are server-side. */
import { revalidatePath } from "next/cache";
import { requireContext } from "@/server/auth/request";
import { toResult } from "@/server/errors";
import type { Widget } from "@/server/platform/interfaces";
import type { ReportSchedule } from "@/server/platform/reports";

export async function drillDownAction(baseId: string, widget: Widget, label?: string) {
  return toResult(async () => { const { drillDown } = await import("@/server/platform/interfaces"); return drillDown(await requireContext(), baseId, widget, label); });
}
export async function listReportSchedulesAction(baseId: string) {
  return toResult(async () => {
    const R = await import("@/server/platform/reports"); const ctx = await requireContext();
    const [schedules, people] = await Promise.all([R.listReportSchedules(ctx, baseId), R.reportRecipientOptions(ctx, baseId)]);
    return { schedules: schedules.map((s) => ({ id: s.id, name: s.name, interfaceId: s.interfaceId, schedule: s.schedule, recipients: s.recipients, enabled: s.isEnabled, lastRunAt: s.lastRunAt?.toISOString() ?? null, lastStatus: s.lastStatus, lastError: s.lastError })), people };
  });
}
export async function saveReportScheduleAction(baseId: string, input: { id?: string; interfaceId: string; name: string; schedule: ReportSchedule; recipients: string[]; enabled?: boolean }) {
  return toResult(async () => { const R = await import("@/server/platform/reports"); const r = await R.saveReportSchedule(await requireContext(), baseId, input); return { id: r.id }; });
}
export async function deleteReportScheduleAction(id: string) {
  return toResult(async () => { const R = await import("@/server/platform/reports"); await R.deleteReportSchedule(await requireContext(), id); });
}
export async function sendReportNowAction(id: string) {
  return toResult(async () => { const R = await import("@/server/platform/reports"); return R.sendReportNow(await requireContext(), id); });
}
export async function markNotificationsReadAction(ids?: string[]) {
  return toResult(async () => { const R = await import("@/server/platform/reports"); await R.markNotificationsRead(await requireContext(), ids); revalidatePath("/my-work"); });
}
