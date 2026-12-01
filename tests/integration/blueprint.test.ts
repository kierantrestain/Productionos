/**
 * Editable system blueprint (real PostgreSQL; no AI): start blank, edit tables, relationships, forms and
 * permissions, validate, then build. Checks the built base matches the reviewed blueprint.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseFields, baseTables, baseViews } from "@/db/schema";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx;
beforeAll(async () => { owner = await makeUser((await makeOrg("Blueprint")).id, "owner"); });
afterAll(async () => { await closeDb(); });

describe("editable system blueprint", () => {
  it("a blank blueprint edited by hand builds exactly what was reviewed", async () => {
    const { blankPlan, reviewPlan, applyPlan } = await import("@/server/apps/ai-plan");
    const p = blankPlan("Field service");
    expect(reviewPlan(p)).toEqual([]);
    const f = (name: string, type: string, extra: Record<string, unknown> = {}) => ({ name, type, choices: [], linkTo: "", via: "", target: "", fn: "", formula: "", ...extra }) as never;
    p.tables[0].name = "Jobs"; p.permissions[0].table = "Jobs"; p.pages[0].components[0].table = "Jobs";
    p.tables.push({ name: "Visits", description: "", sampleRows: [], fields: [f("Visit", "singleLineText"), f("Job", "link", { linkTo: "Jobs" }), f("Hours", "number")] });
    p.tables[0].fields.push(f("Visit count", "count", { via: "Visits" }));
    // A form may not ask for a calculated field.
    p.forms.push({ name: "Log a visit", table: "Visits", fields: ["Visit", "Job", "Hours"], access: "public" }, { name: "Bad", table: "Jobs", fields: ["Visit count"], access: "organisation" });
    expect(reviewPlan(p).join(" ")).toMatch(/can't ask for calculated field/);
    p.forms.pop();
    p.permissions.push({ table: "Visits", create: "editor", edit: "creator", delete: "owner", records: "own" });
    expect(reviewPlan(p)).toEqual([]);
    // Duplicate names are reported first and plainly.
    const dupe = structuredClone(p); dupe.tables[1].name = "jobs";
    expect(reviewPlan(dupe)).toEqual(["Duplicate table name “jobs”: rename one of them."]);
    // A broken reference is reported, not built.
    const broken = structuredClone(p); broken.forms[0].table = "Nope";
    expect(reviewPlan(broken).join(" ")).toMatch(/unknown table “Nope”/);
    await expect(applyPlan(owner, broken)).rejects.toThrow(/problems/);

    const built = await applyPlan(owner, p) as { baseId: string };
    const tables = await db.select().from(baseTables).where(eq(baseTables.baseId, built.baseId));
    const visits = tables.find((t) => t.name === "Visits")!;
    expect(visits.permissions).toMatchObject({ create: "editor", edit: "creator", delete: "owner", records: { mode: "own" } });
    const [form] = await db.select().from(baseViews).where(and(eq(baseViews.tableId, visits.id), eq(baseViews.type, "form")));
    expect(form.name).toBe("Log a visit");
    const cfg = form.config.form as unknown as { items: { fieldId: string }[]; access: { mode: string } };
    expect(cfg.access.mode).toBe("public");
    const fields = await db.select().from(baseFields).where(eq(baseFields.tableId, visits.id));
    expect(cfg.items.map((i) => fields.find((x) => x.id === i.fieldId)?.name)).toEqual(["Visit", "Job", "Hours"]);
    const jobs = tables.find((t) => t.name === "Jobs")!;
    const jobFields = await db.select().from(baseFields).where(eq(baseFields.tableId, jobs.id));
    expect(jobFields.find((x) => x.name === "Visit count")?.type).toBe("count");
  });
});
