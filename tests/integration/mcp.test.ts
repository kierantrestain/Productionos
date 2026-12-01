/**
 * MCP server and OAuth for external AI clients, exercised through the real route handlers
 * (no external AI client is involved: requests are constructed in-process — MOCK-ONLY client side).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { closeDb } from "@/db";
import { createBaseFromSpec } from "@/server/platform/spec";
import { createToken } from "@/server/auth/tokens";
import { issueCode } from "@/server/mcp/oauth";
import { listApprovals } from "@/server/platform/approvals";
import { runView } from "@/server/platform/query";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { POST as registerPost } from "@/app/api/oauth/register/route";
import { POST as tokenPost } from "@/app/api/oauth/token/route";
import { POST as revokePost } from "@/app/api/oauth/revoke/route";
import { GET as asMeta } from "@/app/.well-known/oauth-authorization-server/route";
import { removeMember } from "@/server/auth/account";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let editor: Ctx; let baseId: string; let tableId: string; let recordId: string; let otherOrgBase: string;
const rpc = async (token: string, method: string, params: Record<string, unknown> = {}, id = 1) => {
  const res = await mcpPost(new Request("http://x/api/mcp", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) }));
  return { status: res.status, body: res.status === 202 ? null : await res.json() };
};
const call = async (token: string, name: string, args: Record<string, unknown>) => (await rpc(token, "tools/call", { name, arguments: args })).body.result as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };

beforeAll(async () => {
  const org = await makeOrg("MCP");
  owner = await makeUser(org.id, "owner"); editor = await makeUser(org.id, "editor");
  const r = await createBaseFromSpec(owner, { name: "CRM", tables: [{ name: "Leads", fields: [{ name: "Lead", type: "singleLineText" }, { name: "Value", type: "number" }], records: [{ Lead: "Acme", Value: 10 }, { Lead: "Globex", Value: 20 }] }] });
  baseId = r.baseId; tableId = r.tableIds.Leads;
  recordId = (await runView(owner, "owner", tableId, {})).rows[0].id;
  const other = await makeOrg("Other"); const o2 = await makeUser(other.id, "owner");
  otherOrgBase = (await createBaseFromSpec(o2, { name: "Secret", tables: [{ name: "S", fields: [{ name: "N", type: "singleLineText" }] }] })).baseId;
});
afterAll(async () => { await closeDb(); });

describe("MCP protocol", () => {
  it("initialises, lists only the tools its scopes allow, and rejects missing or wrong tokens", async () => {
    const t = await createToken(editor, { kind: "mcp", name: "Claude", scopes: ["workspace:read", "records:read"] });
    const init = await rpc(t.token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.body.result.protocolVersion).toBe("2025-06-18");
    expect(init.body.result.serverInfo.name).toBe("bang-on-os");
    const note = await mcpPost(new Request("http://x/api/mcp", { method: "POST", headers: { Authorization: `Bearer ${t.token}` }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }));
    expect(note.status).toBe(202);
    const tools = (await rpc(t.token, "tools/list")).body.result.tools.map((x: { name: string }) => x.name);
    expect(tools).toContain("query_records");
    expect(tools).not.toContain("create_records");
    expect((await rpc("mcp_not-a-real-token", "tools/list")).status).toBe(401);
    const api = await createToken(owner, { kind: "api", name: "rest", scopes: ["records:read"] });
    expect((await rpc(api.token, "tools/list")).status).toBe(401); // REST tokens can't be used for MCP
  });

  it("reads through the permission-checked service layer and can't reach other organisations", async () => {
    const t = await createToken(editor, { kind: "mcp", name: "Reader", scopes: ["workspace:read", "records:read"] });
    const bases = await call(t.token, "list_bases", {});
    expect(JSON.stringify(bases.structuredContent)).toContain("CRM");
    const q = await call(t.token, "query_records", { tableId, search: "Glob" });
    expect(q.structuredContent!.records as unknown[]).toHaveLength(1);
    const denied = await call(t.token, "get_base_schema", { baseId: otherOrgBase });
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toMatch(/not found/i);
    const noScope = await call(t.token, "create_records", { tableId, records: [{ fields: { Lead: "x" } }] });
    expect(noScope.isError).toBe(true); expect(noScope.content[0].text).toMatch(/scope/);
    const bad = await call(t.token, "get_record", { tableId: "nope", recordId });
    expect(bad.isError).toBe(true); expect(bad.content[0].text).toMatch(/Invalid arguments/);
  });

  it("writes within the role ceiling; deletions and schema changes become approvals tokens can't decide", async () => {
    const w = await createToken(editor, { kind: "mcp", name: "Writer", scopes: ["records:read", "records:write", "schema:propose", "tasks:read"], maxRole: "editor" });
    const created = await call(w.token, "create_records", { tableId, records: [{ fields: { Lead: "Initech", Value: 5 } }] });
    expect(created.isError).toBeFalsy();
    const del = await call(w.token, "request_record_deletion", { baseId, tableId, recordIds: [recordId], reason: "duplicate" });
    expect(del.structuredContent).toMatchObject({ status: "pending_approval" });
    expect((await runView(owner, "owner", tableId, {}, { recordIds: [recordId] })).rows).toHaveLength(1); // not deleted
    await call(w.token, "propose_field", { baseId, tableId, name: "Stage", type: "singleSelect", choices: ["New", "Won"], reason: "track stages" });
    const pending = await listApprovals(owner, baseId);
    expect(pending.map((p) => p.kind)).toEqual(expect.arrayContaining(["delete_records", "create_field"]));
    expect(pending.every((p) => p.source === "mcp")).toBe(true);
    const ro = await createToken(owner, { kind: "mcp", name: "RO owner token", scopes: ["records:read", "records:write"], maxRole: "reader" });
    const refused = await call(ro.token, "create_records", { tableId, records: [{ fields: { Lead: "nope" } }] });
    expect(refused.isError).toBe(true); // owner's token capped at reader
  });
});

describe("OAuth for MCP clients", () => {
  it("dynamic registration → consent → PKCE code exchange → access → rotating refresh → reuse detection → revoke", async () => {
    const meta = await (await asMeta()).json();
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    const reg = await (await registerPost(new Request("http://x/api/oauth/register", { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }) }))).json();
    expect(reg.client_id).toMatch(/^bo_/);
    const badReg = await registerPost(new Request("http://x/api/oauth/register", { method: "POST", body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }) }));
    expect(badReg.status).toBe(400);
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redirect = "https://claude.ai/api/mcp/auth_callback";
    await expect(issueCode(editor, { clientId: reg.client_id, redirectUri: redirect, codeChallenge: challenge, scopes: ["records:read"], maxRole: "owner" })).rejects.toThrow(/more access/);
    const code = await issueCode(editor, { clientId: reg.client_id, redirectUri: redirect, codeChallenge: challenge, scopes: ["workspace:read", "records:read"], maxRole: "reader" });
    const tok = (form: Record<string, string>) => tokenPost(new Request("http://x/api/oauth/token", { method: "POST", body: new URLSearchParams(form).toString() }));
    expect((await tok({ grant_type: "authorization_code", code, code_verifier: "wrong-verifier-wrong-verifier-wrong-verifier", redirect_uri: redirect, client_id: reg.client_id })).status).toBe(400);
    // The code was consumed by the failed attempt: codes are single-use even on failure.
    expect((await tok({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect, client_id: reg.client_id })).status).toBe(400);
    const code2 = await issueCode(editor, { clientId: reg.client_id, redirectUri: redirect, codeChallenge: challenge, scopes: ["workspace:read", "records:read"], maxRole: "reader" });
    const pair = await (await tok({ grant_type: "authorization_code", code: code2, code_verifier: verifier, redirect_uri: redirect, client_id: reg.client_id })).json();
    expect(pair.access_token).toMatch(/^mcpo_/); expect(pair.refresh_token).toMatch(/^mcpr_/);
    expect((await rpc(pair.access_token, "tools/list")).status).toBe(200);
    const rotated = await (await tok({ grant_type: "refresh_token", refresh_token: pair.refresh_token, client_id: reg.client_id })).json();
    expect(rotated.access_token).toBeTruthy();
    // Reusing the old refresh token revokes the whole family (theft signal).
    expect((await tok({ grant_type: "refresh_token", refresh_token: pair.refresh_token, client_id: reg.client_id })).status).toBe(400);
    expect((await rpc(rotated.access_token, "tools/list")).status).toBe(401);
    // Fresh grant, then revoke.
    const code3 = await issueCode(editor, { clientId: reg.client_id, redirectUri: redirect, codeChallenge: challenge, scopes: ["records:read"], maxRole: "reader" });
    const p3 = await (await tok({ grant_type: "authorization_code", code: code3, code_verifier: verifier, redirect_uri: redirect, client_id: reg.client_id })).json();
    await revokePost(new Request("http://x/api/oauth/revoke", { method: "POST", body: new URLSearchParams({ token: p3.refresh_token }).toString() }));
    expect((await rpc(p3.access_token, "tools/list")).status).toBe(401);
  });

  it("OAuth access dies with the person's membership", async () => {
    const temp = await makeUser(owner.orgId, "editor");
    const reg = await (await registerPost(new Request("http://x/api/oauth/register", { method: "POST", body: JSON.stringify({ client_name: "Cursor", redirect_uris: ["http://127.0.0.1:7777/cb"] }) }))).json();
    const verifier = randomBytes(32).toString("base64url"); const challenge = createHash("sha256").update(verifier).digest("base64url");
    const code = await issueCode(temp, { clientId: reg.client_id, redirectUri: "http://127.0.0.1:7777/cb", codeChallenge: challenge, scopes: ["records:read"], maxRole: "reader" });
    const pair = await (await tokenPost(new Request("http://x/api/oauth/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: "http://127.0.0.1:7777/cb", client_id: reg.client_id }).toString() }))).json();
    expect((await rpc(pair.access_token, "tools/list")).status).toBe(200);
    await removeMember(owner, temp.userId);
    expect((await rpc(pair.access_token, "tools/list")).status).toBe(401);
  });
});
