/**
 * Database Studio: nested filter groups (in-memory and SQL fast path), field constraints (required,
 * unique — including under concurrency —, validation rules, defaults, safe enabling), record-level
 * access policies (own / own-or-assigned / explicit sharing) across reads, links, rollups, API,
 * comments, history and attachments, and the recycle bin.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { createBaseFromSpec } from "@/server/platform/spec";
import { runView, aggregateLarge } from "@/server/platform/query";
import { createRecords, updateRecord, deleteRecords, listDeletedRecords, shareRecord, unshareRecord, addComment, recordHistory } from "@/server/platform/records";
import { loadBaseStructure, updateField, updateTable } from "@/server/platform/schema";
import { apiGetRecord } from "@/server/platform/api-v2";
import { baseAccess } from "@/server/platform/access";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let alice: Ctx; let bob: Ctx; let baseId: string; let T: Record<string, string>;
const F: Record<string, string> = {};

beforeAll(async () => {
  const org = await makeOrg("DB Studio");
  owner = await makeUser(org.id, "owner"); alice = await makeUser(org.id, "editor"); bob = await makeUser(org.id, "editor");
  const r = await createBaseFromSpec(owner, { name: "Studio", tables: [
    { name: "Tickets", fields: [{ name: "Title", type: "singleLineText" }, { name: "Priority", type: "singleSelect", choices: ["Low", "High"] }, { name: "Points", type: "number" }, { name: "Code", type: "singleLineText" }, { name: "Assignee", type: "user" }, { name: "Customer", type: "link", linkTo: "Customers", inverseName: "Tickets" }],
      records: [{ Title: "A", Priority: "High", Points: 5, Code: "T-1" }, { Title: "B", Priority: "Low", Points: 1, Code: "T-2" }, { Title: "C", Priority: "High", Points: 1, Code: "T-3" }, { Title: "D", Priority: "Low", Points: 8, Code: "T-4" }] },
    { name: "Customers", fields: [{ name: "Name", type: "singleLineText" }, { name: "Open points", type: "rollup", via: "Tickets", target: "Points", fn: "sum" }, { name: "Ticket count", type: "count", via: "Tickets" }], records: [{ Name: "Acme" }] },
  ] });
  baseId = r.baseId; T = r.tableIds;
  const st = await loadBaseStructure(owner, baseId);
  for (const f of st.fields) F[`${st.tables.find((t) => t.id === f.tableId)!.name}.${f.name}`] = f.id;
});
afterAll(async () => { delete process.env.FAST_VIEW_MIN_ROWS; await closeDb(); });

const titles = async (ctx: Ctx, table = T.Tickets, config = {}) => (await runView(ctx, (await baseAccess(ctx, baseId)).role, table, config, { limit: 100 })).rows.map((r) => r.values[F["Tickets.Title"]]).sort();
const choice = async (name: string) => (await loadBaseStructure(owner, baseId)).fields.find((f) => f.id === F["Tickets.Priority"])!.options.choices!.find((c) => c.name === name)!.id;

describe("nested filter groups", () => {
  it("evaluate the same in memory and on the SQL fast path", async () => {
    const high = await choice("High");
    // Priority is High AND (Points > 3 OR Code is T-3)  →  A, C
    const filters = { conjunction: "and" as const, conditions: [
      { fieldId: F["Tickets.Priority"], op: "is", value: high },
      { conjunction: "or" as const, conditions: [{ fieldId: F["Tickets.Points"], op: ">", value: 3 }, { fieldId: F["Tickets.Code"], op: "is", value: "T-3" }] },
    ] };
    expect(await titles(owner, T.Tickets, { filters })).toEqual(["A", "C"]);
    process.env.FAST_VIEW_MIN_ROWS = "1";
    expect(await titles(owner, T.Tickets, { filters })).toEqual(["A", "C"]);
    const agg = await aggregateLarge(owner, "owner", T.Tickets, { filters }, { agg: "sum", fieldId: F["Tickets.Points"] });
    expect(agg).toMatchObject({ value: 6, count: 2 });
    delete process.env.FAST_VIEW_MIN_ROWS;
  });
});

describe("field constraints", () => {
  it("required, validation rules and defaults apply to every write path", async () => {
    await updateField(owner, F["Tickets.Points"], { options: { validation: { min: 0, max: 100, message: "Points must be 0–100." }, defaultValue: 3 } });
    await expect(createRecords(alice, T.Tickets, [{ [F["Tickets.Title"]]: "Bad", [F["Tickets.Points"]]: 500 }])).rejects.toThrow("Points must be 0–100.");
    const [id] = await createRecords(alice, T.Tickets, [{ [F["Tickets.Title"]]: "Defaulted" }]);
    expect((await runView(owner, "owner", T.Tickets, {}, { recordIds: [id] })).rows[0].values[F["Tickets.Points"]]).toBe(3);
    await expect(updateField(owner, F["Tickets.Assignee"], { options: { required: true } })).rejects.toThrow(/required: \d+ records are empty/);
    await updateField(owner, F["Tickets.Code"], { options: { validation: { pattern: "^T-\\d+$" } } });
    await expect(updateRecord(alice, id, { [F["Tickets.Code"]]: "nope" })).rejects.toThrow(/expected format/);
    await updateRecord(alice, id, { [F["Tickets.Code"]]: "T-99" });
    await expect(updateField(owner, F["Tickets.Code"], { options: { validation: { pattern: "([" } } })).rejects.toThrow(/regular expression/);
  });

  it("uniqueness holds under concurrent inserts and can't be enabled over duplicates", async () => {
    await updateField(owner, F["Tickets.Code"], { options: { unique: true } });
    await expect(createRecords(alice, T.Tickets, [{ [F["Tickets.Title"]]: "Dup", [F["Tickets.Code"]]: "T-1" }])).rejects.toThrow(/must be unique/);
    const attempts = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => createRecords(i % 2 ? alice : bob, T.Tickets, [{ [F["Tickets.Title"]]: `Race ${i}`, [F["Tickets.Code"]]: "T-777" }])));
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    await expect(updateField(owner, F["Tickets.Priority"], { options: { unique: true, choices: (await loadBaseStructure(owner, baseId)).fields.find((f) => f.id === F["Tickets.Priority"])!.options.choices } })).rejects.toThrow(/Fix the duplicates first/);
  });
});

describe("record-level access policies", () => {
  let aliceOwn: string; let bobOwn: string; let assignedToBob: string;
  beforeAll(async () => {
    [aliceOwn] = await createRecords(alice, T.Tickets, [{ [F["Tickets.Title"]]: "Alice private", [F["Tickets.Points"]]: 40, [F["Tickets.Code"]]: "T-901" }]);
    [bobOwn] = await createRecords(bob, T.Tickets, [{ [F["Tickets.Title"]]: "Bob private", [F["Tickets.Points"]]: 50, [F["Tickets.Code"]]: "T-902" }]);
    [assignedToBob] = await createRecords(owner, T.Tickets, [{ [F["Tickets.Title"]]: "For Bob", [F["Tickets.Assignee"]]: [bob.userId], [F["Tickets.Points"]]: 7, [F["Tickets.Code"]]: "T-903" }]);
    const acme = (await runView(owner, "owner", T.Customers, {})).rows[0].id;
    for (const id of [aliceOwn, bobOwn]) await updateRecord(owner, id, { [F["Tickets.Customer"]]: [acme] });
    await updateTable(owner, T.Tickets, { permissions: { records: { mode: "own_or_assigned", assigneeFieldId: F["Tickets.Assignee"] } } });
  });

  it("people below creator only see their own or assigned records; creators and owners see all", async () => {
    const forBob = await titles(bob);
    expect(forBob).toEqual(expect.arrayContaining(["Bob private", "For Bob"]));
    expect(forBob).not.toContain("Alice private");
    expect(forBob).not.toContain("A"); // seeded by the owner, not assigned
    expect(await titles(owner)).toContain("Alice private");
    process.env.FAST_VIEW_MIN_ROWS = "1";
    expect(await titles(bob)).not.toContain("Alice private"); // SQL fast path applies the same policy
    delete process.env.FAST_VIEW_MIN_ROWS;
  });

  it("hidden records can't be read, edited, deleted, commented on or seen through rollups", async () => {
    await expect(updateRecord(bob, aliceOwn, { [F["Tickets.Title"]]: "pwned" })).rejects.toThrow(/not found/i);
    await expect(deleteRecords(bob, [aliceOwn])).rejects.toThrow(/not found/i);
    await expect(addComment(bob, aliceOwn, "hi")).rejects.toThrow(/not found/i);
    await expect(recordHistory(bob, aliceOwn)).rejects.toThrow(/not found/i);
    await expect(apiGetRecord(bob, T.Tickets, aliceOwn)).rejects.toThrow(/not found/i);
    const cust = (await runView(bob, "editor", T.Customers, {})).rows[0].values;
    expect(cust[F["Customers.Open points"]]).toBe(50); // only Bob's own linked ticket counts
    expect(cust[F["Customers.Ticket count"]]).toBe(1);
    const ownerView = (await runView(owner, "owner", T.Customers, {})).rows[0].values;
    expect(ownerView[F["Customers.Open points"]]).toBe(90);
  });

  it("explicit sharing grants read or edit access, and can be revoked", async () => {
    await shareRecord(alice, aliceOwn, bob.userId, "reader");
    expect(await titles(bob)).toContain("Alice private");
    await expect(updateRecord(bob, aliceOwn, { [F["Tickets.Title"]]: "edit" })).rejects.toThrow(/read-only/);
    await shareRecord(alice, aliceOwn, bob.userId, "editor");
    await updateRecord(bob, aliceOwn, { [F["Tickets.Points"]]: 41 });
    await unshareRecord(alice, aliceOwn, bob.userId);
    expect(await titles(bob)).not.toContain("Alice private");
    await expect(shareRecord(bob, aliceOwn, bob.userId, "editor")).rejects.toThrow(/not found/i); // can't share what you can't see
  });

  it("the recycle bin lists and restores only what the person may manage", async () => {
    await deleteRecords(bob, [bobOwn]);
    const bin = await listDeletedRecords(bob, T.Tickets);
    expect(bin.map((r) => r.title)).toContain("Bob private");
    await deleteRecords(alice, [aliceOwn]);
    expect((await listDeletedRecords(bob, T.Tickets)).map((r) => r.title)).not.toContain("Alice private");
    await deleteRecords(bob, [bobOwn], true);
    expect(await titles(bob)).toContain("Bob private");
  });
});
