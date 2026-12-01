"use server";
import { revalidatePath } from "next/cache";
import { requireContext } from "@/server/auth/request";
import { toResult } from "@/server/errors";
import * as W from "@/server/agents/workforce";

const done = () => revalidatePath("/workforce");
export async function createAgentTaskAction(input: { agentId: string; title: string; instructions?: string; dependsOn?: string[] }) {
  return toResult(async () => { const r = await W.createTask(await requireContext(), input); done(); return { id: r.id }; });
}
export async function cancelAgentTaskAction(id: string) { return toResult(async () => { const r = await W.cancelTask(await requireContext(), id); done(); return r; }); }
export async function reviewAgentTaskAction(id: string, accepted: boolean, correction?: string) { return toResult(async () => { await W.reviewTask(await requireContext(), id, accepted, correction); done(); }); }
export async function runAgentTasksNowAction() {
  return toResult(async () => { const ctx = await requireContext(); if (!["owner", "creator"].includes(ctx.platformRole)) throw new Error("Only owners and creators can run the queue now."); const r = await W.runAgentTasks({ orgId: ctx.orgId, limit: 3 }); done(); return { claimed: r.claimed }; });
}
export async function saveAgentProfileAction(agentId: string, p: Parameters<typeof W.saveAgentProfile>[2]) { return toResult(async () => { await W.saveAgentProfile(await requireContext(), agentId, p); done(); }); }
export async function saveAgentScheduleAction(input: Parameters<typeof W.saveSchedule>[1]) { return toResult(async () => { await W.saveSchedule(await requireContext(), input); done(); }); }
export async function addKnowledgeAction(agentId: string | null, kind: "fact" | "strategy", content: string) { return toResult(async () => { await W.addKnowledge(await requireContext(), { agentId, kind, content }); done(); }); }
export async function setKnowledgeStatusAction(id: string, status: "active" | "retired") { return toResult(async () => { await W.setKnowledgeStatus(await requireContext(), id, status); done(); }); }
export async function workspaceAssistantAction(threadId: string | null, text: string) { return toResult(async () => W.workspaceAssistant(await requireContext(), threadId, text)); }
