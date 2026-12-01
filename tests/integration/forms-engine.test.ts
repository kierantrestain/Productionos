/**
 * Forms engine (real PostgreSQL): access modes, published linked-record choices (no enumeration, no forged ids),
 * dynamic filters, nested creation, line items in one transaction with rollback, signed pre-fill/update links,
 * duplicate prevention, idempotent re-submits, response limits, versions, upload claims and tenant isolation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseAttachments, baseRecords, formSubmissions } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { createView, loadBaseStructure, updateView, updateViewConfig } from "@/server/platform/schema";
import * as F from "@/server/platform/forms";
import { runView } from "@/server/platform/query";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let member: Ctx; let outsider: Ctx; let baseId: string; let T: Record<string, string>;
const Fid: Record<string, string> = {}; let viewId = ""; let token = ""; let supplierView = ""; let productView = "";
const recs: Record<string, string> = {};

const rowsOf = async (tableId: string) => (await runView(owner, "owner", tableId, {}, {})).rows;
async function setForm(form: Record<string, unknown>, publish = true) {
  await updateViewConfig(owner, viewId, { form } as never);
  if (publish) await F.publishForm(owner, viewId);
  return F.formByToken(token);
}
const pub = { session: null };

beforeAll(async () => {
  const org = await makeOrg("Forms A");
  owner = await makeUser(org.id, "owner"); member = await makeUser(org.id, "editor");
  outsider = await makeUser((await makeOrg("Forms B")).id, "owner");
  const r = await createBaseFromSpec(owner, { name: "Purchasing", tables: [
    { name: "Orders", fields: [{ name: "Ref", type: "singleLineText" }, { name: "Email", type: "email" }, { name: "Supplier", type: "link", linkTo: "Suppliers", inverseName: "Orders" }, { name: "Lines", type: "link", linkTo: "Order lines", inverseName: "Order" }, { name: "Notes", type: "longText" }, { name: "Evidence", type: "attachment" }, { name: "Products", type: "link", linkTo: "Products", inverseName: "Orders" }], records: [] },
    { name: "Suppliers", fields: [{ name: "Name", type: "singleLineText" }, { name: "Active", type: "checkbox" }, { name: "Secret rating", type: "number" }], records: [{ Name: "Acme", Active: true }, { Name: "Bolt", Active: true }, { Name: "Hidden Co", Active: false }] },
    { name: "Products", fields: [{ name: "Name", type: "singleLineText" }, { name: "Supplier", type: "link", linkTo: "Suppliers", inverseName: "Products" }], records: [{ Name: "Anvil" }, { Name: "Bolt pack" }, { Name: "Crate" }] },
    { name: "Order lines", fields: [{ name: "Item", type: "singleLineText" }, { name: "Product", type: "link", linkTo: "Products", inverseName: "Lines" }, { name: "Qty", type: "number" }], records: [] },
  ] });
  baseId = r.baseId; T = r.tableIds;
  const st = await loadBaseStructure(owner, baseId);
  for (const f of st.fields) Fid[`${st.tables.find((t) => t.id === f.tableId)!.name}.${f.name}`] = f.id;
  for (const row of await rowsOf(T.Suppliers)) recs[String(row.values[Fid["Suppliers.Name"]])] = row.id;
  for (const row of await rowsOf(T.Products)) recs[String(row.values[Fid["Products.Name"]])] = row.id;
  const { updateRecord } = await import("@/server/platform/records");
  await updateRecord(owner, recs.Anvil, { [Fid["Products.Supplier"]]: [recs.Acme] });
  await updateRecord(owner, recs["Bolt pack"], { [Fid["Products.Supplier"]]: [recs.Bolt] });
  await updateRecord(owner, recs.Crate, { [Fid["Products.Supplier"]]: [recs.Acme] });
  // Published choices: active suppliers only; all products.
  supplierView = (await createView(owner, T.Suppliers, { name: "Active suppliers", type: "grid" })).id;
  await updateViewConfig(owner, supplierView, { filters: { conjunction: "and", conditions: [{ fieldId: Fid["Suppliers.Active"], op: "isChecked" }] } } as never);
  productView = (await createView(owner, T.Products, { name: "Catalogue", type: "grid" })).id;
  viewId = (await createView(owner, T.Orders, { name: "Order form", type: "form" })).id;
  token = (await updateView(owner, viewId, { share: true })).shareToken!;
});
afterAll(async () => { await closeDb(); });

const baseForm = () => ({
  title: "Order request",
  items: [
    { fieldId: "blk:intro", block: { type: "heading", text: "Your order" } },
    { fieldId: Fid["Orders.Ref"], required: true },
    { fieldId: Fid["Orders.Email"], required: true, validate: { pattern: ".+@.+\\..+" } },
    { fieldId: Fid["Orders.Supplier"], required: true, link: { viewId: supplierView, allowCreate: true, createFields: [Fid["Suppliers.Name"]] } },
    { fieldId: Fid["Orders.Lines"], lineItems: { min: 1, max: 5, fields: [{ fieldId: Fid["Order lines.Item"], required: true }, { fieldId: Fid["Order lines.Qty"] }, { fieldId: Fid["Order lines.Product"], viewId: productView }] } },
    { fieldId: "blk:extra", block: { type: "section", text: "Extra" }, when: { conjunction: "or", conditions: [{ fieldId: Fid["Orders.Ref"], op: "contains", value: "urgent" }, { fieldId: Fid["Orders.Email"], op: "contains", value: "@vip" }] } },
    { fieldId: Fid["Orders.Notes"], required: true },
    { fieldId: Fid["Orders.Evidence"] },
  ],
});

describe("published linked-record choices", () => {
  it("offer only the published view, never other fields or hidden records; refs can't be forged", async () => {
    const def = await setForm(baseForm());
    const c = await F.formChoices(def, pub, { questionId: Fid["Orders.Supplier"] });
    expect(c.choices.map((x) => x.label).sort()).toEqual(["Acme", "Bolt"]); // inactive supplier excluded
    expect(JSON.stringify(c)).not.toContain("Secret rating");
    expect(JSON.stringify(c)).not.toContain(recs["Hidden Co"]);
    // A raw id, a ref for another question, or a ref to a hidden record are all refused.
    const attempt = (supplier: unknown) => F.submitForm(def, pub, { answers: { [Fid["Orders.Ref"]]: "R1", [Fid["Orders.Email"]]: "a@b.co", [Fid["Orders.Supplier"]]: [supplier], [Fid["Orders.Lines"]]: [{ [Fid["Order lines.Item"]]: "x" }], [Fid["Orders.Notes"]]: "n" } });
    await expect(attempt(recs.Acme)).rejects.toThrow(/isn't valid/);
    await expect(attempt(`${recs["Hidden Co"]}.AAAAAAAAAAAAAAAAAAAAAA`)).rejects.toThrow(/isn't valid/);
    const wrongQ = (await F.formChoices(def, pub, { questionId: Fid["Orders.Lines"], lineFieldId: Fid["Order lines.Product"] })).choices[0].ref;
    await expect(attempt(wrongQ)).rejects.toThrow(/isn't valid/);
  });

  it("filter choices dynamically by an earlier answer", async () => {
    const def2 = await setForm({ title: "x", items: [{ fieldId: Fid["Orders.Supplier"], link: { viewId: supplierView } }, { fieldId: Fid["Orders.Products"], link: { viewId: productView, multiple: true, filter: { fieldId: Fid["Products.Supplier"], answerOf: Fid["Orders.Supplier"] } } }] });
    const sups = (await F.formChoices(def2, pub, { questionId: Fid["Orders.Supplier"] })).choices;
    const acme = sups.find((x) => x.label === "Acme")!.ref, bolt = sups.find((x) => x.label === "Bolt")!.ref;
    const prods = await F.formChoices(def2, pub, { questionId: Fid["Orders.Products"], answers: { [Fid["Orders.Supplier"]]: [acme] } });
    expect(prods.choices.map((x) => x.label).sort()).toEqual(["Anvil", "Crate"]);
    expect((await F.formChoices(def2, pub, { questionId: Fid["Orders.Products"], answers: {} })).choices).toEqual([]);
    // A valid ref for another supplier's product is refused once the supplier answer doesn't match.
    const boltPack = (await F.formChoices(def2, pub, { questionId: Fid["Orders.Products"], answers: { [Fid["Orders.Supplier"]]: [bolt] } })).choices[0].ref;
    await expect(F.submitForm(def2, pub, { answers: { [Fid["Orders.Supplier"]]: [acme], [Fid["Orders.Products"]]: [boltPack] } })).rejects.toThrow(/no longer available/);
    const ok = await F.submitForm(def2, pub, { answers: { [Fid["Orders.Supplier"]]: [bolt], [Fid["Orders.Products"]]: [boltPack] } });
    expect(ok.id).toBeTruthy();
  });
});

describe("relational submissions", () => {
  it("create the response, its line items and a new related record in one transaction", async () => {
    const def = await setForm(baseForm());
    const product = (await F.formChoices(def, pub, { questionId: Fid["Orders.Lines"], lineFieldId: Fid["Order lines.Product"] })).choices.find((x) => x.label === "Anvil")!.ref;
    const r = await F.submitForm(def, pub, { submissionKey: "key-one-abcdef", answers: {
      [Fid["Orders.Ref"]]: "PO-1", [Fid["Orders.Email"]]: "buyer@example.test",
      [Fid["Orders.Supplier"]]: [{ create: { [Fid["Suppliers.Name"]]: "NewCo (demo)", [Fid["Suppliers.Secret rating"]]: 99 } }],
      [Fid["Orders.Lines"]]: [{ [Fid["Order lines.Item"]]: "Anvils", [Fid["Order lines.Qty"]]: 2, [Fid["Order lines.Product"]]: [product] }, { [Fid["Order lines.Item"]]: "Crates", [Fid["Order lines.Qty"]]: 1 }],
      [Fid["Orders.Notes"]]: "Please hurry" } });
    const [order] = await db.select().from(baseRecords).where(eq(baseRecords.id, r.id));
    expect((order.data[Fid["Orders.Lines"]] as string[]).length).toBe(2);
    const sup = (await rowsOf(T.Suppliers)).find((x) => x.values[Fid["Suppliers.Name"]] === "NewCo (demo)")!;
    expect(sup.values[Fid["Suppliers.Secret rating"]] ?? null).toBeNull(); // unpublished field ignored
    // Reciprocal links exist on the children.
    const lines = await rowsOf(T["Order lines"]);
    expect(lines.filter((l) => (l.values[Fid["Order lines.Order"]] as { id: string }[] | undefined)?.some((x) => x.id === r.id)).length).toBe(2);
    // Re-submitting with the same key doesn't duplicate.
    const again = await F.submitForm(def, pub, { submissionKey: "key-one-abcdef", answers: {} });
    expect(again).toEqual({ id: r.id, duplicate: true });
  });

  it("roll everything back when any part fails", async () => {
    const def = await setForm(baseForm());
    const before = { orders: (await rowsOf(T.Orders)).length, lines: (await rowsOf(T["Order lines"])).length, sups: (await rowsOf(T.Suppliers)).length };
    await expect(F.submitForm(def, pub, { answers: {
      [Fid["Orders.Ref"]]: "PO-bad", [Fid["Orders.Email"]]: "x@y.co", [Fid["Orders.Supplier"]]: [{ create: { [Fid["Suppliers.Name"]]: "Ghost (demo)" } }],
      [Fid["Orders.Lines"]]: [{ [Fid["Order lines.Item"]]: "ok" }, { [Fid["Order lines.Qty"]]: 3 }], [Fid["Orders.Notes"]]: "n" } })).rejects.toThrow(/row 2/);
    expect((await rowsOf(T.Orders)).length).toBe(before.orders);
    expect((await rowsOf(T["Order lines"])).length).toBe(before.lines);
    expect((await rowsOf(T.Suppliers)).length).toBe(before.sups);
    const [fail] = await db.select().from(formSubmissions).where(and(eq(formSubmissions.viewId, viewId), eq(formSubmissions.status, "rejected")));
    expect(fail.error).toMatch(/row 2/);
  });

  it("apply nested AND/OR logic, conditional sections and validation on the server", async () => {
    const def = await setForm(baseForm());
    const acme = (await F.formChoices(def, pub, { questionId: Fid["Orders.Supplier"] })).choices.find((x) => x.label === "Acme")!.ref;
    const base = { [Fid["Orders.Supplier"]]: [acme], [Fid["Orders.Lines"]]: [{ [Fid["Order lines.Item"]]: "a" }] };
    await expect(F.submitForm(def, pub, { answers: { ...base, [Fid["Orders.Ref"]]: "R", [Fid["Orders.Email"]]: "not-an-email" } })).rejects.toThrow(/expected format/);
    // Section hidden → its required question isn't required and its answer is discarded.
    const r = await F.submitForm(def, pub, { answers: { ...base, [Fid["Orders.Ref"]]: "routine", [Fid["Orders.Email"]]: "a@b.co", [Fid["Orders.Notes"]]: "dropped" } });
    const [rec] = await db.select().from(baseRecords).where(eq(baseRecords.id, r.id));
    expect(rec.data[Fid["Orders.Notes"]]).toBeUndefined();
    // Section shown (OR condition) → required.
    await expect(F.submitForm(def, pub, { answers: { ...base, [Fid["Orders.Ref"]]: "routine", [Fid["Orders.Email"]]: "boss@vip.co" } })).rejects.toThrow(/required/);
  });
});

describe("access, links and limits", () => {
  it("enforce organisation, authenticated, invitation and password modes", async () => {
    let def = await setForm({ ...baseForm(), access: { mode: "organisation" } });
    await expect(F.formPayload(def, pub)).rejects.toThrow(/Sign in/);
    await expect(F.formPayload(def, { session: outsider })).rejects.toThrow(/only for members/);
    expect((await F.formPayload(def, { session: member })).respondent?.name).toBe(member.name);
    def = await setForm({ ...baseForm(), access: { mode: "invite" } });
    await expect(F.formPayload(def, pub)).rejects.toThrow(/invitation/);
    const inv = await F.createFormLink(owner, viewId, { invite: { email: "guest@example.test" } });
    const l = new URL(`http://x${inv.url}`).searchParams.get("l");
    expect((await F.formPayload(def, { link: l })).title).toBe("Order request");
    await expect(F.formPayload(def, { link: `${l}x` })).rejects.toThrow(/invalid/);
    await F.setFormPassword(owner, viewId, "correct horse battery");
    await F.publishForm(owner, viewId);
    def = await F.formByToken(token);
    await expect(F.formPayload(def, pub)).rejects.toThrow(/password/);
    await expect(F.unlockForm(token, "wrong password!")).rejects.toThrow(/isn't right/);
    const { proof } = await F.unlockForm(token, "correct horse battery");
    expect((await F.formPayload(def, { passwordProof: proof })).title).toBe("Order request");
  });

  it("signed links pre-fill locked values and update one record once; URL prefill can't set links", async () => {
    const def = await setForm({ ...baseForm(), items: [{ fieldId: Fid["Orders.Ref"] }, { fieldId: Fid["Orders.Supplier"], link: { viewId: supplierView } }, { fieldId: Fid["Orders.Notes"] }] });
    const { prefillFrom } = await import("@/lib/platform/form-logic");
    expect(prefillFrom({ [`prefill_${Fid["Orders.Supplier"]}`]: recs.Acme }, [{ fieldId: Fid["Orders.Supplier"], name: "Supplier", type: "link" }])).toEqual({});
    // Pre-fill link: supplier locked to Bolt.
    const pre = await F.createFormLink(owner, viewId, { prefill: { [Fid["Orders.Supplier"]]: [recs.Bolt] } });
    const l = new URL(`http://x${pre.url}`).searchParams.get("l");
    const p = await F.formPayload(def, { link: l });
    expect(p.locked).toContain(Fid["Orders.Supplier"]);
    const r = await F.submitForm(def, { link: l }, { answers: { [Fid["Orders.Ref"]]: "PRE-1", [Fid["Orders.Supplier"]]: [{ signed: recs.Bolt }] } });
    const [rec] = await db.select().from(baseRecords).where(eq(baseRecords.id, r.id));
    expect(rec.data[Fid["Orders.Supplier"]]).toEqual([recs.Bolt]);
    // Update link: changes only form fields of that record, once.
    const up = await F.createFormLink(owner, viewId, { recordId: r.id });
    const ul = new URL(`http://x${up.url}`).searchParams.get("l");
    expect((await F.formPayload(def, { link: ul })).initial[Fid["Orders.Ref"]]).toBe("PRE-1");
    const u = await F.submitForm(def, { link: ul }, { answers: { [Fid["Orders.Ref"]]: "PRE-1 (updated)", [Fid["Orders.Notes"]]: "changed" } });
    expect(u.id).toBe(r.id);
    await expect(F.submitForm(def, { link: ul }, { answers: { [Fid["Orders.Ref"]]: "again" } })).rejects.toThrow(/already been used/);
    // Only editors can create links; outsiders can't reach the form at all.
    const reader = await makeUser(owner.orgId, "reader");
    await expect(F.createFormLink(reader, viewId, {})).rejects.toThrow();
    await expect(F.createFormLink(outsider, viewId, {})).rejects.toThrow();
  });

  it("prevent duplicates, enforce response limits and one response per member", async () => {
    const def = await setForm({ title: "Signup", items: [{ fieldId: Fid["Orders.Email"], required: true }], dedupe: { fieldIds: [Fid["Orders.Email"]], message: "You've already signed up." }, onePerRespondent: true });
    await F.submitForm(def, pub, { answers: { [Fid["Orders.Email"]]: "unique@example.test" } });
    await expect(F.submitForm(def, pub, { answers: { [Fid["Orders.Email"]]: "UNIQUE@example.test" } })).rejects.toThrow(/already signed up/);
    await F.submitForm(def, { session: member }, { answers: { [Fid["Orders.Email"]]: "m1@example.test" } });
    await expect(F.submitForm(def, { session: member }, { answers: { [Fid["Orders.Email"]]: "m2@example.test" } })).rejects.toThrow(/already responded/);
    const accepted = (await F.listSubmissions(owner, viewId)).accepted;
    const def2 = await setForm({ title: "Limited", items: [{ fieldId: Fid["Orders.Ref"] }], maxResponses: accepted });
    expect((await F.formPayload(def2, pub)).closed).toBe(true);
    await expect(F.submitForm(def2, pub, { answers: { [Fid["Orders.Ref"]]: "late" } })).rejects.toThrow(/limit/);
  });

  it("serve the published version until a new one is published", async () => {
    await setForm({ title: "Published title", items: [{ fieldId: Fid["Orders.Ref"] }] });
    await updateViewConfig(owner, viewId, { form: { title: "Draft title", items: [{ fieldId: Fid["Orders.Ref"] }] } } as never);
    expect((await F.formPayload(await F.formByToken(token), pub)).title).toBe("Published title");
    const { version } = await F.publishForm(owner, viewId);
    expect((await F.formPayload(await F.formByToken(token), pub)).title).toBe("Draft title");
    expect((await F.listFormVersions(owner, viewId))[0].version).toBe(version);
  });

  it("bind uploads to the form session that made them", async () => {
    const def = await setForm({ title: "Files", items: [{ fieldId: Fid["Orders.Ref"] }, { fieldId: Fid["Orders.Evidence"] }] });
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    await expect(F.uploadFormFile(def, pub, { fieldId: Fid["Orders.Evidence"], session: "session-aaaaaaaaaaaa", name: "x.png", type: "image/png", bytes: Buffer.from("not a png") })).rejects.toThrow(/valid PNG/);
    const up = await F.uploadFormFile(def, pub, { fieldId: Fid["Orders.Evidence"], session: "session-aaaaaaaaaaaa", name: "photo.png", type: "image/png", bytes: png });
    // Another session can't claim it.
    await expect(F.submitForm(def, pub, { session: "session-bbbbbbbbbbbb", answers: { [Fid["Orders.Ref"]]: "steal", [Fid["Orders.Evidence"]]: [{ id: up.id }] } })).rejects.toThrow(/expired or isn't part/);
    const r = await F.submitForm(def, pub, { session: "session-aaaaaaaaaaaa", answers: { [Fid["Orders.Ref"]]: "mine", [Fid["Orders.Evidence"]]: [{ id: up.id }] } });
    const [a] = await db.select().from(baseAttachments).where(and(eq(baseAttachments.id, up.id), isNull(baseAttachments.deletedAt)));
    expect(a.recordId).toBe(r.id);
    expect(a.claimHash).toBeNull();
  });
});
