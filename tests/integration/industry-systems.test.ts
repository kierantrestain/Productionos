/**
 * Mandatory real-world acceptance (real PostgreSQL): Construction, Manufacturing and Recruitment systems are
 * installed from their templates and operated end to end — relational data, reciprocal links, conditional and
 * multi-level roll-ups, relational public/organisation forms with line items and nested creation, contextual
 * record creation, approval workflows, duplicate submissions, malicious identifiers and a second organisation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseApprovals, baseViews } from "@/db/schema";
import { createAppFromTemplate } from "@/server/apps/templates";
import { loadBaseStructure } from "@/server/platform/schema";
import { runView } from "@/server/platform/query";
import { updateRecord } from "@/server/platform/records";
import { createRelated } from "@/server/platform/relations";
import { decideApproval } from "@/server/platform/approvals";
import { runDueWaits } from "@/server/platform/automations";
import { drainOutbox } from "@/server/workflows/engine";
import { runAcceptance } from "@/server/apps/architect";
import * as Fm from "@/server/platform/forms";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let member: Ctx; let outsider: Ctx;
type Sys = { baseId: string; appId: string; T: (n: string) => string; F: (t: string, n: string) => string; rows: (t: string) => Promise<{ id: string; values: Record<string, unknown> }[]>; form: (name: string) => Promise<Awaited<ReturnType<typeof Fm.formByToken>>> };
async function install(key: string): Promise<Sys> {
  const r = await createAppFromTemplate(owner, key) as { baseId: string; appId: string };
  const st = await loadBaseStructure(owner, r.baseId);
  const T = (n: string) => st.tables.find((t) => t.name === n)!.id;
  const F = (t: string, n: string) => { const f = st.fields.find((x) => x.tableId === T(t) && x.name === n); if (!f) throw new Error(`no field ${t}.${n}`); return f.id; };
  return { ...r, T, F,
    rows: async (t) => (await runView(owner, "owner", T(t), {}, {})).rows,
    form: async (name) => { const [v] = await db.select().from(baseViews).where(and(eq(baseViews.name, name), eq(baseViews.type, "form"), eq(baseViews.orgId, owner.orgId))); return Fm.formByToken(v.shareToken!); } };
}
const byName = (rows: { id: string; values: Record<string, unknown> }[], f: string, n: string) => rows.find((r) => r.values[f] === n)!;
const ids = (v: unknown) => ((v as { id: string }[] | undefined) ?? []).map((x) => x.id);

beforeAll(async () => {
  const org = await makeOrg("Acceptance A");
  owner = await makeUser(org.id, "owner"); member = await makeUser(org.id, "editor");
  outsider = await makeUser((await makeOrg("Acceptance B")).id, "owner");
});
afterAll(async () => { await closeDb(); });

describe("Construction", () => {
  let s: Sys;
  beforeAll(async () => { s = await install("construction"); });
  it("installs a working app whose acceptance checks pass", async () => {
    const acc = await runAcceptance(owner, s.appId);
    expect(acc.every((a) => a.ok)).toBe(true);
  });
  it("counts open defects per site and subcontractor (conditional), with reciprocal links", async () => {
    const sites = await s.rows("Sites");
    const a = byName(sites, s.F("Sites", "Site"), "Riverside Block A (demo)");
    expect(a.values[s.F("Sites", "Open defects")]).toBe(2);
    expect(a.values[s.F("Sites", "All defects")]).toBe(2);
    const subs = await s.rows("Subcontractors");
    expect(byName(subs, s.F("Subcontractors", "Company"), "Tidy Plumbing (demo)").values[s.F("Subcontractors", "Open defects")]).toBe(0);
  });
  it("the public defect form offers published sites, rejects forged ids and duplicate reports, and files a critical defect for approval", async () => {
    const def = await s.form("Report a defect");
    const siteQ = s.F("Defects", "Site");
    const choices = await Fm.formChoices(def, {}, { questionId: siteQ });
    expect(choices.choices.length).toBe(3);
    const site = choices.choices.find((c) => c.label === "Riverside Block B (demo)")!.ref;
    const critical = def.items.find((i) => i.fieldId === s.F("Defects", "Severity"))!.f!.options.choices!.find((c) => c.name === "Critical")!.id;
    const sites = await s.rows("Sites");
    await expect(Fm.submitForm(def, {}, { answers: { [siteQ]: [byName(sites, s.F("Sites", "Site"), "Riverside Block B (demo)").id], [s.F("Defects", "Defect")]: "x", [s.F("Defects", "Severity")]: critical } })).rejects.toThrow(/isn't valid/);
    const r = await Fm.submitForm(def, {}, { answers: { [siteQ]: [site], [s.F("Defects", "Defect")]: "Scaffold tie missing (demo)", [s.F("Defects", "Severity")]: critical } });
    await expect(Fm.submitForm(def, {}, { answers: { [siteQ]: [site], [s.F("Defects", "Defect")]: "scaffold tie missing (demo)", [s.F("Defects", "Severity")]: critical } })).rejects.toThrow(/already been reported/);
    await drainOutbox({});
    const [ap] = await db.select().from(baseApprovals).where(and(eq(baseApprovals.baseId, s.baseId), eq(baseApprovals.kind, "automation_step")));
    expect(ap.summary).toContain("Scaffold tie missing");
    await decideApproval(owner, ap.id, true); await runDueWaits(); await runDueWaits();
    const d = (await runView(owner, "owner", s.T("Defects"), {}, { recordIds: [r.id] })).rows[0];
    const inProgress = (await loadBaseStructure(owner, s.baseId)).fields.find((f) => f.id === s.F("Defects", "Status"))!.options.choices!.find((c) => c.name === "In progress")!.id;
    expect(d.values[s.F("Defects", "Status")]).toBe(inProgress);
  });
  it("an inspection report with defect line items creates linked defects in one go", async () => {
    const def = await s.form("Inspection report");
    const site = (await Fm.formChoices(def, {}, { questionId: s.F("Inspections", "Site") })).choices[0].ref;
    const fail = def.items.find((i) => i.fieldId === s.F("Inspections", "Result"))!.f!.options.choices!.find((c) => c.name === "Fail")!.id;
    const sev = (await loadBaseStructure(owner, s.baseId)).fields.find((f) => f.id === s.F("Defects", "Severity"))!.options.choices![1].id;
    const r = await Fm.submitForm(def, {}, { answers: { [s.F("Inspections", "Inspection")]: "Block B second fix (demo)", [s.F("Inspections", "Site")]: [site], [s.F("Inspections", "Result")]: fail,
      [s.F("Inspections", "Defects")]: [{ [s.F("Defects", "Defect")]: "Gap in fire stopping (demo)", [s.F("Defects", "Severity")]: sev }, { [s.F("Defects", "Defect")]: "Loose handrail (demo)", [s.F("Defects", "Severity")]: sev }] } });
    const insp = (await runView(owner, "owner", s.T("Inspections"), {}, { recordIds: [r.id] })).rows[0];
    expect(insp.values[s.F("Inspections", "Defects found")]).toBe(2);
  });
});

describe("Manufacturing", () => {
  let s: Sys;
  beforeAll(async () => { s = await install("manufacturing"); });
  it("rolls up line totals into PO totals and supplier spend (two levels)", async () => {
    const pos = await s.rows("Purchase orders");
    expect(byName(pos, s.F("Purchase orders", "PO"), "PO-1001 (demo)").values[s.F("Purchase orders", "Total")]).toBe(2900);
    const sup = byName(await s.rows("Suppliers"), s.F("Suppliers", "Supplier"), "Steelworks Ltd (demo)");
    expect(sup.values[s.F("Suppliers", "Spend")]).toBe(2900);
    expect(byName(pos, s.F("Purchase orders", "PO"), "PO-1002 (demo)").values[s.F("Purchase orders", "Failed inspections")]).toBe(1);
  });
  it("the organisation PO form creates the order with line items; submitting it goes through approval", async () => {
    const def = await s.form("New purchase order");
    await expect(Fm.formPayload(def, {})).rejects.toThrow(/Sign in/);
    await expect(Fm.formPayload(def, { session: outsider })).rejects.toThrow(/only for members/);
    const sup = (await Fm.formChoices(def, { session: member }, { questionId: s.F("Purchase orders", "Supplier") })).choices.find((c) => c.label === "Polymer Co (demo)")!.ref;
    const prod = (await Fm.formChoices(def, { session: member }, { questionId: s.F("Purchase orders", "Lines"), lineFieldId: s.F("PO lines", "Product") })).choices.find((c) => c.label === "Nylon washer (demo)")!.ref;
    const r = await Fm.submitForm(def, { session: member }, { submissionKey: "po-form-0001", answers: { [s.F("Purchase orders", "PO")]: "PO-2001 (demo)", [s.F("Purchase orders", "Supplier")]: [sup],
      [s.F("Purchase orders", "Lines")]: [{ [s.F("PO lines", "Line")]: "Washers", [s.F("PO lines", "Product")]: [prod], [s.F("PO lines", "Qty")]: 3000, [s.F("PO lines", "Unit price")]: 0.25 }] } });
    expect((await Fm.submitForm(def, { session: member }, { submissionKey: "po-form-0001", answers: {} })).duplicate).toBe(true);
    let po = (await runView(owner, "owner", s.T("Purchase orders"), {}, { recordIds: [r.id] })).rows[0];
    const lines = (await s.rows("PO lines")).filter((l) => ids(l.values[s.F("PO lines", "Purchase order")]).includes(r.id));
    expect(lines.map((l) => [l.values[s.F("PO lines", "Qty")], l.values[s.F("PO lines", "Unit price")], l.values[s.F("PO lines", "Line total")]])).toEqual([[3000, 0.25, 750]]);
    expect(po.values[s.F("Purchase orders", "Total")]).toBe(750);
    const submitted = (await loadBaseStructure(owner, s.baseId)).fields.find((f) => f.id === s.F("Purchase orders", "Status"))!.options.choices!.find((c) => c.name === "Submitted")!.id;
    await updateRecord(member, r.id, { [s.F("Purchase orders", "Status")]: submitted });
    await drainOutbox({});
    const [ap] = await db.select().from(baseApprovals).where(and(eq(baseApprovals.baseId, s.baseId), eq(baseApprovals.kind, "automation_step"), eq(baseApprovals.status, "pending")));
    expect(ap.summary).toContain("PO-2001");
    await decideApproval(owner, ap.id, true); await runDueWaits(); await runDueWaits();
    po = (await runView(owner, "owner", s.T("Purchase orders"), {}, { recordIds: [r.id] })).rows[0];
    const approved = (await loadBaseStructure(owner, s.baseId)).fields.find((f) => f.id === s.F("Purchase orders", "Status"))!.options.choices!.find((c) => c.name === "Approved")!.id;
    expect(po.values[s.F("Purchase orders", "Status")]).toBe(approved);
  });
  it("contextual creation: a new line from the order page links back to the order", async () => {
    const po = byName(await s.rows("Purchase orders"), s.F("Purchase orders", "PO"), "PO-1002 (demo)");
    const { id } = await createRelated(owner, s.F("Purchase orders", "Lines"), po.id, { [s.F("PO lines", "Line")]: "Extra washers", [s.F("PO lines", "Qty")]: 100, [s.F("PO lines", "Unit price")]: 0.2 });
    const line = (await runView(owner, "owner", s.T("PO lines"), {}, { recordIds: [id] })).rows[0];
    expect(ids(line.values[s.F("PO lines", "Purchase order")])).toEqual([po.id]);
  });
});

describe("Recruitment agency", () => {
  let s: Sys;
  beforeAll(async () => { s = await install("recruitment-agency"); });
  it("the public application form offers only open vacancies, never exposes the talent pool, and creates the candidate with the application", async () => {
    const def = await s.form("Apply for a role");
    const roles = await Fm.formChoices(def, {}, { questionId: s.F("Applications", "Vacancy") });
    expect(roles.choices.map((c) => c.label).sort()).toEqual(["Backend Developer (demo)", "Practice Nurse (demo)"]);
    expect(roles.choices[0].details?.length).toBeGreaterThan(0);
    const pool = await Fm.formChoices(def, {}, { questionId: s.F("Applications", "Candidate") });
    expect(pool.choices).toEqual([]);
    const role = roles.choices.find((c) => c.label === "Practice Nurse (demo)")!.ref;
    const r = await Fm.submitForm(def, {}, { answers: { [s.F("Applications", "Vacancy")]: [role],
      [s.F("Applications", "Candidate")]: [{ create: { [s.F("Candidates", "Name")]: "Casey Lane (demo)", [s.F("Candidates", "Email")]: "casey@example.test" } }], [s.F("Applications", "Cover note")]: "5 years' experience." } });
    const app = (await runView(owner, "owner", s.T("Applications"), {}, { recordIds: [r.id] })).rows[0];
    expect(String(app.values[s.F("Applications", "Application")])).toMatch(/^Web application \d{4}-/);
    const cand = byName(await s.rows("Candidates"), s.F("Candidates", "Name"), "Casey Lane (demo)");
    expect(ids(cand.values[s.F("Candidates", "Applications")])).toEqual([r.id]);
    const vac = byName(await s.rows("Vacancies"), s.F("Vacancies", "Vacancy"), "Practice Nurse (demo)");
    expect(vac.values[s.F("Vacancies", "Applications count")]).toBe(2);
  });
  it("conditional counts and the offer → approval → placement workflow", async () => {
    const emp = byName(await s.rows("Employers"), s.F("Employers", "Employer"), "BrightTech (demo)");
    expect(emp.values[s.F("Employers", "Open vacancies")]).toBe(1);
    const be = byName(await s.rows("Vacancies"), s.F("Vacancies", "Vacancy"), "Backend Developer (demo)");
    expect(be.values[s.F("Vacancies", "In interview")]).toBe(1);
    const app = byName(await s.rows("Applications"), s.F("Applications", "Application"), "Jamie → Backend (demo)");
    const offer = (await loadBaseStructure(owner, s.baseId)).fields.find((f) => f.id === s.F("Applications", "Stage"))!.options.choices!.find((c) => c.name === "Offer")!.id;
    await updateRecord(owner, app.id, { [s.F("Applications", "Stage")]: offer });
    await drainOutbox({});
    const [ap] = await db.select().from(baseApprovals).where(and(eq(baseApprovals.baseId, s.baseId), eq(baseApprovals.kind, "automation_step"), eq(baseApprovals.status, "pending")));
    await decideApproval(owner, ap.id, true); await runDueWaits(); await runDueWaits();
    const placements = await s.rows("Placements");
    const p = placements.find((x) => ids(x.values[s.F("Placements", "Application")]).includes(app.id));
    expect(p).toBeTruthy();
  });
  it("a second organisation can't reach this system's records or forms by id", async () => {
    await expect(runView(outsider, "owner", s.T("Candidates"), {}, {})).rejects.toThrow();
    const def = await s.form("Apply for a role");
    await expect(Fm.formByView(outsider, def.view.id)).rejects.toThrow();
  });
});
