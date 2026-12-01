/**
 * AI router — the single entry point for every AI call.
 *
 * Policy (subscription-first, no compulsory metered billing):
 *  1. The person's own ChatGPT plan (Sign in with ChatGPT), when OpenAI has approved this installation
 *     and the person has connected it.
 *  2. A private model the customer hosts (LOCAL_AI_BASE_URL) — nothing leaves their network.
 *  3. Metered API keys (Claude, OpenAI, Gemini, xAI) ONLY when the operator enabled metered AI
 *     (ENABLE_METERED_AI=true, or the legacy AI_PROVIDER=anthropic) AND the organisation's owner opted in.
 *  Claude, Gemini and Grok consumer subscriptions can't be used by third-party apps under those
 *  providers' terms; for them Bang On OS offers external-agent connectivity (MCP) instead.
 *
 * Guarantees: never silently switches to a paid API (failover into metered providers requires the
 * owner's explicit opt-in), bounded retries (one retry for transient faults), cancellation via
 * AbortSignal, per-organisation monthly call budget, and a usage log of every call (success or not).
 */
import { and, eq, gte, sql } from "drizzle-orm";
import type { z } from "zod";
import { db } from "@/db";
import { aiUsage, organisations } from "@/db/schema";
import type { Ctx } from "../auth/context";
import { AppError } from "../errors";
import { anthropicAdapter } from "./adapters/anthropic";
import { chatgptAdapter } from "./adapters/chatgpt";
import { openAiCompatAdapter } from "./adapters/openai-compat";
import { AiProviderError, textOf, type AiAdapter, type AiCallContext, type AiRequest, type AiResponse, type ProviderCapabilities, type ProviderId, type ProviderStatus } from "./types";

export type OrgAiSettings = { order?: ProviderId[]; allowMetered?: boolean; monthlyCallLimit?: number | null; disabled?: boolean };

const ALL: ProviderCapabilities = { tools: true, json: true, vision: true, pdf: true, webSearch: true, background: true };
const meteredEnabledByOperator = () => process.env.ENABLE_METERED_AI === "true" || (process.env.AI_PROVIDER ?? "").toLowerCase() === "anthropic";
const privateOnly = () => (process.env.AI_PROVIDER ?? "").toLowerCase() === "local";
const aiOff = () => (process.env.AI_PROVIDER ?? "").toLowerCase() === "off";

const ADAPTERS: Record<string, AiAdapter> = {
  chatgpt: chatgptAdapter,
  private: openAiCompatAdapter("private", () => ({ baseUrl: process.env.LOCAL_AI_BASE_URL ?? "", apiKey: process.env.LOCAL_AI_API_KEY, model: process.env.LOCAL_AI_MODEL || "qwen2.5:14b", smallModel: process.env.LOCAL_AI_SMALL_MODEL })),
  anthropic_api: anthropicAdapter,
  openai_api: openAiCompatAdapter("openai_api", () => ({ baseUrl: "https://api.openai.com/v1", apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL || "gpt-5", smallModel: process.env.OPENAI_SMALL_MODEL || "gpt-5-mini" })),
  gemini_api: openAiCompatAdapter("gemini_api", () => ({ baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || "gemini-2.5-pro", smallModel: process.env.GEMINI_SMALL_MODEL || "gemini-2.5-flash" })),
  xai_api: openAiCompatAdapter("xai_api", () => ({ baseUrl: "https://api.x.ai/v1", apiKey: process.env.XAI_API_KEY, model: process.env.XAI_MODEL || "grok-4", smallModel: process.env.XAI_SMALL_MODEL })),
};

// ───────── Test seams (MOCK-ONLY tests) ─────────
let testAdapter: AiAdapter | null = null;
/** Route every call to this adapter (tests). */
export function __setTestAdapter(a: AiAdapter | null) { testAdapter = a; }

/** Settings stored on the organisation. */
export async function orgAiSettings(orgId: string): Promise<OrgAiSettings> {
  const [o] = await db.select({ s: organisations.settings }).from(organisations).where(eq(organisations.id, orgId)).limit(1);
  return ((o?.s as { ai?: OrgAiSettings } | undefined)?.ai) ?? {};
}

/** Capability detection and honest availability for every provider, for this person and organisation. */
export async function providerStatuses(ctx: Pick<Ctx, "orgId" | "userId">, settings?: OrgAiSettings): Promise<ProviderStatus[]> {
  const s = settings ?? await orgAiSettings(ctx.orgId);
  const { chatgptConfigured, chatgptStatusReason, chatgptConnection } = await import("../integrations/chatgpt");
  const conn = chatgptConfigured() ? await chatgptConnection(ctx) : null;
  const { orgKeySummary } = await import("./org-keys");
  const orgKeys = await orgKeySummary(ctx.orgId);
  const metered = (id: ProviderId, label: string, envKey: string, policy: string, caps: Partial<ProviderCapabilities> = {}): ProviderStatus => {
    // A key is usable if the organisation added its own, or the operator enabled metered AI and set one.
    const hasKey = !!orgKeys[id as keyof typeof orgKeys] || (meteredEnabledByOperator() && !!process.env[envKey]);
    const reason = privateOnly() ? "This installation uses private AI only." : !hasKey ? (process.env[envKey] && !meteredEnabledByOperator() ? "The installation's key is switched off by the administrator (ENABLE_METERED_AI). An owner can add the organisation's own key instead." : "No API key has been added.") : !s.allowMetered ? "An owner hasn't allowed pay-per-use AI for this organisation." : undefined;
    return { id, label, kind: "metered_api", available: !reason, reason, capabilities: { ...ALL, webSearch: false, ...caps }, policy };
  };
  return [
    { id: "chatgpt", label: "ChatGPT plan (Sign in with ChatGPT)", kind: "subscription", capabilities: { ...ALL, pdf: true },
      available: !privateOnly() && chatgptConfigured() && !!conn, reason: privateOnly() ? "This installation uses private AI only." : chatgptStatusReason() ?? (!conn ? "Connect your ChatGPT plan in Settings → AI." : undefined),
      policy: "Uses your own Plus/Pro plan allowance within the per-app limit you set in ChatGPT. Hosted commercial use requires OpenAI's approval of this installation." },
    { id: "private", label: "Private model (customer-hosted)", kind: "private", capabilities: { tools: true, json: true, vision: true, pdf: false, webSearch: false, background: true },
      available: !!process.env.LOCAL_AI_BASE_URL, reason: process.env.LOCAL_AI_BASE_URL ? undefined : "No private model server is configured (LOCAL_AI_BASE_URL).",
      policy: "Runs on your own model server (any OpenAI-compatible endpoint). Nothing leaves your network; no model download is required unless you choose to host one." },
    metered("anthropic_api", "Claude API (pay per use)", "ANTHROPIC_API_KEY", "Optional, billed by Anthropic per token. Claude consumer subscriptions can't be used by third-party apps.", { webSearch: true }),
    metered("openai_api", "OpenAI API (pay per use)", "OPENAI_API_KEY", "Optional, billed by OpenAI per token."),
    metered("gemini_api", "Gemini API (pay per use)", "GEMINI_API_KEY", "Optional, billed by Google per token. Gemini consumer subscriptions can't be used by third-party apps.", { pdf: false }),
    metered("xai_api", "Grok API (pay per use)", "XAI_API_KEY", "Optional, billed by xAI per token.", { pdf: false }),
    { id: "claude_subscription", label: "Claude subscription", kind: "external_agent", available: false, capabilities: { ...ALL, background: false },
      reason: "Anthropic doesn't allow third-party apps to use Claude Free/Pro/Max subscriptions. Connect Claude to Bang On OS over MCP instead (Settings → AI → External AI clients).",
      policy: "Use Claude's own apps with the Bang On OS MCP server; inference happens in Claude under your plan." },
    { id: "gemini_subscription", label: "Gemini subscription (Google AI Pro/Ultra)", kind: "external_agent", available: false, capabilities: { ...ALL, background: false },
      reason: "Google offers no sanctioned way for third-party apps to use consumer Gemini plans. Connect a Gemini client over MCP, or use a Gemini API key.",
      policy: "Use an MCP-capable Gemini client with the Bang On OS MCP server." },
    { id: "grok_subscription", label: "Grok subscription", kind: "external_agent", available: false, capabilities: { ...ALL, background: false },
      reason: "xAI lets SuperGrok / X Premium plans sign in only to specific partner tools; Bang On OS is not one of them. Use an xAI API key (pay per use) or an MCP-capable client.",
      policy: "Use the Grok API (pay per use) or an MCP-capable client." },
  ];
}

const DEFAULT_ORDER: ProviderId[] = ["chatgpt", "private", "anthropic_api", "openai_api", "gemini_api", "xai_api"];

/** Providers this call may use, in order, honouring capability needs and the paid-API policy. */
export async function routeFor(ctx: Pick<Ctx, "orgId" | "userId">, req: Pick<AiRequest, "tools" | "json" | "webSearch" | "messages">, prefer?: ProviderId | null) {
  const s = await orgAiSettings(ctx.orgId);
  if (aiOff() || s.disabled) return { chain: [] as ProviderStatus[], statuses: [] as ProviderStatus[], settings: s };
  const statuses = await providerStatuses(ctx, s);
  const needsPdf = req.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "document"));
  const fits = (p: ProviderStatus) => p.available && (!req.tools?.length || p.capabilities.tools) && (!req.json || p.capabilities.json) && (!req.webSearch || p.capabilities.webSearch) && (!needsPdf || p.capabilities.pdf);
  const order = [...new Set([...(prefer ? [prefer] : []), ...(s.order?.length ? s.order : DEFAULT_ORDER)])];
  const chain = order.map((id) => statuses.find((p) => p.id === id)).filter((p): p is ProviderStatus => !!p && fits(p));
  return { chain, statuses, settings: s };
}

async function logUsage(call: AiCallContext, purpose: string, provider: string, model: string, status: string, ms: number, usage?: { inputTokens: number; outputTokens: number }, error?: string) {
  await db.insert(aiUsage).values({ orgId: call.orgId, userId: call.userId, provider, model, purpose, status, durationMs: ms, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, error: error?.slice(0, 300) ?? null }).catch(() => {});
}

async function monthCalls(orgId: string) {
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(aiUsage).where(and(eq(aiUsage.orgId, orgId), gte(aiUsage.createdAt, start), eq(aiUsage.status, "ok")));
  return n;
}

export class AiUnavailableError extends AppError { constructor(m: string) { super("blocked", m); } }

/** Is any provider usable for this person (UI hints, "not configured" states)? */
export async function aiAvailable(ctx: Pick<Ctx, "orgId" | "userId">) {
  if (testAdapter) return true;
  return (await routeFor(ctx, { messages: [] })).chain.length > 0;
}

/**
 * Complete a request. Tries the routed providers in order; transient failures get one retry, then move
 * on to the next provider — but never into a metered provider unless the owner allowed it.
 */
export async function complete(ctx: Pick<Ctx, "orgId" | "userId">, req: AiRequest, opts: { prefer?: ProviderId | null; signal?: AbortSignal } = {}): Promise<AiResponse> {
  const call: AiCallContext = { orgId: ctx.orgId, userId: ctx.userId, signal: opts.signal };
  if (testAdapter) {
    const t0 = Date.now(); const r = await testAdapter.complete(req, call);
    await logUsage(call, req.purpose, `${r.provider}`, r.model, "ok", Date.now() - t0, r.usage);
    return r;
  }
  const { chain, statuses, settings } = await routeFor(ctx, req, opts.prefer);
  if (!chain.length) {
    const why = statuses.find((p) => p.id === (opts.prefer ?? "chatgpt"))?.reason;
    throw new AiUnavailableError(aiOff() || settings.disabled ? "AI is turned off for this organisation." : `No AI provider is connected for this request.${why ? ` ${why}` : ""} An owner can set one up in Settings → AI.`);
  }
  if (settings.monthlyCallLimit && (await monthCalls(ctx.orgId)) >= settings.monthlyCallLimit) throw new AiUnavailableError("This organisation's monthly AI budget is used up. An owner can raise it in Settings → AI.");
  let lastErr: unknown = null;
  for (const p of chain) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (opts.signal?.aborted) throw new AppError("blocked", "The AI request was cancelled.");
      const t0 = Date.now();
      try {
        const r = await ADAPTERS[p.id].complete(req, call);
        await logUsage(call, req.purpose, p.id, r.model, "ok", Date.now() - t0, r.usage);
        return r;
      } catch (e) {
        const err = e instanceof AiProviderError ? e : new AiProviderError(String((e as Error)?.message ?? e), true);
        await logUsage(call, req.purpose, p.id, "", "error", Date.now() - t0, undefined, err.message);
        lastErr = err;
        if (!err.retryable) break;
      }
    }
    const next = chain[chain.indexOf(p) + 1];
    if (next?.kind === "metered_api" && p.kind !== "metered_api" && !settings.allowMetered) break; // never silently switch to paid
  }
  throw new AppError("blocked", lastErr instanceof Error ? lastErr.message : "The AI request failed.");
}

// ───────── Convenience helpers used by features ─────────
export async function aiText(ctx: Pick<Ctx, "orgId" | "userId">, req: Omit<AiRequest, "json" | "tools">, opts: { prefer?: ProviderId | null; signal?: AbortSignal } = {}) {
  const r = await complete(ctx, req, opts);
  if (r.stopReason === "refusal") throw new AppError("validation", "The AI declined this request. Try rephrasing it.");
  if (r.stopReason === "max_tokens" && !textOf(r)) throw new AppError("validation", "The AI response was too long. Try a smaller request.");
  return textOf(r);
}

/** Structured output validated with zod. One repair attempt when the model returns invalid JSON. */
export async function aiStructured<T>(ctx: Pick<Ctx, "orgId" | "userId">, req: Omit<AiRequest, "json">, schema: z.ZodType<T>, name = "output", opts: { prefer?: ProviderId | null; signal?: AbortSignal } = {}): Promise<T> {
  const { toJSONSchema } = await import("zod");
  const json = { name, schema: toJSONSchema(schema) as Record<string, unknown> };
  let messages = req.messages;
  for (let i = 0; i < 2; i++) {
    const r = await complete(ctx, { ...req, messages, json }, opts);
    if (r.stopReason === "refusal") throw new AppError("validation", "The AI declined this request. Try rephrasing it.");
    const raw = textOf(r).replace(/^```(json)?\s*|\s*```$/g, "");
    try { return schema.parse(JSON.parse(raw)); }
    catch (e) { messages = [...req.messages, { role: "assistant", content: raw.slice(0, 4000) }, { role: "user", content: `That wasn't valid JSON for the schema (${String((e as Error).message).slice(0, 300)}). Reply with corrected JSON only.` }]; }
  }
  throw new AppError("validation", "The AI returned an unreadable result. Please try again.");
}

/** Connection test for settings: a tiny request through one specific provider. */
export async function testProvider(ctx: Ctx, id: ProviderId) {
  const statuses = await providerStatuses(ctx);
  const p = statuses.find((x) => x.id === id);
  if (!p) throw new AppError("not_found", "Unknown provider.");
  if (!p.available) return { ok: false, message: p.reason ?? "Not available." };
  const t0 = Date.now();
  try {
    const r = await ADAPTERS[id].complete({ purpose: "test", messages: [{ role: "user", content: "Reply with the single word: ready" }], maxTokens: 20, size: "small" }, { orgId: ctx.orgId, userId: ctx.userId });
    await logUsage(ctx, "test", id, r.model, "ok", Date.now() - t0, r.usage);
    return { ok: true, message: `Connected (${r.model}, ${Date.now() - t0} ms): “${textOf(r).slice(0, 40)}”` };
  } catch (e) {
    await logUsage(ctx, "test", id, "", "error", Date.now() - t0, undefined, (e as Error).message);
    return { ok: false, message: (e as Error).message };
  }
}

/** Usage visibility for owners: this month's calls by provider and purpose. */
export async function usageSummary(ctx: Ctx) {
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  const rows = await db.select({ provider: aiUsage.provider, purpose: aiUsage.purpose, status: aiUsage.status, calls: sql<number>`count(*)::int`, input: sql<number>`coalesce(sum(${aiUsage.inputTokens}),0)::int`, output: sql<number>`coalesce(sum(${aiUsage.outputTokens}),0)::int` })
    .from(aiUsage).where(and(eq(aiUsage.orgId, ctx.orgId), gte(aiUsage.createdAt, start))).groupBy(aiUsage.provider, aiUsage.purpose, aiUsage.status);
  return rows;
}

export async function saveOrgAiSettings(ctx: Ctx, patch: OrgAiSettings) {
  if (ctx.platformRole !== "owner") throw new AppError("forbidden", "Only owners can change AI settings.");
  const cur = await orgAiSettings(ctx.orgId);
  const next: OrgAiSettings = { ...cur, ...patch };
  if (next.order) next.order = next.order.filter((id) => id in ADAPTERS);
  if (next.monthlyCallLimit != null && (!Number.isInteger(next.monthlyCallLimit) || next.monthlyCallLimit < 0)) throw new AppError("validation", "The monthly budget must be a whole number of calls.");
  await db.update(organisations).set({ settings: sql`${organisations.settings} || ${JSON.stringify({ ai: next })}::jsonb` }).where(eq(organisations.id, ctx.orgId));
  const { audit } = await import("../audit");
  await audit(db, ctx, "update_ai_settings", "organisations", ctx.orgId, { before: cur as Record<string, unknown>, after: next as Record<string, unknown> });
  return next;
}
