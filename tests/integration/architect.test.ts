/**
 * AI System Architect: recoverable creation (no orphans), deep binding validation, inspection and repair,
 * incremental patches (validated, previewed, applied, undone on failure, rolled back), acceptance checks
 * and crash recovery. The AI is MOCK-ONLY (a scripted model returns the patch); everything else is real.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { apps, architectRuns, baseAutomations, baseFields, bases } from "@/db/schema";
import { createSystem, createAppFromTemplate } from "@/server/apps/templates";
import { applyPatch, inspectSystem, previewPatch, proposePatch, recoverStaleRuns, rollbackRun } from "@/server/apps/architect";
import { archiveField, loadBaseStructure } from "@/server/platform/schema";
import { __setAiClient } from "@/server/platform/ai";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";
import type { AppConfig } from "@/lib/apps/types";

let owner: Ctx; let appId: string; let baseId: string;
beforeAll(async () => {
  owner = await makeUser((await makeOrg("Architect")).id, "owner");
  const r = await createAppFromTemplate(owner, "agency-crm");
  appId = r.appId; baseId = r.baseId;
  expect(r.acceptance.every((a) => a.ok)).toBe(true);
});
afterAll(async () => { __setAiClient(null); await closeDb(); });
const fieldNames = async (table: string) => { const st = await loadBaseStructure(owner, baseId); const t = st.tables.find((x) => x.name === table)!; return st.fields.filter((f) => f.tableId === t.id).map((f) => f.name); };
const draft = async () => (await db.select().from(apps).where(eq(apps.id, appId)))[0].draft as unknown as AppConfig;

describe("recoverable system creation", () => {
  it("a failure after the base and automations exist leaves nothing orphaned", async () => {
    const before = (await db.select().from(bases).where(eq(bases.orgId, owner.orgId))).filter((b) => !b.archivedAt).length;
    await expect(createSystem(owner, { name: "Half", tables: [{ name: "Jobs", fields: [{ name: "Job", type: "singleLineText" }] }] },
      { name: "Half app", automations: [{ key: "a", name: "Note", trigger: { type: "record_created", table: "Jobs" }, actions: [{ type: "add_comment", body: "x" }] }],
        pages: [{ key: "home", title: "Home", components: [{ type: "table", w: 12, props: { title: "Ghost", data: { table: "NoSuchTable" } } }] }] } as never)).rejects.toThrow();
    const after = (await db.select().from(bases).where(eq(bases.orgId, owner.orgId))).filter((b) => !b.archivedAt).length;
    expect(after).toBe(before);
    const [run] = await db.select().from(architectRuns).where(and(eq(architectRuns.orgId, owner.orgId), eq(architectRuns.kind, "create_system"), eq(architectRuns.status, "failed")));
    expect(run.journal.map((j) => j.op)).toEqual(["create_base", "create_automation"]);
    const autos = await db.select().from(baseAutomations).where(eq(baseAutomations.id, String(run.journal[1].ref.automationId)));
    expect(autos[0].archivedAt).not.toBeNull();
  });

  it("crashed runs are compensated by the job runner", async () => {
    const r = await createSystem(owner, { name: "Crashy", tables: [{ name: "T", fields: [{ name: "N", type: "singleLineText" }] }] }, { name: "Crashy app", pages: [{ key: "home", title: "Home", components: [{ type: "heading", w: 12, props: { title: "Hi" } }] }] });
    await db.update(architectRuns).set({ status: "running", heartbeatAt: new Date(Date.now() - 3600_000) }).where(eq(architectRuns.id, r.runId));
    expect((await recoverStaleRuns()).recovered).toBeGreaterThanOrEqual(1);
    expect((await db.select().from(bases).where(eq(bases.id, r.baseId)))[0].archivedAt).not.toBeNull();
    expect((await db.select().from(apps).where(eq(apps.id, r.appId)))[0].archivedAt).not.toBeNull();
  });
});

describe("incremental patches on an existing system", () => {
  it("validates against the live structure before changing anything", async () => {
    const p = await previewPatch(owner, appId, [{ op: "add_field", table: "Deals", field: { name: "Value", type: "number" } }, { op: "add_component", page: "Nowhere", type: "kpi", title: "x", table: "Deals", width: 3 }]);
    expect(p.problems.join(" ")).toMatch(/already exists/);
    expect(p.problems.join(" ")).toMatch(/unknown page/);
    await expect(applyPatch(owner, appId, [{ op: "add_field", table: "Nope", field: { name: "X", type: "singleLineText" } }])).rejects.toThrow(/unknown table/);
  });

  it("AI proposes a small patch; applying it changes schema + draft only, passes acceptance, and rolls back cleanly", async () => {
    let calls = 0;
    __setAiClient({ messages: { parse: async () => { calls++; return { stop_reason: "end_turn", parsed_output: {
      summary: "Track deal probability and show it on the dashboard.", questions: [],
      ops: [
        { op: "add_field", table: "Deals", field: { name: "Probability", type: "percent" } },
        { op: "rename_field", table: "Deals", field: "Owner", newName: "Account owner" },
        { op: "add_page", title: "Forecast", kind: "dashboard" },
        { op: "add_component", page: "Forecast", type: "kpi", title: "Pipeline", table: "Deals", aggregate: "sum", valueField: "Value", width: 4 },
        { op: "add_automation", name: "Flag big deals", table: "Deals", when: "record_created", comment: "New deal: {Deal}" },
      ] } }; } } });
    const proposal = await proposePatch(owner, appId, "Add deal probability and a forecast page");
    expect(calls).toBe(1);
    expect(proposal.problems).toEqual([]);
    expect(proposal.preview.destructive).toBe(false);
    const res = await applyPatch(owner, appId, proposal.ops, { request: "forecast", source: "ai" });
    expect(res.acceptance.every((a) => a.ok)).toBe(true);
    expect(await fieldNames("Deals")).toEqual(expect.arrayContaining(["Probability", "Account owner"]));
    expect((await draft()).pages.some((p) => p.title === "Forecast")).toBe(true);
    const [auto] = await db.select().from(baseAutomations).where(and(eq(baseAutomations.baseId, baseId), eq(baseAutomations.name, "Flag big deals")));
    expect(auto.isEnabled).toBe(false); // generated automations start switched off
    // Rollback: new field archived, rename undone, draft restored, automation archived. Data is kept.
    await rollbackRun(owner, res.runId);
    const names = await fieldNames("Deals");
    expect(names).toContain("Owner"); expect(names).not.toContain("Probability"); expect(names).not.toContain("Account owner");
    expect((await draft()).pages.some((p) => p.title === "Forecast")).toBe(false);
    expect((await db.select().from(baseAutomations).where(eq(baseAutomations.id, auto.id)))[0].archivedAt).not.toBeNull();
    await expect(rollbackRun(owner, res.runId)).rejects.toThrow(/Only successful runs/);
  });

  it("a failing step undoes everything the patch already did", async () => {
    // Adding "Tier" succeeds; making it required then fails because every existing client is empty.
    await expect(applyPatch(owner, appId, [
      { op: "add_field", table: "Clients", field: { name: "Tier", type: "singleSelect", choices: ["Gold", "Silver"] } },
      { op: "set_field_rules", table: "Clients", field: "Tier", required: true },
    ])).rejects.toThrow(/required/);
    expect(await fieldNames("Clients")).not.toContain("Tier");
  });
});

describe("inspection and repair", () => {
  it("finds bindings broken by later schema changes and repairs them with a patch", async () => {
    const st = await loadBaseStructure(owner, baseId);
    const deals = st.tables.find((t) => t.name === "Deals")!;
    const cycle = st.fields.find((f) => f.tableId === deals.id && f.name === "Cycle days")!;
    const cfg = await draft();
    const uses = cfg.pages.some((p) => p.components.some((c) => c.props.fieldId === cycle.id || c.props.fieldIds?.includes(cycle.id)));
    await archiveField(owner, cycle.id);
    const report = await inspectSystem(owner, appId);
    if (uses) {
      expect(report.problems.some((p) => p.severity === "error" && /field that no longer exists/.test(p.message))).toBe(true);
      await applyPatch(owner, appId, report.repairs, { source: "user" });
      expect((await inspectSystem(owner, appId)).problems.filter((p) => p.severity === "error")).toEqual([]);
    } else {
      expect(report.problems.filter((p) => p.severity === "error")).toEqual([]);
    }
    expect((await db.select().from(baseFields).where(eq(baseFields.id, cycle.id)))[0].archivedAt).not.toBeNull();
  });
});

describe("external AI clients propose, people approve", () => {
  it("an MCP app proposal is validated, filed for approval, and applied only by a creator", async () => {
    const { createToken } = await import("@/server/auth/tokens");
    const { authenticateToken } = await import("@/server/auth/tokens");
    const { handleMcp } = await import("@/server/mcp/server");
    const { listApprovals, decideApproval } = await import("@/server/platform/approvals");
    const editor = await makeUser(owner.orgId, "editor");
    const t = await createToken(editor, { kind: "mcp", name: "Claude", scopes: ["apps:propose", "workspace:read"] });
    const auth = await authenticateToken(t.token, "mcp");
    if (!auth.ok) throw new Error("auth");
    const call = async (args: Record<string, unknown>) => ((await handleMcp(auth.ctx, auth.scopes, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_app_change", arguments: args } }))!.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect((await call({ appId, summary: "bad", ops: [{ op: "add_field", table: "Nope", field: { name: "X", type: "singleLineText" } }] })).status).toBe("invalid");
    const ok = await call({ appId, summary: "Add a region to clients", ops: [{ op: "add_field", table: "Clients", field: { name: "Region", type: "singleSelect", choices: ["UK", "EU"] } }] });
    expect(ok.status).toBe("pending_approval");
    expect(await fieldNames("Clients")).not.toContain("Region"); // nothing applied yet
    const pending = (await listApprovals(owner, baseId)).find((a) => a.kind === "app_patch")!;
    await expect(decideApproval(editor, pending.id, true)).rejects.toThrow(/Only creators|can't approve/);
    await expect(decideApproval(auth.ctx, pending.id, true)).rejects.toThrow(/signed-in person/);
    await decideApproval(owner, pending.id, true);
    expect(await fieldNames("Clients")).toContain("Region");
  });
});
