/** Reusable form templates (real PostgreSQL): save → gallery → preview compatibility → install on another schema. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseViews } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { createView, loadBaseStructure, updateViewConfig } from "@/server/platform/schema";
import * as FT from "@/server/platform/form-templates";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let other: Ctx; let reader: Ctx;
const spec = (name: string, extra: { name: string; type: "singleLineText" }[] = []) => ({ name, tables: [
  { name: "Requests", fields: [{ name: "Name", type: "singleLineText" as const }, { name: "Email", type: "email" as const }, { name: "Priority", type: "singleSelect" as const, choices: ["Low", "High"] }, { name: "Reason", type: "longText" as const }, { name: "Lines", type: "link" as const, linkTo: "Items" }, ...extra] },
  { name: "Items", fields: [{ name: "Item", type: "singleLineText" as const }, { name: "Qty", type: "number" as const }] },
] });
async function ids(ctx: Ctx, baseId: string) {
  const st = await loadBaseStructure(ctx, baseId);
  const T = (n: string) => st.tables.find((t) => t.name === n)!.id;
  const F = (t: string, n: string) => st.fields.find((f) => f.tableId === T(t) && f.name === n)!;
  return { T, F };
}
let src: Awaited<ReturnType<typeof ids>>; let srcView: string;
beforeAll(async () => {
  const org = await makeOrg("Templates");
  owner = await makeUser(org.id, "owner"); reader = await makeUser(org.id, "reader");
  other = await makeUser((await makeOrg("Other")).id, "owner");
  const b = await createBaseFromSpec(owner, spec("Source"));
  src = await ids(owner, b.baseId);
  const v = await createView(owner, src.T("Requests"), { name: "Request form", type: "form" });
  srcView = v.id;
  const high = (src.F("Requests", "Priority").options as { choices: { id: string; name: string }[] }).choices.find((c) => c.name === "High")!.id;
  await updateViewConfig(owner, v.id, { form: { title: "Raise a request", access: { mode: "password", passwordHash: "secret-hash" }, notify: [owner.userId], items: [
    { fieldId: "blk:h", block: { type: "heading", text: "Your request" } },
    { fieldId: src.F("Requests", "Name").id, required: true },
    { fieldId: src.F("Requests", "Email").id, required: true },
    { fieldId: src.F("Requests", "Priority").id },
    { fieldId: src.F("Requests", "Reason").id, when: { fieldId: src.F("Requests", "Priority").id, op: "is", value: high } },
    { fieldId: src.F("Requests", "Lines").id, link: { viewId: v.id }, lineItems: { fields: [{ fieldId: src.F("Items", "Item").id, required: true }, { fieldId: src.F("Items", "Qty").id }] } },
  ] } } as never);
});
afterAll(async () => { await closeDb(); });

describe("form template gallery", () => {
  it("saves a portable template with no ids, secrets, recipients or published views", async () => {
    await expect(FT.saveFormTemplate(reader, srcView, { name: "Request" })).rejects.toThrow();
    const saved = await FT.saveFormTemplate(owner, srcView, { name: "Request", description: "Requests with line items" });
    const { template } = await FT.buildFormTemplate(owner, srcView);
    const json = JSON.stringify(template);
    expect(json).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // no ids of any kind
    expect(json).not.toContain("secret-hash");
    expect(json).not.toContain("notify");
    expect((template.config.access as { mode: string }).mode).toBe("organisation"); // password forms install as organisation-only
    const list = await FT.listFormTemplates(owner);
    expect(list.find((t) => t.id === saved.id)?.preview.questions.map((q) => q.field)).toEqual(["Name", "Email", "Priority", "Reason", "Lines"]);
    expect(list.filter((t) => t.builtin).length).toBeGreaterThanOrEqual(3);
    // Saving again makes a new version, still one gallery entry.
    await FT.saveFormTemplate(owner, srcView, { name: "Request" });
    expect((await FT.listFormTemplates(owner)).filter((t) => t.name === "Request")).toHaveLength(1);
    // Other organisations can't see or install it; the app-template gallery doesn't list it.
    expect((await FT.listFormTemplates(other)).some((t) => t.id === saved.id)).toBe(false);
    const ob = await createBaseFromSpec(other, spec("Theirs"));
    const oid = await ids(other, ob.baseId);
    await expect(FT.previewFormTemplate(other, saved.id, oid.T("Requests"))).rejects.toThrow(/not found/i);
    await expect(FT.installFormTemplate(other, saved.id, src.T("Requests"))).rejects.toThrow(/not found/i);
    const { listOrgTemplates } = await import("@/server/apps/packages");
    expect((await listOrgTemplates(owner)).some((t) => t.key.startsWith("form:"))).toBe(false);
  });

  it("a form still on its default questions saves those questions", async () => {
    const v = await createView(owner, src.T("Items"), { name: "Default form", type: "form" });
    const { template } = await FT.buildFormTemplate(owner, v.id);
    expect((template.config.items as { fieldId: string }[]).map((i) => template.fields[i.fieldId]?.name)).toEqual(["Item", "Qty"]);
  });

  it("installs on a compatible table in another base, remapping fields, choices and line items", async () => {
    const saved = (await FT.listFormTemplates(owner)).find((t) => t.name === "Request")!;
    const b = await createBaseFromSpec(owner, spec("Target"));
    const tgt = await ids(owner, b.baseId);
    const pv = await FT.previewFormTemplate(owner, saved.id, tgt.T("Requests"));
    expect(pv).toMatchObject({ compatible: true, installable: 5, total: 5, missing: [] });
    const r = await FT.installFormTemplate(owner, saved.id, tgt.T("Requests"), "Requests intake");
    const [v] = await db.select().from(baseViews).where(eq(baseViews.id, r.viewId));
    const items = (v.config.form as unknown as { items: { fieldId: string; when?: { fieldId: string; value: string }; link?: { viewId?: string }; lineItems?: { fields: { fieldId: string }[] } }[] }).items;
    expect(items.map((i) => i.fieldId)).toEqual(["blk:h", ...["Name", "Email", "Priority", "Reason", "Lines"].map((n) => tgt.F("Requests", n).id)]);
    const high = (tgt.F("Requests", "Priority").options as { choices: { id: string; name: string }[] }).choices.find((c) => c.name === "High")!.id;
    expect(items[4].when).toMatchObject({ fieldId: tgt.F("Requests", "Priority").id, value: high });
    expect(items[5].link?.viewId).toBeUndefined(); // published choices are never copied across bases
    expect(items[5].lineItems!.fields.map((f) => f.fieldId)).toEqual([tgt.F("Items", "Item").id, tgt.F("Items", "Qty").id]);
  });

  it("installs partially when fields are missing, and refuses a table with none of them", async () => {
    const saved = (await FT.listFormTemplates(owner)).find((t) => t.name === "Request")!;
    const b = await createBaseFromSpec(owner, { name: "Partial", tables: [{ name: "Leads", fields: [{ name: "Name", type: "singleLineText" }, { name: "Email", type: "longText" }, { name: "Priority", type: "number" }] }, { name: "Other", fields: [{ name: "Title", type: "singleLineText" }] }] });
    const p = await ids(owner, b.baseId);
    const pv = await FT.previewFormTemplate(owner, saved.id, p.T("Leads"));
    expect(pv.installable).toBe(2); // Name + Email (text-compatible); Priority is a number here
    expect(pv.missing.join(" ")).toMatch(/Priority \(singleSelect\)/);
    const r = await FT.installFormTemplate(owner, saved.id, p.T("Leads"));
    const [v] = await db.select().from(baseViews).where(eq(baseViews.id, r.viewId));
    const items = (v.config.form as unknown as { items: { fieldId: string; when?: unknown }[] }).items;
    expect(items.filter((i) => !i.fieldId.startsWith("blk:")).map((i) => i.fieldId)).toEqual([p.F("Leads", "Name").id, p.F("Leads", "Email").id]);
    await expect(FT.installFormTemplate(owner, saved.id, p.T("Other"))).rejects.toThrow(/none of the fields/);
    await expect(FT.installFormTemplate(reader, "builtin:contact", p.T("Leads"))).rejects.toThrow();
    const c = await FT.installFormTemplate(owner, "builtin:contact", p.T("Leads"));
    expect(c.installed).toBe(2);
  });
});
