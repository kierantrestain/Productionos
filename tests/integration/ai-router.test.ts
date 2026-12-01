/**
 * Provider-neutral AI router (MOCK-ONLY: model servers are stubbed; no real provider is contacted).
 * Proves routing, capability checks, structured output validation, the agent tool loop on a private
 * model, the "never silently switch to a paid API" rule, metered-off-by-default, budgets and honest
 * provider statuses (consumer Claude/Gemini/Grok plans are reported as not usable by third-party apps).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { aiUsage, organisations } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { generateAiCell, generateAiText, generateBaseSpec, aiConfigured } from "@/server/platform/ai";
import { ensureAssistant, getThread, sendAgentMessage } from "@/server/platform/agents";
import { __setOpenAiCompatFetcher } from "@/server/ai/adapters/openai-compat";
import { __setAnthropicFetcher } from "@/server/ai/adapters/anthropic";
import { providerStatuses, saveOrgAiSettings, complete } from "@/server/ai/router";
import { chatgptStatusReason } from "@/server/integrations/chatgpt";
import type { Ctx } from "@/server/auth/context";
import { makeOrg, makeUser } from "../support/factory";

const saved = { ...process.env };
const seen: Record<string, unknown>[] = [];
const anthropicSeen: Record<string, unknown>[] = [];
let reply: (body: Record<string, unknown>) => { status?: number; body: unknown } = () => ({ body: { choices: [{ message: { content: "ok" }, finish_reason: "stop" }] } });
let owner: Ctx; let baseId: string;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

beforeAll(async () => {
  for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "ENABLE_METERED_AI", "OPENAI_SIWC_CLIENT_ID", "AI_PROVIDER"]) delete process.env[k];
  process.env.LOCAL_AI_BASE_URL = "http://models.internal:11434/v1"; process.env.LOCAL_AI_MODEL = "qwen2.5:14b";
  __setOpenAiCompatFetcher(async (url, init) => { const body = JSON.parse(String(init?.body)); seen.push({ url, ...body }); const r = reply(body); return json(r.body, r.status ?? 200); });
  __setAnthropicFetcher(async (url, init) => { anthropicSeen.push({ url, ...JSON.parse(String(init?.body)) }); return json({ content: [{ type: "text", text: "from Claude API" }], stop_reason: "end_turn", usage: { input_tokens: 3, output_tokens: 2 } }); });
  const org = await makeOrg("AI router");
  owner = await makeUser(org.id, "owner");
  baseId = (await createBaseFromSpec(owner, { name: "Ops", tables: [{ name: "Tasks", fields: [{ name: "Task", type: "singleLineText" }], records: [{ Task: "Ship it" }] }] })).baseId;
});
beforeEach(() => { reply = () => ({ body: { choices: [{ message: { content: "ok" }, finish_reason: "stop" }] } }); });
afterAll(async () => { __setOpenAiCompatFetcher(null); __setAnthropicFetcher(null); process.env = saved; await closeDb(); });

describe("routing and features on a customer-hosted private model", () => {
  it("routes to the private model, sends prompts only to the configured server, and logs usage", async () => {
    reply = () => ({ body: { choices: [{ message: { content: "A crisp logline." }, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 4 } } });
    expect(await generateAiText("Write a logline", owner)).toBe("A crisp logline.");
    expect(seen.at(-1)).toMatchObject({ url: "http://models.internal:11434/v1/chat/completions", model: "qwen2.5:14b" });
    const [u] = await db.select().from(aiUsage).where(and(eq(aiUsage.orgId, owner.orgId), eq(aiUsage.provider, "private"))).limit(1);
    expect(u).toMatchObject({ status: "ok", purpose: "field", inputTokens: 7, outputTokens: 4 });
  });

  it("requests JSON-schema output, validates it, repairs once, then refuses unreadable output", async () => {
    const good = { name: "CRM", icon: "briefcase", color: "blue", description: "", tables: [{ name: "Clients", description: "", fields: [{ name: "Name", type: "singleLineText", choices: [], linkTo: "", via: "", target: "", fn: "", formula: "" }], sampleRows: [], views: [] }] };
    let n = 0;
    reply = (b) => { expect((b.response_format as { type: string }).type).toBe("json_schema"); n++; return { body: { choices: [{ message: { content: n === 1 ? "not json" : JSON.stringify(good) }, finish_reason: "stop" }] } }; };
    const spec = await generateBaseSpec("A small CRM for an agency", owner);
    expect(spec.tables[0].name).toBe("Clients");
    expect(n).toBe(2); // one repair round
    reply = () => ({ body: { choices: [{ message: { content: "still not json" }, finish_reason: "stop" }] } });
    await expect(generateBaseSpec("A small CRM for an agency", owner)).rejects.toThrow(/unreadable/);
  });

  it("runs the assistant's tool loop on the private model", async () => {
    let n = 0;
    reply = (b) => { n++; const msgs = b.messages as { role: string }[];
      if (!msgs.some((m) => m.role === "tool")) return { body: { choices: [{ message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "list_tables", arguments: "{}" } }] }, finish_reason: "tool_calls" }] } };
      return { body: { choices: [{ message: { content: "This base has a Tasks table." }, finish_reason: "stop" }] } }; };
    const { agent } = await ensureAssistant(owner, baseId);
    const { threadId } = await sendAgentMessage(owner, agent.id, null, "What's in this base?");
    const t = await getThread(owner, threadId);
    expect(n).toBe(2);
    expect(t.items.at(-1)?.text).toBe("This base has a Tasks table.");
    expect((seen.at(-1)!.messages as { role: string; content: string }[]).find((m) => m.role === "tool")!.content).toContain("# Tasks");
  });

  it("never routes a request to a provider that lacks the capability (web research, PDFs)", async () => {
    const before = seen.length;
    await expect(generateAiCell("Research Acme", "research", [], owner)).rejects.toThrow(/No AI provider is connected for this request/);
    await expect(generateAiCell("Read it", "analyze", [{ type: "application/pdf", bytes: Buffer.from("%PDF"), name: "a.pdf" }], owner)).rejects.toThrow(/No AI provider/);
    expect(seen.length).toBe(before); // nothing was sent anywhere
  });
});

describe("paid-API policy", () => {
  it("metered API keys are disabled by default even when a key is present", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-test-not-real";
    const s = (await providerStatuses(owner)).find((p) => p.id === "anthropic_api")!;
    expect(s.available).toBe(false);
    expect(s.reason).toMatch(/ENABLE_METERED_AI/);
  });

  it("never silently fails over from a subscription/private provider to a paid API", async () => {
    process.env.ENABLE_METERED_AI = "true"; process.env.ANTHROPIC_API_KEY = "sk-test-not-real";
    reply = () => ({ status: 503, body: { error: { message: "model server down" } } });
    const before = anthropicSeen.length;
    await expect(generateAiText("hello", owner)).rejects.toThrow(/503|model server down/);
    expect(anthropicSeen.length).toBe(before); // owner hasn't opted in → no paid call
    await saveOrgAiSettings(owner, { allowMetered: true });
    expect(await generateAiText("hello", owner)).toBe("from Claude API"); // explicit opt-in → allowed
    expect(anthropicSeen.length).toBe(before + 1);
    await saveOrgAiSettings(owner, { allowMetered: false });
    delete process.env.ENABLE_METERED_AI; delete process.env.ANTHROPIC_API_KEY;
  });

  it("enforces the organisation's monthly AI budget", async () => {
    await db.delete(aiUsage).where(eq(aiUsage.orgId, owner.orgId)).catch(() => {});
    await saveOrgAiSettings(owner, { monthlyCallLimit: 1 });
    await generateAiText("one", owner);
    await expect(generateAiText("two", owner)).rejects.toThrow(/monthly AI budget/);
    await saveOrgAiSettings(owner, { monthlyCallLimit: null });
  });

  it("only owners change AI settings; AI can be turned off per organisation and per installation", async () => {
    const creator = await makeUser(owner.orgId, "creator");
    await expect(saveOrgAiSettings(creator, { allowMetered: true })).rejects.toThrow(/Only owners/);
    await saveOrgAiSettings(owner, { disabled: true });
    expect(await aiConfigured(owner)).toBe(false);
    await expect(complete(owner, { purpose: "test", messages: [{ role: "user", content: "x" }] })).rejects.toThrow(/turned off/);
    await saveOrgAiSettings(owner, { disabled: false });
    process.env.AI_PROVIDER = "off";
    expect(await aiConfigured(owner)).toBe(false);
    delete process.env.AI_PROVIDER;
    const [o] = await db.select().from(organisations).where(eq(organisations.id, owner.orgId));
    expect((o.settings as { ai?: { disabled?: boolean } }).ai?.disabled).toBe(false);
  });
});

describe("honest provider statuses", () => {
  it("reports consumer subscriptions that third-party apps can't use, and points to MCP", async () => {
    const s = await providerStatuses(owner);
    for (const id of ["claude_subscription", "gemini_subscription", "grok_subscription"]) {
      const p = s.find((x) => x.id === id)!;
      expect(p.available).toBe(false); expect(p.kind).toBe("external_agent"); expect(p.reason).toMatch(/MCP|API/);
    }
    const chatgpt = s.find((x) => x.id === "chatgpt")!;
    expect(chatgpt.available).toBe(false);
    expect(chatgpt.reason).toMatch(/OPENAI_SIWC_CLIENT_ID/);
    process.env.AI_PROVIDER = "local";
    expect(chatgptStatusReason()).toMatch(/private AI only/);
    delete process.env.AI_PROVIDER;
  });
});
