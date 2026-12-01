/**
 * Every app/system template installs without AI through the one createSystem path into a fresh org, passes
 * its acceptance checks, and is a complete system: relational tables, automations, multi-page app with
 * KPIs/charts, and sample data labelled as fictional. Every non-detail component must also load without error.
 */
import { afterAll, describe, expect, it } from "vitest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseAutomations, baseFields, baseRecords, baseTables, bases } from "@/db/schema";
import { findPage, resolveRuntime } from "@/server/apps/apps";
import { componentData } from "@/server/apps/data";
import { APP_TEMPLATES, createAppFromTemplate } from "@/server/apps/templates";
import { SYSTEM_TEMPLATES } from "@/server/apps/system-templates";
import { makeOrg, makeUser } from "../support/factory";

afterAll(async () => { await closeDb(); });

describe("system template library", () => {
  it("registers the 11 industry-neutral systems alongside the existing templates (12 systems with the client portal)", () => {
    const keys = ["crm", "project-management", "inventory", "procurement", "recruitment", "employee-onboarding", "asset-management", "field-operations", "quality-management", "customer-support", "expense-approvals"];
    expect(Object.keys(SYSTEM_TEMPLATES).sort()).toEqual([...keys].sort());
    for (const k of [...keys, "client-portal", "agency-crm"]) expect(APP_TEMPLATES[k], k).toBeTruthy();
  });

  it("base() returns a fresh copy each call", () => {
    for (const t of Object.values(SYSTEM_TEMPLATES)) {
      const a = t.base(); a.tables[0].name = "mutated";
      expect(t.base().tables[0].name).not.toBe("mutated");
    }
  });

  it("each template enables at most one automation", () => {
    for (const [k, t] of Object.entries(APP_TEMPLATES)) expect((t.app.automations ?? []).filter((a) => a.enabled).length, k).toBeLessThanOrEqual(1);
  });

  for (const key of Object.keys(APP_TEMPLATES)) {
    it(`installs “${key}” into a fresh org and passes acceptance`, async () => {
      const org = await makeOrg(`Tpl ${key}`);
      const owner = await makeUser(org.id, "owner");
      const r = await createAppFromTemplate(owner, key);

      const failures = r.acceptance.filter((a) => !a.ok);
      expect(failures, `acceptance failures for ${key}: ${JSON.stringify(failures)}`).toEqual([]);

      const tables = await db.select().from(baseTables).where(and(eq(baseTables.baseId, r.baseId), isNull(baseTables.archivedAt)));
      expect(tables.length, `${key} tables`).toBeGreaterThanOrEqual(2);
      const fields = await db.select().from(baseFields).where(and(inArray(baseFields.tableId, tables.map((t) => t.id)), isNull(baseFields.archivedAt)));
      expect(fields.filter((f) => f.type === "link").length, `${key} link fields`).toBeGreaterThanOrEqual(1);

      const autos = await db.select().from(baseAutomations).where(and(eq(baseAutomations.baseId, r.baseId), isNull(baseAutomations.archivedAt)));
      expect(autos.length, `${key} automations`).toBeGreaterThanOrEqual(key === "client-portal" ? 0 : 1);

      const rt = await resolveRuntime(owner, r.slug);
      expect(rt.config.pages.length, `${key} pages`).toBeGreaterThanOrEqual(3);
      const comps = rt.config.pages.flatMap((p) => p.components);
      expect(comps.some((c) => c.type === "kpi" || c.type === "chart"), `${key} kpi/chart`).toBe(true);

      // Every component on every non-detail page loads real data (componentData reports errors rather than throwing).
      const errors: string[] = [];
      for (const p of rt.config.pages.filter((x) => x.kind !== "detail")) {
        const page = findPage(rt, p.slug)!;
        for (const c of page.components) {
          const d = await componentData({ ctx: owner, rt, page }, c);
          if (d.kind === "error") errors.push(`${p.title} → ${c.type} “${c.props.title ?? ""}”: ${d.message}`);
        }
      }
      expect(errors, `${key} component errors`).toEqual([]);

      // Fixture-exact KPIs over computed fields (formula over a rollup, rollup of a rollup).
      const kpiValue = async (title: string) => {
        const page = findPage(rt, "dashboard")!;
        const c = page.components.find((x) => x.props.title === title)!;
        return (await componentData({ ctx: owner, rt, page }, c)) as { kind: string; value?: number };
      };
      if (key === "crm") expect(await kpiValue("Weighted pipeline")).toMatchObject({ kind: "kpi", value: 37600 });
      if (key === "expense-approvals") {
        expect(await kpiValue("Value awaiting")).toMatchObject({ kind: "kpi", value: 226.9 });
        expect(await kpiValue("Budget remaining")).toMatchObject({ kind: "kpi", value: 15123.9 });
      }

      // Sample data is clearly labelled fictional.
      const spec = APP_TEMPLATES[key].base();
      const [base] = await db.select().from(bases).where(eq(bases.id, r.baseId));
      expect(base.description ?? "", `${key} base description`).toMatch(/demo/i);
      const first = tables.find((t) => t.name === spec.tables[0].name)!;
      const rows = await db.select().from(baseRecords).where(and(eq(baseRecords.tableId, first.id), isNull(baseRecords.deletedAt)));
      expect(rows.length, `${key} sample records`).toBeGreaterThan(0);
      if (key in SYSTEM_TEMPLATES || key === "client-portal") {
        for (const row of rows) expect(JSON.stringify(row.data), `${key} first-table record labelled (demo)`).toContain("(demo)");
      }
    });
  }
});
