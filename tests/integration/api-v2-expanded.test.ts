/**
 * REST API v2 — expanded endpoints, exercised through the real route handlers with real tokens:
 * apps, schema changes, approvals, agent tasks. Scope and role-ceiling enforcement on each.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { createBaseFromSpec } from "@/server/platform/spec";
import { saveAgent } from "@/server/platform/agents";
import { createToken } from "@/server/auth/tokens";
import { openApiDocument } from "@/server/platform/api-v2";
import { GET as appsGET } from "@/app/api/v2/apps/route";
import { POST as fieldsPOST } from "@/app/api/v2/tables/[tableId]/fields/route";
import { GET as approvalsGET } from "@/app/api/v2/bases/[baseId]/approvals/route";
import { GET as tasksGET, POST as tasksPOST } from "@/app/api/v2/agent-tasks/route";
import { POST as runPOST } from "@/app/api/v2/automations/[automationId]/run/route";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let baseId: string; let tableId: string; let agentId: string;
const req = (token: string, body?: unknown, url = "http://localhost/api/v2/x") => new Request(url, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

beforeAll(async () => {
  const org = await makeOrg("API v2");
  owner = await makeUser(org.id, "owner");
  const r = await createBaseFromSpec(owner, { name: "Ops", tables: [{ name: "Leads", fields: [{ name: "Lead", type: "singleLineText" }], records: [{ Lead: "Acme" }] }] });
  baseId = r.baseId; tableId = r.tableIds.Leads;
  agentId = (await saveAgent(owner, baseId, { name: "Analyst", instructions: "Review leads.", tableIds: [], canPropose: false })).id;
});
afterAll(async () => { await closeDb(); });

describe("REST API v2 expanded endpoints", () => {
  it("enforce scopes and the token's role ceiling", async () => {
    const reader = (await createToken(owner, { kind: "api", name: "read", scopes: ["apps:read", "schema:write", "tasks:read"], maxRole: "reader" })).token;
    const apps = await appsGET(req(reader));
    expect(apps.status).toBe(200);
    expect(Array.isArray((await apps.json()).apps)).toBe(true);
    // Has the scope but the role ceiling is reader → schema changes refused.
    const f = await fieldsPOST(req(reader, { name: "Region", type: "singleLineText" }), { params: Promise.resolve({ tableId }) });
    expect(f.status).toBe(403);
    // Missing scope → 403 INSUFFICIENT_SCOPE.
    const t = await tasksPOST(req(reader, { agentId, title: "x" }));
    expect(t.status).toBe(403);
    expect((await t.json()).error.type ?? "").toMatch(/SCOPE|FORBIDDEN/);
  });

  it("creator-capped tokens add fields; tasks and approvals round-trip", async () => {
    const tok = (await createToken(owner, { kind: "api", name: "build", scopes: ["schema:write", "tasks:read", "tasks:write", "approvals:read", "automations:run"], maxRole: "creator" })).token;
    const f = await fieldsPOST(req(tok, { name: "Region", type: "singleLineText" }), { params: Promise.resolve({ tableId }) });
    expect(f.status).toBe(201);
    expect((await f.json()).name).toBe("Region");
    const bad = await fieldsPOST(req(tok, { name: "" }), { params: Promise.resolve({ tableId }) });
    expect(bad.status).toBe(422);

    const c = await tasksPOST(req(tok, { agentId, title: "Review Acme" }));
    expect(c.status).toBe(201);
    const list = await (await tasksGET(req(tok, undefined, "http://localhost/api/v2/agent-tasks?status=queued"))).json();
    expect(list.tasks.map((x: { title: string }) => x.title)).toContain("Review Acme");

    const ap = await approvalsGET(req(tok), { params: Promise.resolve({ baseId }) });
    expect(ap.status).toBe(200);
    const run = await runPOST(req(tok, { recordId: "nope" }), { params: Promise.resolve({ automationId: "00000000-0000-0000-0000-000000000000" }) });
    expect(run.status).toBe(422);
  });

  it("the OpenAPI document lists every endpoint", () => {
    const doc = openApiDocument("http://localhost") as { paths: Record<string, unknown> };
    for (const p of ["/apps", "/tables/{tableId}/fields", "/automations/{automationId}/run", "/bases/{baseId}/approvals", "/agent-tasks"]) expect(doc.paths).toHaveProperty(p);
  });
});
