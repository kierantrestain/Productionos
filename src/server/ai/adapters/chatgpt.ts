/**
 * Subscription-backed inference on the person's own ChatGPT plan, via OpenAI's "Sign in with ChatGPT"
 * programme (OAuth + PKCE; see src/server/integrations/chatgpt.ts). Usage counts against the plan's
 * per-app limit the person sets in ChatGPT; nothing is billed to the operator.
 *
 * External dependency: OpenAI must issue the client registration (OPENAI_SIWC_CLIENT_ID) and approve
 * commercial hosted use. Until then this provider reports itself unavailable — it never pretends.
 */
import { chatgptResponses } from "../../integrations/chatgpt";
import { AiProviderError, type AiAdapter, type AiBlock, type AiResponse } from "../types";

export const chatgptAdapter: AiAdapter = {
  id: "chatgpt",
  async complete(req, call): Promise<AiResponse> {
    const input: Record<string, unknown>[] = [];
    for (const m of req.messages) {
      const blocks: AiBlock[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
      const parts: Record<string, unknown>[] = [];
      for (const b of blocks) {
        if (b.type === "text" && b.text.trim()) parts.push({ type: m.role === "assistant" ? "output_text" : "input_text", text: b.text });
        else if (b.type === "image") parts.push({ type: "input_image", image_url: `data:${b.mediaType};base64,${b.data}` });
        else if (b.type === "document") parts.push({ type: "input_file", filename: b.title ?? "document.pdf", file_data: `data:application/pdf;base64,${b.data}` });
        else if (b.type === "tool_use") { if (parts.length) { input.push({ role: m.role, content: parts.splice(0) }); } input.push({ type: "function_call", call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) }); }
        else if (b.type === "tool_result") input.push({ type: "function_call_output", call_id: b.toolUseId, output: b.content });
      }
      if (parts.length) input.push({ role: m.role, content: parts.length === 1 && parts[0].type !== "input_image" && parts[0].type !== "input_file" ? String(parts[0].text) : parts });
    }
    const tools: Record<string, unknown>[] = (req.tools ?? []).map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.inputSchema, strict: false }));
    if (req.webSearch) tools.push({ type: "web_search" });
    let r;
    try {
      r = await chatgptResponses({ orgId: call.orgId, userId: call.userId }, {
        ...(req.system ? { instructions: req.system } : {}), input, max_output_tokens: req.maxTokens ?? 4000,
        ...(tools.length ? { tools, parallel_tool_calls: false } : {}),
        ...(req.json ? { text: { format: { type: "json_schema", name: req.json.name, schema: req.json.schema, strict: true } } } : {}),
      });
    } catch (e) {
      const msg = (e as Error).message;
      // Plan limits and expired connections are not transient for this person; network faults are.
      throw new AiProviderError(msg, /couldn't reach|timeout|fetch failed|ChatGPT returned 5/i.test(msg));
    }
    const content: AiBlock[] = [];
    for (const o of r.output ?? []) {
      if (o.type === "message") for (const c of (o as { content?: { type: string; text?: string }[] }).content ?? []) { if (c.type === "output_text" && c.text) content.push({ type: "text", text: c.text }); }
      else if (o.type === "function_call") { const f = o as { call_id: string; name: string; arguments: string }; let args: unknown = {}; try { args = JSON.parse(f.arguments || "{}"); } catch { /* keep empty */ } content.push({ type: "tool_use", id: f.call_id, name: f.name, input: args }); }
    }
    const usage = (r as { usage?: { input_tokens?: number; output_tokens?: number } }).usage;
    return { content, provider: "chatgpt", model: process.env.OPENAI_SIWC_MODEL || "chatgpt-plan", usage: { inputTokens: usage?.input_tokens ?? 0, outputTokens: usage?.output_tokens ?? 0 },
      stopReason: content.some((c) => c.type === "tool_use") ? "tool_use" : (r as { status?: string }).status === "incomplete" ? "max_tokens" : "end_turn" };
  },
};
