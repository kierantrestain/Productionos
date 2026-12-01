/**
 * Automation Studio constructs: variables & transformations, loops over linked records, parallel branches,
 * reusable sub-workflows (callable automations) with cycle protection — all with step-level recovery.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq, like } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { outboxEvents, workflowRuns } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { createRecords, listComments } from "@/server/platform/records";
import { runView } from "@/server/platform/query";
import { loadBaseStructure } from "@/server/platform/schema";
import { __automationTestHooks, runAutomationsForEvent, saveAutomation, runAutomationForRecord } from "@/server/platform/automations";
import { drainOutbox } from "@/server/workflows/engine";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let baseId: string; let T: Record<string, string>; const F: Record<string, string> = {};
beforeAll(async () => {
  owner = await makeUser((await makeOrg("Automation Studio")).id, "owner");
  const r = await createBaseFromSpec(owner, { name: "Orders", tables: [
    { name: "Orders", fields: [{ name: "Order", type: "singleLineText" }, { name: "Amount", type: "number" }, { name: "Lines", type: "link", linkTo: "Lines", inverseName: "Order" }] },
    { name: "Lines", fields: [{ name: "Item", type: "singleLineText" }, { name: "Status", type: "singleLineText" }] },
  ] });
  baseId = r.baseId; T = r.tableIds;
  const st = await loadBaseStructure(owner, baseId);
  for (const f of st.fields) F[`${st.tables.find((t) => t.id === f.tableId)!.name}.${f.name}`] = f.id;
});
afterEach(() => { __automationTestHooks.failStep = null; });
afterAll(async () => { await closeDb(); });

async function order(name: string, amount: number, items: string[] = []) {
  const lineIds = items.length ? await createRecords(owner, T.Lines, items.map((i) => ({ [F["Lines.Item"]]: i }))) : [];
  const [id] = await createRecords(owner, T.Orders, [{ [F["Orders.Order"]]: name, [F["Orders.Amount"]]: amount, [F["Orders.Lines"]]: lineIds }]);
  return { id, lineIds };
}
const comments = async (id: string) => (await listComments(owner, id)).map((c) => c.body);
const createdEvent = async (id: string) => (await db.select().from(outboxEvents).where(eq(outboxEvents.entityId, id))).find((e) => e.type === "record.created")!;

describe("variables and transformations", () => {
  it("compute with the formula language and feed later steps", async () => {
    const a = await saveAutomation(owner, baseId, { name: "VAT", isEnabled: true, trigger: { type: "record_created", tableId: T.Orders }, actions: [
      { type: "set_variable", name: "gross", formula: "{Amount} * 1.2" },
      { type: "set_variable", name: "label", formula: "UPPER({Order}) & \" / \" & {$gross}" },
      { type: "add_comment", body: "Gross {$gross} for {$label}" },
    ] });
    const o = await order("ord-1", 100);
    await drainOutbox({ orgId: owner.orgId, budgetMs: 10_000 });
    expect(await comments(o.id)).toContain("Gross 120 for ORD-1 / 120");
    await expect(saveAutomation(owner, baseId, { name: "bad", trigger: { type: "record_created", tableId: T.Orders }, actions: [{ type: "set_variable", name: "x y", formula: "1" }] })).rejects.toThrow(/Variable names/);
    await saveAutomation(owner, baseId, { id: a.id, name: a.name, trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
  });
});

describe("loops and parallel branches", () => {
  it("for-each updates every linked record and resumes after a failure without repeating finished items", async () => {
    const a = await saveAutomation(owner, baseId, { name: "Mark lines", isEnabled: true, trigger: { type: "record_created", tableId: T.Orders }, actions: [
      { type: "for_each", linkFieldId: F["Orders.Lines"], steps: [{ type: "update_record", values: { [F["Lines.Status"]]: "Picked for {Item}" } }, { type: "add_comment", body: "picked" }] },
    ] });
    const o = await order("ord-2", 10, ["Bolt", "Nut", "Washer"]);
    let fails = 1;
    __automationTestHooks.failStep = (k) => k.endsWith(".1") && k.includes(`.i${o.lineIds[1]}.`) && fails-- > 0; // second item's comment fails once
    const e = await createdEvent(o.id);
    await expect(runAutomationsForEvent(e)).rejects.toThrow(/will be retried/);
    await runAutomationsForEvent(e);
    for (const id of o.lineIds) expect((await comments(id)).filter((c) => c === "picked")).toHaveLength(1);
    const rows = (await runView(owner, "owner", T.Lines, {}, { recordIds: o.lineIds })).rows;
    expect(rows.map((r) => r.values[F["Lines.Status"]]).sort()).toEqual(["Picked for Bolt", "Picked for Nut", "Picked for Washer"]);
    await saveAutomation(owner, baseId, { id: a.id, name: a.name, trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
  });

  it("parallel branches all run; a failed branch retries without repeating the others", async () => {
    const a = await saveAutomation(owner, baseId, { name: "Fan out", isEnabled: true, trigger: { type: "record_created", tableId: T.Orders }, actions: [
      { type: "parallel", branches: [[{ type: "add_comment", body: "branch A" }], [{ type: "add_comment", body: "branch B" }]] },
    ] });
    const o = await order("ord-3", 5);
    let fails = 1;
    __automationTestHooks.failStep = (k) => k === "0.p1.0" && fails-- > 0;
    const e = await createdEvent(o.id);
    await expect(runAutomationsForEvent(e)).rejects.toThrow();
    await runAutomationsForEvent(e);
    const c = await comments(o.id);
    expect(c.filter((x) => x === "branch A")).toHaveLength(1);
    expect(c.filter((x) => x === "branch B")).toHaveLength(1);
    await expect(saveAutomation(owner, baseId, { name: "one branch", trigger: { type: "record_created", tableId: T.Orders }, actions: [{ type: "parallel", branches: [[]] }] })).rejects.toThrow(/2-4 branches/);
    await saveAutomation(owner, baseId, { id: a.id, name: a.name, trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
  });
});

describe("reusable sub-workflows", () => {
  it("callable automations run from others, never on their own, and cycles are refused", async () => {
    const sub = await saveAutomation(owner, baseId, { name: "Notify sales", isEnabled: true, trigger: { type: "manual", tableId: T.Orders }, actions: [{ type: "add_comment", body: "sub-workflow ran for {Order}" }] });
    const caller = await saveAutomation(owner, baseId, { name: "Big order", isEnabled: true, trigger: { type: "record_created", tableId: T.Orders }, actions: [{ type: "run_subworkflow", automationId: sub.id }] });
    const o = await order("ord-4", 999);
    await drainOutbox({ orgId: owner.orgId, budgetMs: 10_000 });
    expect((await comments(o.id)).filter((c) => c === "sub-workflow ran for ord-4")).toHaveLength(1); // once (via the caller), not also on its own
    const subRuns = await db.select().from(workflowRuns).where(like(workflowRuns.idempotencyKey, `auto:${sub.id}:%`));
    expect(subRuns).toHaveLength(0);
    await expect(saveAutomation(owner, baseId, { name: "bad", trigger: { type: "record_created", tableId: T.Orders }, actions: [{ type: "run_subworkflow", automationId: caller.id }] })).rejects.toThrow(/callable automations/);
    // A → B → A at run time is caught.
    const a2 = await saveAutomation(owner, baseId, { name: "Loop A", isEnabled: true, trigger: { type: "manual", tableId: T.Orders }, actions: [{ type: "add_comment", body: "A" }] });
    const b2 = await saveAutomation(owner, baseId, { name: "Loop B", isEnabled: true, trigger: { type: "manual", tableId: T.Orders }, actions: [{ type: "run_subworkflow", automationId: a2.id }] });
    await saveAutomation(owner, baseId, { id: a2.id, name: "Loop A", isEnabled: true, trigger: { type: "manual", tableId: T.Orders }, actions: [{ type: "run_subworkflow", automationId: b2.id }] });
    const res = await runAutomationForRecord(owner, a2.id, o.id, "cycle-test");
    expect(res.status).toBe("failed");
    expect(res.detail).toMatch(/cycle/);
    await saveAutomation(owner, baseId, { id: caller.id, name: caller.name, trigger: caller.trigger as never, actions: caller.actions as never, isEnabled: false });
  });
});
