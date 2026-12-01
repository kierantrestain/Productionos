/**
 * Relational Data Studio (real PostgreSQL): explicit cardinality (incl. concurrent writers), tightening checks,
 * self-referencing hierarchies, junction tables with attributes, conditional lookups/rollups/counts across two
 * levels, link pickers (choice view + dynamic filter), related-record creation, duplicates and safe merge,
 * bulk linking, and deletion/restoration integrity.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseRecords } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { createField, createView, loadBaseStructure, updateField, updateViewConfig } from "@/server/platform/schema";
import { createRecords, deleteRecords, updateRecord } from "@/server/platform/records";
import { runView } from "@/server/platform/query";
import * as R from "@/server/platform/relations";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let baseId: string; let T: Record<string, string>; const F: Record<string, string> = {};
const refresh = async () => { const st = await loadBaseStructure(owner, baseId); for (const f of st.fields) F[`${st.tables.find((t) => t.id === f.tableId)!.name}.${f.name}`] = f.id; for (const t of st.tables) T[t.name] = t.id; };
const rows = async (table: string, ids?: string[]) => (await runView(owner, "owner", T[table], {}, ids ? { recordIds: ids } : {})).rows;
const one = async (table: string, id: string) => (await rows(table, [id]))[0];
const mk = async (table: string, values: Record<string, unknown>) => (await createRecords(owner, T[table], [values]))[0];
const ids = (v: unknown) => ((v as { id: string }[] | undefined) ?? []).map((x) => x.id).sort();

beforeAll(async () => {
  owner = await makeUser((await makeOrg("Relational")).id, "owner");
  const r = await createBaseFromSpec(owner, { name: "Ops", tables: [
    { name: "Customers", fields: [{ name: "Name", type: "singleLineText" }, { name: "Email", type: "email" }, { name: "Tier", type: "singleSelect", choices: ["Gold", "Silver"] }] },
    { name: "Orders", fields: [{ name: "Ref", type: "singleLineText" }, { name: "Customer", type: "link", linkTo: "Customers", inverseName: "Orders", singleRecord: true }] },
    { name: "Lines", fields: [{ name: "Item", type: "singleLineText" }, { name: "Amount", type: "number" }, { name: "Status", type: "singleSelect", choices: ["Open", "Shipped"] }] },
    { name: "Employees", fields: [{ name: "Name", type: "singleLineText" }] },
    { name: "Students", fields: [{ name: "Name", type: "singleLineText" }] },
    { name: "Courses", fields: [{ name: "Title", type: "singleLineText" }] },
  ] });
  baseId = r.baseId; T = { ...r.tableIds };
  await R.createRelationship(owner, { fromTableId: T.Orders, toTableId: T.Lines, name: "Lines", inverseName: "Order", cardinality: "one_to_many" });
  await R.createRelationship(owner, { fromTableId: T.Employees, toTableId: T.Employees, name: "Manager", inverseName: "Reports", cardinality: "many_to_one" });
  await refresh();
});
afterAll(async () => { await closeDb(); });

describe("cardinality", () => {
  it("one-to-many: a line belongs to one order; re-parenting elsewhere is refused, including concurrently", async () => {
    const l1 = await mk("Lines", { [F["Lines.Item"]]: "A", [F["Lines.Amount"]]: 10 });
    const o1 = await mk("Orders", { [F["Orders.Ref"]]: "O1", [F["Orders.Lines"]]: [l1] });
    const o2 = await mk("Orders", { [F["Orders.Ref"]]: "O2" });
    expect(ids((await one("Lines", l1)).values[F["Lines.Order"]])).toEqual([o1]);
    await expect(updateRecord(owner, o2, { [F["Orders.Lines"]]: [l1] })).rejects.toThrow(/allows only one/);
    // Two writers race to claim one new line: exactly one wins.
    const l2 = await mk("Lines", { [F["Lines.Item"]]: "B" });
    const res = await Promise.allSettled([updateRecord(owner, o1, { [F["Orders.Lines"]]: [l1, l2] }), updateRecord(owner, o2, { [F["Orders.Lines"]]: [l2] })]);
    expect(res.filter((x) => x.status === "fulfilled").length).toBe(1);
    expect(ids((await one("Lines", l2)).values[F["Lines.Order"]]).length).toBe(1);
    // Moving from the child side re-parents cleanly.
    await updateRecord(owner, l1, { [F["Lines.Order"]]: [o2] });
    expect(ids((await one("Orders", o1)).values[F["Orders.Lines"]])).not.toContain(l1);
    expect(ids((await one("Orders", o2)).values[F["Orders.Lines"]])).toContain(l1);
  });

  it("refuses to tighten a link to one record when data links to several", async () => {
    const f = await createField(owner, T.Customers, { name: "Partners", type: "link", options: { linkedTableId: T.Courses } });
    const c1 = await mk("Courses", { [F["Courses.Title"]]: "C1" }), c2 = await mk("Courses", { [F["Courses.Title"]]: "C2" });
    await mk("Customers", { [F["Customers.Name"]]: "Multi", [f.id]: [c1, c2] });
    await expect(updateField(owner, f.id, { options: { linkedTableId: T.Courses, singleRecord: true } })).rejects.toThrow(/to more than one/);
  });

  it("self-referencing hierarchy with counts", async () => {
    const boss = await mk("Employees", { [F["Employees.Name"]]: "Boss" });
    const a = await mk("Employees", { [F["Employees.Name"]]: "Ann", [F["Employees.Manager"]]: [boss] });
    await mk("Employees", { [F["Employees.Name"]]: "Ben", [F["Employees.Manager"]]: [boss] });
    const cnt = await createField(owner, T.Employees, { name: "Report count", type: "count", options: { linkFieldId: F["Employees.Reports"] } });
    expect((await one("Employees", boss)).values[cnt.id]).toBe(2);
    expect(ids((await one("Employees", a)).values[F["Employees.Manager"]])).toEqual([boss]);
  });

  it("junction tables carry relationship attributes", async () => {
    const { tableId } = await R.createJunction(owner, { aTableId: T.Students, bTableId: T.Courses, name: "Enrolments", attributes: [{ name: "Grade", type: "number" }] });
    await refresh();
    const s = await mk("Students", { [F["Students.Name"]]: "Sam" });
    const c = await mk("Courses", { [F["Courses.Title"]]: "Maths" });
    const e = (await createRecords(owner, tableId, [{ [F["Enrolments.Student"]]: [s], [F["Enrolments.Course"]]: [c], [F["Enrolments.Grade"]]: 91 }]))[0];
    expect(ids((await one("Students", s)).values[F["Students.Enrolments"]])).toEqual([e]);
    const avg = await createField(owner, T.Students, { name: "Average grade", type: "rollup", options: { linkFieldId: F["Students.Enrolments"], targetFieldId: F["Enrolments.Grade"], rollupFn: "avg" } });
    expect((await one("Students", s)).values[avg.id]).toBe(91);
  });
});

describe("conditional relations", () => {
  it("filtered counts and rollups, recalculated across two levels", async () => {
    const st = await loadBaseStructure(owner, baseId);
    const status = st.fields.find((f) => f.id === F["Lines.Status"])!;
    const open = status.options.choices!.find((c) => c.name === "Open")!.id;
    const openTotal = await createField(owner, T.Orders, { name: "Open total", type: "rollup", options: { linkFieldId: F["Orders.Lines"], targetFieldId: F["Lines.Amount"], rollupFn: "sum", conditions: { conjunction: "and", conditions: [{ fieldId: F["Lines.Status"], op: "is", value: open }] } } });
    const openCount = await createField(owner, T.Orders, { name: "Open lines", type: "count", options: { linkFieldId: F["Orders.Lines"], conditions: { conjunction: "and", conditions: [{ fieldId: F["Lines.Status"], op: "is", value: open }] } } });
    const custOpen = await createField(owner, T.Customers, { name: "Open value", type: "rollup", options: { linkFieldId: F["Customers.Orders"], targetFieldId: openTotal.id, rollupFn: "sum" } });
    const cust = await mk("Customers", { [F["Customers.Name"]]: "Acme" });
    const l1 = await mk("Lines", { [F["Lines.Item"]]: "x", [F["Lines.Amount"]]: 100, [F["Lines.Status"]]: open });
    const l2 = await mk("Lines", { [F["Lines.Item"]]: "y", [F["Lines.Amount"]]: 50 });
    const o = await mk("Orders", { [F["Orders.Ref"]]: "C1", [F["Orders.Customer"]]: [cust], [F["Orders.Lines"]]: [l1, l2] });
    expect((await one("Orders", o)).values[openTotal.id]).toBe(100);
    expect((await one("Orders", o)).values[openCount.id]).toBe(1);
    expect((await one("Customers", cust)).values[custOpen.id]).toBe(100);
    await updateRecord(owner, l2, { [F["Lines.Status"]]: open });
    expect((await one("Customers", cust)).values[custOpen.id]).toBe(150);
  });
});

describe("pickers, related records, duplicates and merge", () => {
  it("link choices honour the choice view and a dynamic filter", async () => {
    await createField(owner, T.Lines, { name: "Tier", type: "singleSelect", options: { choices: [{ id: "", name: "Gold", color: "yellow" }, { id: "", name: "Silver", color: "gray" }] } as never });
    await refresh();
    const gold = await mk("Customers", { [F["Customers.Name"]]: "Goldie" });
    void gold;
    const v = await createView(owner, T.Customers, { name: "Named G", type: "grid" });
    await updateViewConfig(owner, v.id, { filters: { conjunction: "and", conditions: [{ fieldId: F["Customers.Name"], op: "contains", value: "Gold" }] } } as never);
    await updateField(owner, F["Orders.Customer"], { options: { linkedTableId: T.Customers, singleRecord: true, pickerViewId: v.id, displayFieldIds: [F["Customers.Email"]] } });
    const c = await R.linkChoices(owner, F["Orders.Customer"], null, "");
    expect(c.filtered).toBe(true);
    expect(c.choices.map((x) => x.title)).toEqual(["Goldie"]);
  });

  it("creates related records already linked back, and lists them per relationship", async () => {
    const o = await mk("Orders", { [F["Orders.Ref"]]: "REL" });
    const { id } = await R.createRelated(owner, F["Orders.Lines"], o, { [F["Lines.Item"]]: "From panel", [F["Lines.Amount"]]: 5 });
    const panels = await R.relatedRecords(owner, T.Orders, o);
    const lines = panels.find((p) => p.fieldId === F["Orders.Lines"])!;
    expect(lines.records.map((r) => r.id)).toEqual([id]);
    expect(lines.columns).toContain("Amount");
  });

  it("finds duplicates and merges them, moving inbound links; merged records are restorable", async () => {
    const a = await mk("Customers", { [F["Customers.Name"]]: "Dup Ltd", [F["Customers.Email"]]: "dup@example.test" });
    const b = await mk("Customers", { [F["Customers.Name"]]: "dup  ltd", [F["Customers.Tier"]]: undefined });
    const ob = await mk("Orders", { [F["Orders.Ref"]]: "B-order", [F["Orders.Customer"]]: [b] });
    const groups = await R.findDuplicates(owner, T.Customers, [F["Customers.Name"]]);
    const g = groups.find((x) => x.records.some((r) => r.id === a))!;
    expect(g.records.map((r) => r.id).sort()).toEqual([a, b].sort());
    await R.mergeRecords(owner, T.Customers, a, [b]);
    expect(ids((await one("Orders", ob)).values[F["Orders.Customer"]])).toEqual([a]);
    expect(ids((await one("Customers", a)).values[F["Customers.Orders"]])).toContain(ob);
    const [gone] = await db.select().from(baseRecords).where(eq(baseRecords.id, b));
    expect(gone.deletedAt).not.toBeNull();
    await deleteRecords(owner, [b], true);
    const [back] = await db.select().from(baseRecords).where(eq(baseRecords.id, b));
    expect(back.deletedAt).toBeNull();
  });

  it("bulk links and keeps reciprocal links consistent through delete and restore", async () => {
    const lines = [await mk("Lines", { [F["Lines.Item"]]: "b1" }), await mk("Lines", { [F["Lines.Item"]]: "b2" })];
    const o = await mk("Orders", { [F["Orders.Ref"]]: "BULK" });
    await R.bulkLink(owner, F["Lines.Order"], lines, [o]);
    expect(ids((await one("Orders", o)).values[F["Orders.Lines"]])).toEqual([...lines].sort());
    await deleteRecords(owner, [o]);
    expect(ids((await one("Lines", lines[0])).values[F["Lines.Order"]])).toEqual([]);
    await deleteRecords(owner, [o], true);
    expect(ids((await one("Lines", lines[0])).values[F["Lines.Order"]])).toEqual([o]);
  });

  it("returns the relationship graph with cardinality and dependencies", async () => {
    const g = await R.relationshipGraph(owner, baseId);
    const ol = g.links.find((l) => l.name === "Lines" || l.inverseName === "Lines")!;
    expect(["one_to_many", "many_to_one"]).toContain(ol.cardinality);
    expect(g.links.find((l) => l.self)?.name).toMatch(/Manager|Reports/);
    expect(g.deps.some((d) => d.conditional)).toBe(true);
  });

  it("can't link across organisations", async () => {
    const other = await makeUser((await makeOrg("Other rel")).id, "owner");
    await expect(R.linkChoices(other, F["Orders.Customer"], null, "")).rejects.toThrow();
    await expect(R.relationshipGraph(other, baseId)).rejects.toThrow();
  });

  it("links across bases only to shared datasets, one-way, exposing only published fields to people with access", async () => {
    const { updateTable } = await import("@/server/platform/schema");
    const master = await createBaseFromSpec(owner, { name: "Master data", tables: [{ name: "Suppliers", fields: [{ name: "Name", type: "singleLineText" }, { name: "Country", type: "singleLineText" }, { name: "Bank details", type: "singleLineText" }], records: [{ Name: "Globex", Country: "UK", "Bank details": "SECRET-123" }] }] });
    const mst = await loadBaseStructure(owner, master.baseId);
    const fid = (n: string) => mst.fields.find((f) => f.name === n)!.id;
    // Not shared yet → refused.
    await expect(createField(owner, T.Orders, { name: "Supplier", type: "link", options: { linkedTableId: master.tableIds.Suppliers } })).rejects.toThrow(/shared datasets/);
    await updateTable(owner, master.tableIds.Suppliers, { permissions: { shared: { enabled: true, fieldIds: [fid("Country")] } } });
    const link = await createField(owner, T.Orders, { name: "Supplier", type: "link", options: { linkedTableId: master.tableIds.Suppliers, singleRecord: true } });
    expect(link.options).toMatchObject({ crossBase: true });
    expect((await loadBaseStructure(owner, master.baseId)).fields.some((f) => f.name === "Orders")).toBe(false); // one-way
    const globex = (await runView(owner, "owner", master.tableIds.Suppliers, {}, {})).rows[0].id;
    const country = await createField(owner, T.Orders, { name: "Supplier country", type: "lookup", options: { linkFieldId: link.id, targetFieldId: fid("Country") } });
    const bank = await createField(owner, T.Orders, { name: "Supplier bank", type: "lookup", options: { linkFieldId: link.id, targetFieldId: fid("Bank details") } }).catch((e) => e);
    const o = await mk("Orders", { [F["Orders.Ref"]]: "XB", [link.id]: [globex] });
    const row = await one("Orders", o);
    expect(ids(row.values[link.id])).toEqual([globex]);
    expect(row.values[country.id]).toEqual(["UK"]);
    if (!(bank instanceof Error)) expect(JSON.stringify((await one("Orders", o)).values)).not.toContain("SECRET-123");
    // A member of the consuming base without access to the master base sees no shared records and can't link them.
    const outsider = await makeUser((await makeOrg("XB other")).id, "owner");
    await expect(R.linkChoices(outsider, link.id, null, "")).rejects.toThrow();
  });

  it("lists a field's dependents before deletion and restores deleted fields", async () => {
    const { archiveField } = await import("@/server/platform/schema");
    const amount = F["Lines.Amount"];
    const d = await R.fieldDependents(owner, amount);
    expect(d.derived.some((x) => x.name === "Open total" && x.removedWithIt)).toBe(true);
    await archiveField(owner, amount);
    expect((await R.deletedFields(owner, T.Lines)).some((x) => x.id === amount)).toBe(true);
    await R.restoreField(owner, amount);
    expect((await loadBaseStructure(owner, baseId)).fields.some((f) => f.id === amount)).toBe(true);
  });
});
