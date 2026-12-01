import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { agentSchedules, baseAgents } from "@/db/schema";
import { requirePageContext } from "@/server/auth/request";
import { listBases } from "@/server/platform/schema";
import { listKnowledge, listTasks } from "@/server/agents/workforce";
import { WorkforceView } from "@/components/agents/workforce-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI workforce" };

export default async function WorkforcePage() {
  const ctx = await requirePageContext();
  const bases = await listBases(ctx);
  const agents = bases.length ? await db.select().from(baseAgents).where(and(eq(baseAgents.orgId, ctx.orgId), inArray(baseAgents.baseId, bases.map((b) => b.id)), isNull(baseAgents.archivedAt))) : [];
  const roster = agents.filter((a) => a.role !== "__assistant__");
  const [tasks, schedules, orgKnowledge] = await Promise.all([
    listTasks(ctx), roster.length ? db.select().from(agentSchedules).where(inArray(agentSchedules.agentId, roster.map((a) => a.id))) : Promise.resolve([]), listKnowledge(ctx, null),
  ]);
  const agentKnowledge = (await Promise.all(roster.map((a) => listKnowledge(ctx, a.id)))).flat();
  const baseName = new Map(bases.map((b) => [b.id, b.name]));
  const canManage = (baseId: string) => ["owner", "creator"].includes(bases.find((b) => b.id === baseId)?.role ?? "");
  return <WorkforceView me={ctx.userId}
    agents={roster.map((a) => ({ id: a.id, name: a.name, emoji: a.emoji, base: baseName.get(a.baseId) ?? "", department: a.department, objective: a.objective, maxRole: a.maxRole, handoffTo: a.handoffTo, dailyStepBudget: a.dailyStepBudget, canManage: canManage(a.baseId) }))}
    tasks={tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, trigger: t.trigger, agentName: t.agentName, emoji: t.emoji, department: t.department, result: t.result, error: t.error, outcome: t.outcome, mine: t.runAs === ctx.userId, approvals: t.evidence.approvals.length, handoffs: t.evidence.handoffs.length, steps: t.stepsUsed, createdAt: t.createdAt.toISOString() }))}
    schedules={schedules.map((s) => ({ id: s.id, agentId: s.agentId, title: s.title, every: s.schedule.every, hour: s.schedule.hour ?? null, isEnabled: s.isEnabled }))}
    knowledge={[...orgKnowledge, ...agentKnowledge].map((k) => ({ id: k.id, agentId: k.agentId, kind: k.kind, content: k.content, status: k.status, version: k.version }))}
    canCreate={["owner", "creator"].includes(ctx.platformRole)} />;
}
