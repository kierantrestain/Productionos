/**
 * OpenAI-compatible Chat Completions adapter. Used for:
 *  - private models the customer hosts (Ollama, vLLM, LM Studio, LocalAI…) — LOCAL_AI_BASE_URL;
 *  - optional metered API keys: OpenAI, Google Gemini (OpenAI-compatible endpoint) and xAI.
 */
import { AiProviderError, type AiAdapter, type AiBlock, type AiRequest, type AiResponse, type ProviderId } from "../types";

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetcher = (u, i) => fetch(u, i);
/** Test seam (MOCK-ONLY tests). */
export function __setOpenAiCompatFetcher(f: Fetcher | null) { fetcher = f ?? ((u, i) => fetch(u, i)); }

function toMessages(req: AiRequest) {
  const out: Record<string, unknown>[] = [];
  if (req.system) out.push({ role: "system", content: req.system });
  for (const m of req.messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === "assistant") {
      const text = m.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
      const calls = m.content.filter((b) => b.type === "tool_use").map((b) => { const u = b as Extract<AiBlock, { type: "tool_use" }>; return { id: u.id, type: "function", function: { name: u.name, arguments: JSON.stringify(u.input ?? {}) } }; });
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    const parts: Record<string, unknown>[] = [];
    for (const b of m.content) {
      if (b.type === "tool_result") out.push({ role: "tool", tool_call_id: b.toolUseId, content: b.content });
      else if (b.type === "text") parts.push({ type: "text", text: b.text });
      else if (b.type === "image") parts.push({ type: "image_url", image_url: { url: `data:${b.mediaType};base64,${b.data}` } });
      else if (b.type === "document") throw new AiProviderError("This AI provider can't read PDFs. Use images, or choose a provider that supports documents.", false);
    }
    if (parts.length) out.push({ role: "user", content: parts.length === 1 && parts[0].type === "text" ? parts[0].text : parts });
  }
  return out;
}

export function openAiCompatAdapter(id: ProviderId, cfg: () => { baseUrl: string; apiKey?: string; model: string; smallModel?: string }): AiAdapter {
  return {
    id,
    async complete(req, call): Promise<AiResponse> {
      const c = { ...cfg() };
      // An organisation's own key (owner-added, pay-per-use) takes precedence over the operator's.
      if (id !== "private") { const { orgApiKey } = await import("../org-keys"); const k = await orgApiKey(call.orgId, id); if (k) c.apiKey = k; }
      if (!c.baseUrl) throw new AiProviderError("This AI provider isn't configured.", false);
      if (req.webSearch) throw new AiProviderError("Web research isn't available with this AI provider.", false);
      const model = req.size === "small" && c.smallModel ? c.smallModel : c.model;
      const body = {
        model, max_tokens: Math.min(req.maxTokens ?? 4000, 16000), messages: toMessages(req), stream: false,
        ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })), tool_choice: "auto" } : {}),
        ...(req.json ? { response_format: { type: "json_schema", json_schema: { name: req.json.name, schema: req.json.schema, strict: true } } } : {}),
      };
      let r: Response;
      try {
        r = await fetcher(`${c.baseUrl.replace(/\/$/, "")}/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json", ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) }, body: JSON.stringify(body), signal: call.signal ?? AbortSignal.timeout(300_000) });
      } catch (e) { throw new AiProviderError(`Couldn't reach the AI provider: ${(e as Error).message}`, true); }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new AiProviderError(`The AI provider returned ${r.status}${j?.error?.message ? `: ${j.error.message}` : ""}.`, r.status >= 500 || r.status === 429, r.status);
      const choice = j.choices?.[0] ?? {}; const msg = choice.message ?? {};
      const content: AiBlock[] = [];
      if (msg.content) content.push({ type: "text", text: String(msg.content) });
      for (const tc of msg.tool_calls ?? []) { let input: unknown = {}; try { input = JSON.parse(tc.function?.arguments || "{}"); } catch { /* keep empty */ } content.push({ type: "tool_use", id: tc.id || `call_${Math.random().toString(36).slice(2)}`, name: tc.function?.name, input }); }
      return {
        content, provider: id, model,
        stopReason: content.some((b) => b.type === "tool_use") ? "tool_use" : choice.finish_reason === "length" ? "max_tokens" : choice.finish_reason === "content_filter" ? "refusal" : "end_turn",
        usage: { inputTokens: j.usage?.prompt_tokens ?? 0, outputTokens: j.usage?.completion_tokens ?? 0 },
      };
    },
  };
}
