/**
 * Optional metered Claude API adapter (ANTHROPIC_API_KEY). Disabled unless the operator enables metered
 * AI and the organisation opts in. Uses the public Messages API over HTTPS — no SDK lock-in.
 * Consumer Claude subscriptions can't be used by third-party apps (Anthropic's terms), so this adapter
 * only ever uses an API key the customer supplies.
 */
import { AiProviderError, type AiAdapter, type AiBlock, type AiRequest, type AiResponse } from "../types";

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetcher = (u, i) => fetch(u, i);
/** Test seam (MOCK-ONLY tests). */
export function __setAnthropicFetcher(f: Fetcher | null) { fetcher = f ?? ((u, i) => fetch(u, i)); }

function toBlocks(content: string | AiBlock[]) {
  if (typeof content === "string") return content;
  return content.map((b) => {
    if (b.type === "text") return { type: "text", text: b.text };
    if (b.type === "image") return { type: "image", source: { type: "base64", media_type: b.mediaType, data: b.data } };
    if (b.type === "document") return { type: "document", source: { type: "base64", media_type: b.mediaType, data: b.data }, ...(b.title ? { title: b.title } : {}) };
    if (b.type === "tool_use") return { type: "tool_use", id: b.id, name: b.name, input: b.input ?? {} };
    return { type: "tool_result", tool_use_id: b.toolUseId, content: b.content, ...(b.isError ? { is_error: true } : {}) };
  });
}

export const anthropicAdapter: AiAdapter = {
  id: "anthropic_api",
  async complete(req: AiRequest, call): Promise<AiResponse> {
    const { orgApiKey } = await import("../org-keys");
    const key = (await orgApiKey(call.orgId, "anthropic_api")) ?? process.env.ANTHROPIC_API_KEY;
    if (!key) throw new AiProviderError("No Claude API key is set.", false);
    const model = req.size === "small" ? (process.env.ANTHROPIC_SMALL_MODEL || "claude-haiku-5-5") : (process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5");
    const body: Record<string, unknown> = {
      model, max_tokens: Math.min(req.maxTokens ?? 4000, 32000), messages: req.messages.map((m) => ({ role: m.role, content: toBlocks(m.content) })),
      ...(req.system ? { system: req.system } : {}),
    };
    const tools: Record<string, unknown>[] = (req.tools ?? []).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    if (req.webSearch) tools.push({ type: "web_search_20260209", name: "web_search", max_uses: 4 });
    if (tools.length) body.tools = tools;
    if (req.json) body.output_config = { format: { type: "json_schema", schema: req.json.schema } };
    let r: Response;
    try {
      r = await fetcher("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" }, body: JSON.stringify(body), signal: call.signal ?? AbortSignal.timeout(300_000) });
    } catch (e) { throw new AiProviderError(`Couldn't reach the Claude API: ${(e as Error).message}`, true); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new AiProviderError(`The Claude API returned ${r.status}${j?.error?.message ? `: ${j.error.message}` : ""}.`, r.status >= 500 || r.status === 429 || r.status === 529, r.status);
    const content: AiBlock[] = [];
    for (const b of j.content ?? []) {
      if (b.type === "text" && b.text) content.push({ type: "text", text: b.text });
      else if (b.type === "tool_use") content.push({ type: "tool_use", id: b.id, name: b.name, input: b.input });
    }
    const sr = j.stop_reason;
    return { content, provider: "anthropic_api", model, usage: { inputTokens: j.usage?.input_tokens ?? 0, outputTokens: j.usage?.output_tokens ?? 0 },
      stopReason: sr === "tool_use" ? "tool_use" : sr === "max_tokens" ? "max_tokens" : sr === "refusal" ? "refusal" : sr === "pause_turn" ? "pause" : "end_turn" };
  },
};
