/**
 * Human approval steps and relationship-change triggers (real PostgreSQL): a run pauses at the approval step,
 * resumes only when a person approves (exactly once), stops when rejected, and tokens/agents can't decide.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { automationWaits, baseApprovals } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { createRecords, listComments, updateRecord } from "@/server/platform/records";
import { loadBaseStructure } from "@/server/platform/schema";
import { runDueWaits, saveAutomation } from "@/server/platform/automations";
import { decideApproval } from "@/server/platform/approvals";
import { drainOutbox } from "@/server/workflows/engine";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let baseId: string; let T: Record<string, string>; const F: Record<string, string> = {};
beforeAll(async () => {
  owner = await makeUser((await makeOrg("Approvals")).id, "owner");
  const r = await createBaseFromSpec(owner, { name: "Purchasing", tables: [
    { name: "POs", fields: [{ name: "PO", type: "singleLineText" }, { name: "Supplier", type: "link", linkTo: "Suppliers", inverseName: "POs" }] },
    { name: "Suppliers", fields: [{ name: "Name", type: "singleLineText" }], records: [{ Name: "Acme" }] },
  ] });
  baseId = r.baseId; T = r.tableIds;
  const st = await loadBaseStructure(owner, baseId);
  for (const f of st.fields) F[`${st.tables.find((t) => t.id === f.tableId)!.name}.${f.name}`] = f.id;
});
afterAll(async () => { await closeDb(); });
const pending = async () => db.select().from(baseApprovals).where(and(eq(baseApprovals.baseId, baseId), eq(baseApprovals.kind, "automation_step"), eq(baseApprovals.status, "pending")));

describe("approval steps", () => {
  it("pause until approved, then continue exactly once; rejection stops the run", async () => {
    await saveAutomation(owner, baseId, { name: "PO approval", isEnabled: true, trigger: { type: "record_created", tableId: T.POs }, actions: [
      { type: "add_comment", body: "Submitted {PO}" }, { type: "request_approval", message: "Approve {PO}?" }, { type: "add_comment", body: "Approved {PO}" },
    ] });
    const [po] = await createRecords(owner, T.POs, [{ [F["POs.PO"]]: "PO-1" }]);
    await drainOutbox({});
    const [ap] = (await pending()).filter((x) => x.summary.includes("PO-1"));
    expect(ap.summary).toContain("Approve PO-1?");
    expect((await listComments(owner, po)).map((c) => c.body)).toEqual(["Submitted PO-1"]);
    await runDueWaits(); // nothing resumes before approval
    expect((await listComments(owner, po)).length).toBe(1);
    // Machine credentials can't decide.
    await expect(decideApproval({ ...owner, via: "mcp_token" }, ap.id, true)).rejects.toThrow(/signed-in person/);
    await decideApproval(owner, ap.id, true);
    await runDueWaits(); await runDueWaits();
    expect((await listComments(owner, po)).map((c) => c.body).sort()).toEqual(["Approved PO-1", "Submitted PO-1"]);
    // Rejection.
    const [po2] = await createRecords(owner, T.POs, [{ [F["POs.PO"]]: "PO-2" }]);
    await drainOutbox({});
    const [ap2] = (await pending()).filter((x) => x.summary.includes("PO-2"));
    await decideApproval(owner, ap2.id, false);
    await runDueWaits();
    expect((await listComments(owner, po2)).map((c) => c.body)).toEqual(["Submitted PO-2"]);
    const [w] = await db.select().from(automationWaits).where(eq(automationWaits.recordId, po2));
    expect(w.status).toBe("cancelled"); expect(w.error).toMatch(/Rejected/);
  });

  it("relationship changes trigger automations that watch the link field", async () => {
    await saveAutomation(owner, baseId, { name: "Supplier linked", isEnabled: true, trigger: { type: "record_updated", tableId: T.POs, watchFieldIds: [F["POs.Supplier"]] }, actions: [{ type: "add_comment", body: "Supplier changed" }] });
    const [po] = await createRecords(owner, T.POs, [{ [F["POs.PO"]]: "PO-3" }]);
    await drainOutbox({});
    const { runView } = await import("@/server/platform/query");
    const acme = (await runView(owner, "owner", T.Suppliers, {}, {})).rows[0].id;
    await updateRecord(owner, po, { [F["POs.PO"]]: "PO-3b" }); // not the link: no run
    await updateRecord(owner, po, { [F["POs.Supplier"]]: [acme] });
    await drainOutbox({});
    const bodies = (await listComments(owner, po)).map((c) => c.body);
    expect(bodies.filter((b) => b === "Supplier changed").length).toBe(1);
  });
});
