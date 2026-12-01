/**
 * Agent workforce (MOCK-ONLY model: a scripted client stands in for the AI; everything else is real):
 * persistent tasks, delegated ceilings, cancellation, budgets, lease recovery, dependencies, schedules,
 * event triggers from automations, handoffs (one level), knowledge with bounded learning, workspace assistant.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { agentKnowledge, agentTasks } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { saveAgent, __setAgentClient } from "@/server/platform/agents";
import { loadBaseStructure, updateField, updateBase } from "@/server/platform/schema";
import { saveAutomation } from "@/server/platform/automations";
import { createRecords } from "@/server/platform/records";
import { drainOutbox } from "@/server/workflows/engine";
import * as W from "@/server/agents/workforce";
import { removeMember } from "@/server/auth/account";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let editor: Ctx; let baseId: string; let T: Record<string, string>; let agentId: string; let helperId: string;
type Body = { system?: string; messages: { role: string; content: unknown }[]; tools?: { name: string }[] };
let script: ((b: Body) => unknown)[] = []; const seen: Body[] = [];
const text = (t: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const tool = (name: string, input: unknown) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${Math.random()}`, name, input }] });
const toolResults = (b: Body) => b.messages.flatMap((m) => Array.isArray(m.content) ? (m.content as { type: string; content?: string }[]).filter((x) => x.type === "tool_result").map((x) => String(x.content)) : []);

beforeAll(async () => {
  const org = await makeOrg("Workforce");
  owner = await makeUser(org.id, "owner"); editor = await makeUser(org.id, "editor");
  const r = await createBaseFromSpec(owner, { name: "Ops", tables: [{ name: "Leads", fields: [{ name: "Lead", type: "singleLineText" }, { name: "Margin", type: "number" }], records: [{ Lead: "Acme", Margin: 42 }] }] });
  baseId = r.baseId; T = r.tableIds;
  agentId = (await saveAgent(owner, baseId, { name: "Analyst", instructions: "Review leads.", tableIds: [], canPropose: true })).id;
  helperId = (await saveAgent(owner, baseId, { name: "Helper", instructions: "Help.", tableIds: [], canPropose: false })).id;
  __setAgentClient({ beta: { messages: { create: async (b: Body) => { seen.push(b); const next = script.shift(); return (next ? next(b) : text("Done.")) as never; } } } });
});
afterEach(() => { script = []; });
afterAll(async () => { __setAgentClient(null); await closeDb(); });

const run = () => W.runAgentTasks({ orgId: owner.orgId, limit: 10 });
const task = async (id: string) => (await db.select().from(agentTasks).where(eq(agentTasks.id, id)))[0];

describe("persistent tasks", () => {
  it("run in the background as the assigner, capped by the agent's ceiling", async () => {
    const margin = (await loadBaseStructure(owner, baseId)).fields.find((f) => f.name === "Margin")!;
    await updateField(owner, margin.id, { permissions: { hiddenBelow: "editor" } });
    await W.saveAgentProfile(owner, agentId, { maxRole: "commenter", department: "Sales", objective: "Keep the pipeline clean" });
    script = [() => tool("search_records", { table: "Leads", query: "", limit: 5 }), () => text("Acme looks fine.")];
    const t = await W.createTask(owner, { agentId, title: "Review leads" });
    expect((await run()).claimed).toBe(1);
    const done = await task(t.id);
    expect(done.status).toBe("done"); expect(done.result).toBe("Acme looks fine."); expect(done.stepsUsed).toBe(2);
    const out = toolResults(seen.at(-1)!).join("\n");
    expect(out).toContain("Acme"); expect(out).not.toMatch(/\b42\b/); expect(out).not.toContain("Margin"); // hidden from commenters even though the assigner is an owner
    expect(seen.at(-1)!.system).toContain("Keep the pipeline clean");
    await W.saveAgentProfile(owner, agentId, { maxRole: "editor" });
    await expect(W.saveAgentProfile(editor, agentId, { maxRole: "creator" })).rejects.toThrow(/creator access|more access/);
  });

  it("cancellation stops queued and running work", async () => {
    const q = await W.createTask(editor, { agentId, title: "Never mind", dueAt: new Date(Date.now() + 3600_000) });
    expect((await W.cancelTask(editor, q.id)).cancelled).toBe(true);
    const r = await W.createTask(owner, { agentId, title: "Stop me" });
    await db.update(agentTasks).set({ cancelRequested: true }).where(eq(agentTasks.id, r.id)); // as if requested mid-run
    await run();
    expect((await task(r.id)).status).toBe("cancelled");
    await expect(W.cancelTask(makeUserCtx(), r.id)).rejects.toThrow();
  });

  it("budgets pause work until the next window instead of failing it", async () => {
    await W.saveAgentProfile(owner, agentId, { dailyStepBudget: 1 });
    const t = await W.createTask(owner, { agentId, title: "Over budget" });
    await run();
    const p = await task(t.id);
    expect(p.status).toBe("paused"); expect(p.error).toMatch(/budget/); expect(p.dueAt.getTime()).toBeGreaterThan(Date.now());
    await W.saveAgentProfile(owner, agentId, { dailyStepBudget: null });
    await db.update(agentTasks).set({ status: "cancelled" }).where(eq(agentTasks.id, t.id));
  });

  it("crashed runs are recovered from their lease; dependencies are respected and cascade", async () => {
    const a = await W.createTask(owner, { agentId: helperId, title: "Step one" });
    const b = await W.createTask(owner, { agentId, title: "Step two", dependsOn: [a.id] });
    await db.update(agentTasks).set({ status: "running", leaseUntil: new Date(Date.now() - 1000) }).where(eq(agentTasks.id, a.id)); // dead worker
    expect((await task(b.id)).status).toBe("queued");
    await run(); // recovers A and runs it; B waits until A is done
    expect((await task(a.id)).status).toBe("done");
    await run();
    expect((await task(b.id)).status).toBe("done");
    const c = await W.createTask(owner, { agentId: helperId, title: "Will fail" });
    const d = await W.createTask(owner, { agentId, title: "Depends on failure", dependsOn: [c.id] });
    await db.update(agentTasks).set({ status: "failed" }).where(eq(agentTasks.id, c.id));
    await run();
    expect((await task(d.id)).status).toBe("cancelled");
  });

  it("tasks fail safely when the assigner loses access", async () => {
    const temp = await makeUser(owner.orgId, "editor");
    const t = await W.createTask(temp, { agentId, title: "Orphan" });
    await removeMember(owner, temp.userId);
    await run();
    expect((await task(t.id)).status).toBe("failed");
    expect((await task(t.id)).error).toMatch(/no longer has access/);
  });
});

describe("collaboration", () => {
  it("hands off one level deep only", async () => {
    await W.saveAgentProfile(owner, agentId, { handoffTo: [helperId] });
    await W.saveAgentProfile(owner, helperId, { handoffTo: [agentId] });
    script = [(b) => { expect(b.tools!.map((x) => x.name)).toContain("handoff_task"); return tool("handoff_task", { agent: "Helper", title: "Check Acme's website", instructions: "Summarise." }); }, () => text("Delegated.")];
    const t = await W.createTask(owner, { agentId, title: "Research Acme" });
    await run();
    const parent = await task(t.id);
    expect(parent.evidence.handoffs).toHaveLength(1);
    const child = await task(parent.evidence.handoffs[0]);
    expect(child).toMatchObject({ trigger: "handoff", depth: 1, parentTaskId: t.id });
    script = [(b) => { expect((b.tools ?? []).map((x) => x.name)).not.toContain("handoff_task"); return text("Website summarised."); }];
    await run();
    expect((await task(child.id)).status).toBe("done");
  });
});

describe("triggers", () => {
  it("schedules enqueue once per local period; automations assign event-driven tasks once", async () => {
    await W.saveSchedule(owner, { agentId: helperId, title: "Daily digest", schedule: { every: "day", hour: 0 } });
    const first = await W.enqueueScheduledAgentTasks(new Date("2031-05-05T09:00:00Z"));
    const again = await W.enqueueScheduledAgentTasks(new Date("2031-05-05T15:00:00Z"));
    expect(first.created).toBeGreaterThanOrEqual(1); expect(again.created).toBe(0);
    await saveAutomation(owner, baseId, { name: "New lead → agent", isEnabled: true, trigger: { type: "record_created", tableId: T.Leads }, actions: [{ type: "assign_agent_task", agentId, title: "Qualify {Lead}" }] });
    await createRecords(owner, T.Leads, [{ [(await loadBaseStructure(owner, baseId)).fields.find((f) => f.name === "Lead")!.id]: "Globex" }]);
    await drainOutbox({ orgId: owner.orgId, budgetMs: 10_000 }); await drainOutbox({ orgId: owner.orgId, budgetMs: 10_000 });
    const tasks = (await db.select().from(agentTasks).where(and(eq(agentTasks.agentId, agentId), eq(agentTasks.trigger, "event"))));
    expect(tasks.map((x) => x.title)).toEqual(["Qualify Globex"]);
  });
});

describe("knowledge and bounded learning", () => {
  it("corrections apply immediately, strategies need approval, regressions retire entries", async () => {
    script = [() => text("Report v1")];
    const t = await W.createTask(owner, { agentId, title: "Weekly summary" }); await run();
    await W.reviewTask(editor, t.id, false, "Always mention the lead's margin band, never the exact margin.");
    script = [(b) => { expect(b.system).toContain("margin band"); return text("Report v2"); }];
    await W.createTask(owner, { agentId, title: "Weekly summary 2" }); await run();
    const proposed = await W.addKnowledge(editor, { agentId, kind: "strategy", content: "Group leads by region first." });
    expect(proposed.status).toBe("proposed");
    await expect(W.setKnowledgeStatus(editor, proposed.id, "active")).rejects.toThrow();
    await W.setKnowledgeStatus(owner, proposed.id, "active");
    // Regression: accepted before, rejected after the newest entry.
    const mk = async (outcome: string, offsetMs: number) => { const x = await W.createTask(owner, { agentId, title: `eval ${outcome}` }); await db.update(agentTasks).set({ status: "done", outcome, finishedAt: new Date(Date.now() + offsetMs) }).where(eq(agentTasks.id, x.id)); };
    for (let i = 0; i < 4; i++) await mk("accepted", -86_400_000 - i * 1000);
    for (let i = 0; i < 4; i++) await mk("rejected", 60_000 + i * 1000);
    const r = await W.evaluateLearning(agentId, owner.orgId);
    expect(r?.retired).toBe(proposed.id);
    expect((await db.select().from(agentKnowledge).where(eq(agentKnowledge.id, proposed.id)))[0].status).toBe("retired");
  });
});

describe("workspace assistant", () => {
  it("reads across accessible bases only", async () => {
    const secret = await createBaseFromSpec(owner, { name: "Board pack", tables: [{ name: "Minutes", fields: [{ name: "Title", type: "singleLineText" }], records: [{ Title: "Confidential acquisition" }] }] });
    await updateBase(owner, secret.baseId, { visibility: "private" });
    script = [() => tool("list_bases", {}), () => tool("read_records", { base: "Board pack", table: "Minutes", query: "" }), () => text("Here you go.")];
    const r = await W.workspaceAssistant(editor, null, "What's in the board pack?");
    const out = toolResults(seen.at(-1)!).join("\n");
    expect(out).toContain("Ops"); expect(out).not.toContain("Board pack:"); expect(out).toContain("No such base");
    expect(r.reply).toBe("Here you go.");
  });
});

function makeUserCtx(): Ctx { return { ...editor, userId: "00000000-0000-0000-0000-000000000001" }; }
