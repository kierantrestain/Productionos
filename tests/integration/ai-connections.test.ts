/**
 * AI connections: external-client task execution over MCP (claim → read → submit → human review, lease
 * expiry → resumable), organisation API keys (owner-only, encrypted, never used without the pay-per-use
 * opt-in, verified without spend — network call is MOCK-ONLY here), and no silent paid fallback.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { agentTasks, organisations } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { saveAgent } from "@/server/platform/agents";
import { createToken } from "@/server/auth/tokens";
import * as W from "@/server/agents/workforce";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let editor: Ctx; let agentId = ""; let baseId = "";
const rpc = async (token: string, method: string, params: Record<string, unknown> = {}) => (await (await mcpPost(new Request("http://x/api/mcp", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }))).json());
const call = async (token: string, name: string, args: Record<string, unknown>) => (await rpc(token, "tools/call", { name, arguments: args })).result as { isError?: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] };

beforeAll(async () => {
  const org = await makeOrg("AI connections");
  owner = await makeUser(org.id, "owner"); editor = await makeUser(org.id, "editor");
  const r = await createBaseFromSpec(owner, { name: "Ops", tables: [{ name: "Leads", fields: [{ name: "Lead", type: "singleLineText" }], records: [{ Lead: "Acme" }] }] });
  baseId = r.baseId;
  agentId = (await saveAgent(owner, baseId, { name: "Analyst", instructions: "Summarise the leads.", tableIds: [], canPropose: false })).id;
});
afterAll(async () => { vi.unstubAllGlobals(); delete process.env.SECRET_ENCRYPTION_KEY; await closeDb(); });

describe("external-client task execution (MCP)", () => {
  it("claims a waiting task, submits a result for review, and refuses double claims", async () => {
    const t = await W.createTask(editor, { agentId, title: "Summarise leads" });
    const tok = (await createToken(editor, { kind: "mcp", name: "Claude", scopes: ["workspace:read", "records:read", "tasks:read", "tasks:write"] })).token;
    const tools = (await rpc(tok, "tools/list")).result.tools.map((x: { name: string }) => x.name);
    expect(tools).toEqual(expect.arrayContaining(["claim_agent_task", "submit_agent_task_result"]));
    const claim = await call(tok, "claim_agent_task", { taskId: t.id });
    expect(claim.isError).toBeFalsy();
    expect(JSON.stringify(claim.structuredContent ?? claim.content)).toContain("Summarise the leads.");
    const other = (await createToken(owner, { kind: "mcp", name: "ChatGPT", scopes: ["tasks:read", "tasks:write"] })).token;
    expect((await call(other, "claim_agent_task", { taskId: t.id })).isError).toBe(true);
    const sub = await call(tok, "submit_agent_task_result", { taskId: t.id, result: "One lead: Acme. Follow up this week." });
    expect(sub.isError).toBeFalsy();
    const [row] = await db.select().from(agentTasks).where(eq(agentTasks.id, t.id));
    expect(row.status).toBe("done"); expect(row.outcome).toBeNull();
    expect((row.evidence as { external?: { client: string } }).external?.client).toContain("Claude");
    await W.reviewTask(editor, t.id, true);
  });

  it("expired claims go back to waiting and can be resumed by another client", async () => {
    const t = await W.createTask(editor, { agentId, title: "Second" });
    await W.claimExternalTask(editor, t.id);
    await db.update(agentTasks).set({ leaseUntil: new Date(Date.now() - 1000) }).where(eq(agentTasks.id, t.id));
    await W.runAgentTasks({ orgId: owner.orgId, limit: 0 });
    const [row] = await db.select().from(agentTasks).where(eq(agentTasks.id, t.id));
    expect(row.status).toBe("paused");
    await expect(W.submitExternalResult(editor, t.id, "late")).rejects.toThrow(/Claim the task/);
    const again = await W.claimExternalTask(owner, t.id);
    expect(again.task.id).toBe(t.id);
  });

  it("readers can't take agent tasks", async () => {
    const reader = await makeUser(owner.orgId, "reader");
    const t = await W.createTask(editor, { agentId, title: "Third" });
    await expect(W.claimExternalTask(reader, t.id)).rejects.toThrow();
  });
});

describe("organisation API keys", () => {
  it("are owner-only, verified without spend, encrypted, and unused until pay-per-use is allowed", async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const K = await import("@/server/ai/org-keys");
    const { providerStatuses, saveOrgAiSettings } = await import("@/server/ai/router");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(url.includes("anthropic") ? '{"data":[]}' : "{}", { status: url.includes("bad") ? 401 : 200 })));
    await expect(K.setOrgApiKey(editor, "anthropic_api", "sk-ant-0123456789abcdefghijkl")).rejects.toThrow(/Only owners/);
    await K.setOrgApiKey(owner, "anthropic_api", "sk-ant-0123456789abcdefghijkl");
    const [o] = await db.select({ s: organisations.settings }).from(organisations).where(eq(organisations.id, owner.orgId));
    expect(JSON.stringify(o.s)).not.toContain("sk-ant-0123456789abcdefghijkl");
    expect((await K.orgKeySummary(owner.orgId)).anthropic_api?.last4).toBe("ijkl");
    let st = (await providerStatuses(owner)).find((p) => p.id === "anthropic_api")!;
    expect(st.available).toBe(false); expect(st.reason).toMatch(/pay-per-use/);
    await saveOrgAiSettings(owner, { allowMetered: true });
    st = (await providerStatuses(owner)).find((p) => p.id === "anthropic_api")!;
    expect(st.available).toBe(true);
    expect(await K.orgApiKey(owner.orgId, "anthropic_api")).toBe("sk-ant-0123456789abcdefghijkl");
    await K.removeOrgApiKey(owner, "anthropic_api");
    expect(await K.orgApiKey(owner.orgId, "anthropic_api")).toBeNull();
  });
});
