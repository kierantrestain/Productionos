/** System advisor: finds missing relationships, text-typed dates, near-duplicate options and duplicates; fixes safely. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { createBaseFromSpec } from "@/server/platform/spec";
import { loadBaseStructure } from "@/server/platform/schema";
import { runView } from "@/server/platform/query";
import { adviseBase, applySuggestion } from "@/server/apps/advisor";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let baseId: string; let T: Record<string, string>;
beforeAll(async () => {
  owner = await makeUser((await makeOrg("Advisor")).id, "owner");
  const r = await createBaseFromSpec(owner, { name: "Jobs", tables: [
    { name: "Customers", fields: [{ name: "Name", type: "singleLineText" }], records: [{ Name: "Acme" }, { Name: "Bolt" }, { Name: "Acme" }] },
    { name: "Jobs", fields: [{ name: "Job", type: "singleLineText" }, { name: "Customer", type: "singleLineText" }, { name: "Due", type: "singleLineText" }, { name: "Status", type: "singleSelect", choices: ["In progress", "In Progress ", "Done"] }],
      records: [{ Job: "J1", Customer: "Acme", Due: "2026-06-01" }, { Job: "J2", Customer: "bolt", Due: "2026-06-03" }, { Job: "J3", Customer: "Nobody", Due: "2026-06-04" }] },
  ] });
  baseId = r.baseId; T = r.tableIds;
});
afterAll(async () => { await closeDb(); });

describe("system advisor", () => {
  it("explains problems with evidence and fixes the missing relationship by matching names", async () => {
    const s = await adviseBase(owner, baseId);
    const kinds = s.map((x) => x.kind);
    expect(kinds).toEqual(expect.arrayContaining(["missing_relationship", "text_dates", "similar_choices", "duplicates"]));
    const rel = s.find((x) => x.kind === "missing_relationship")!;
    expect(rel.title).toContain("Customers");
    const r = await applySuggestion(owner, baseId, rel.id);
    expect(r.message).toMatch(/linked 2 records; 1 value didn't match/);
    const st = await loadBaseStructure(owner, baseId);
    const link = st.fields.find((f) => f.name === "Customer (linked)")!;
    const jobs = (await runView(owner, "owner", T.Jobs, {}, {})).rows;
    expect(jobs.filter((j) => ((j.values[link.id] as unknown[]) ?? []).length).length).toBe(2);
    // Readers can't apply fixes.
    const reader = await makeUser(owner.orgId, "reader");
    const choice = (await adviseBase(owner, baseId)).find((x) => x.kind === "similar_choices")!;
    await expect(applySuggestion(reader, baseId, choice.id)).rejects.toThrow();
    await applySuggestion(owner, baseId, choice.id);
    const status = (await loadBaseStructure(owner, baseId)).fields.find((f) => f.name === "Status")!;
    expect(status.options.choices!.length).toBe(2);
  });
});
