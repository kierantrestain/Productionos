/**
 * Integration Studio sync (MOCK-ONLY network: the source API is stubbed): authorised REST/JSON source with
 * an encrypted credential and pagination, field mapping, reconciliation report and conflict policies.
 * Sources are only ever read (GET).
 */
import { randomBytes } from "node:crypto";
process.env.SECRET_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { createBaseFromSpec } from "@/server/platform/spec";
import { __setSyncFetcher, createSync, runSync } from "@/server/platform/sync";
import { runView } from "@/server/platform/query";
import { updateRecord } from "@/server/platform/records";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let baseId: string;
let source: { id: number; name: string; plan: { tier: string }; mrr: number }[] = [];
const calls: { url: string; method: string; auth?: string }[] = [];
beforeAll(async () => {
  owner = await makeUser((await makeOrg("Sync")).id, "owner");
  baseId = (await createBaseFromSpec(owner, { name: "Billing", tables: [{ name: "Placeholder", fields: [{ name: "Name", type: "singleLineText" }] }] })).baseId;
  __setSyncFetcher(async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", auth: (init?.headers as Record<string, string>)?.["X-Api-Key"] });
    const u = new URL(url); const page = Number(u.searchParams.get("cursor") ?? "1");
    const slice = source.slice((page - 1) * 2, page * 2);
    return new Response(JSON.stringify({ data: { customers: slice }, next: page * 2 < source.length ? `/v1/customers?cursor=${page + 1}` : null }), { status: 200 });
  });
});
afterAll(async () => { __setSyncFetcher(null); await closeDb(); });

const rows = async (tableId: string) => (await runView(owner, "owner", tableId, {})).rows;

describe("REST/JSON source", () => {
  it("syncs paginated records with mapping, keeps local edits on conflict and reports reconciliation", async () => {
    source = [{ id: 1, name: "Acme", plan: { tier: "Gold" }, mrr: 100 }, { id: 2, name: "Globex", plan: { tier: "Silver" }, mrr: 50 }, { id: 3, name: "Initech", plan: { tier: "Gold" }, mrr: 75 }];
    const s = await createSync(owner, baseId, { kind: "rest_json", name: "Customers", url: "https://billing.example.test/v1/customers", token: "secret-key-123",
      rest: { recordsPath: "data.customers", keyPath: "id", nextPath: "next", authHeader: "X-Api-Key" },
      mapping: [{ source: "name", field: "Customer" }, { source: "plan.tier", field: "Tier" }, { source: "mrr", field: "MRR" }] });
    expect(JSON.stringify(s.config)).not.toContain("secret-key-123"); // credential encrypted, not in config
    const r1 = await runSync(owner, s.id);
    expect(r1.stats).toMatchObject({ fetched: 3, created: 3, conflicts: 0 });
    expect(calls.every((c) => c.method === "GET" && c.auth === "secret-key-123")).toBe(true);
    expect(calls.length).toBeGreaterThanOrEqual(2); // followed pagination
    const list = await rows(r1.tableId);
    const { loadBaseStructure } = await import("@/server/platform/schema");
    const st = await loadBaseStructure(owner, baseId);
    const F = (n: string) => st.fields.find((f) => f.tableId === r1.tableId && f.name === n)!.id;
    expect(st.fields.filter((f) => f.tableId === r1.tableId).map((f) => f.name)).toEqual(expect.arrayContaining(["Customer", "Tier", "MRR"]));
    expect(st.fields.some((f) => f.tableId === r1.tableId && f.name === "id")).toBe(false); // unmapped columns ignored
    const acme = list.find((x) => x.values[F("Customer")] === "Acme")!;
    expect(acme.values[F("Tier")]).toBe("Gold");
    // Local edit + source change on the same field = conflict; local wins by default.
    await updateRecord(owner, acme.id, { [F("Tier")]: "Platinum (negotiated)" });
    source[0] = { ...source[0], plan: { tier: "Bronze" }, mrr: 120 };
    source = source.filter((x) => x.id !== 3); // Initech disappears from the source
    const r2 = await runSync(owner, s.id);
    expect(r2.stats).toMatchObject({ conflicts: 1, missingFromSource: 1, conflictPolicy: "keep_local" });
    const after = (await rows(r1.tableId)).find((x) => x.id === acme.id)!;
    expect(after.values[F("Tier")]).toBe("Platinum (negotiated)"); // local edit kept
    expect(Number(after.values[F("MRR")])).toBe(120); // non-conflicting source change applied
    expect((await rows(r1.tableId)).some((x) => x.values[F("Customer")] === "Initech")).toBe(true); // never deleted locally
    expect((r2.stats as { conflictDetails: { field: string }[] }).conflictDetails[0].field).toBe("Tier");
  });

  it("source-wins policy overwrites and reports; invalid configurations are refused", async () => {
    source = [{ id: 9, name: "Umbrella", plan: { tier: "Gold" }, mrr: 1 }];
    const s = await createSync(owner, baseId, { kind: "rest_json", name: "Customers 2", url: "https://billing.example.test/v1/customers", rest: { recordsPath: "data.customers", keyPath: "id" }, mapping: [{ source: "plan.tier", field: "Tier" }], conflictPolicy: "source_wins" });
    const r1 = await runSync(owner, s.id);
    const { loadBaseStructure } = await import("@/server/platform/schema");
    const tier = (await loadBaseStructure(owner, baseId)).fields.find((f) => f.tableId === r1.tableId && f.name === "Tier")!.id;
    const rec = (await rows(r1.tableId))[0];
    await updateRecord(owner, rec.id, { [tier]: "Local" });
    source[0].plan.tier = "Silver";
    const r2 = await runSync(owner, s.id);
    expect(r2.stats).toMatchObject({ conflicts: 1, conflictPolicy: "source_wins" });
    expect((await rows(r1.tableId))[0].values[tier]).toBe("Silver");
    await expect(createSync(owner, baseId, { kind: "rest_json", name: "x", url: "http://insecure.example.test/x", rest: { keyPath: "id" } })).rejects.toThrow(/https/);
    await expect(createSync(owner, baseId, { kind: "rest_json", name: "x", url: "https://localhost/x", rest: { keyPath: "id" } })).rejects.toThrow(/Internal/);
    await expect(createSync(owner, baseId, { kind: "rest_json", name: "x", url: "https://ok.example.test/x", rest: { keyPath: "" } })).rejects.toThrow(/key path/);
  });
});
