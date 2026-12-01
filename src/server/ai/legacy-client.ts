/**
 * TEST-ONLY bridge: lets mock-only tests keep scripting a fake client with the older
 * `messages.create / messages.parse / beta.messages.create` shape. The router routes every call to
 * this adapter when a test installs one; production code never uses it.
 */
import type { AiAdapter, AiBlock, AiRequest, AiResponse } from "./types";

type Fake = { messages?: { create?: (b: Record<string, unknown>) => Promise<unknown>; parse?: (b: Record<string, unknown>) => Promise<unknown> }; beta?: { messages?: { create?: (b: Record<string, unknown>) => Promise<unknown> } } };

const toLegacy = (content: string | AiBlock[]) => typeof content === "string" ? content : content.map((b) =>
  b.type === "tool_result" ? { type: "tool_result", tool_use_id: b.toolUseId, content: b.content, ...(b.isError ? { is_error: true } : {}) }
  : b.type === "image" ? { type: "image", source: { type: "base64", media_type: b.mediaType, data: b.data } }
  : b.type === "document" ? { type: "document", source: { type: "base64", media_type: b.mediaType, data: b.data } }
  : b);

export function legacyClientAdapter(raw: unknown): AiAdapter {
  const fake = raw as Fake;
  return {
    id: "private",
    async complete(req: AiRequest): Promise<AiResponse> {
      const body: Record<string, unknown> = { system: req.system, max_tokens: req.maxTokens, messages: req.messages.map((m) => ({ role: m.role, content: toLegacy(m.content) })), ...(req.tools?.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })) } : {}) };
      if (req.json && fake.messages?.parse) {
        const r = await fake.messages.parse(body) as { parsed_output?: unknown; stop_reason?: string };
        return { content: [{ type: "text", text: JSON.stringify(r.parsed_output ?? null) }], stopReason: r.stop_reason === "refusal" ? "refusal" : "end_turn", provider: "private", model: "mock", usage: { inputTokens: 0, outputTokens: 0 } };
      }
      const create = fake.beta?.messages?.create ?? fake.messages?.create;
      if (!create) throw new Error("mock client has no create()");
      const r = await create(body) as { content: { type: string; text?: string; id?: string; name?: string; input?: unknown }[]; stop_reason?: string };
      const content: AiBlock[] = r.content.flatMap((b): AiBlock[] => b.type === "text" ? [{ type: "text", text: b.text ?? "" }] : b.type === "tool_use" ? [{ type: "tool_use", id: b.id ?? "t", name: b.name ?? "", input: b.input ?? {} }] : []);
      const sr = r.stop_reason;
      return { content, stopReason: sr === "tool_use" ? "tool_use" : sr === "refusal" ? "refusal" : sr === "max_tokens" ? "max_tokens" : "end_turn", provider: "private", model: "mock", usage: { inputTokens: 0, outputTokens: 0 } };
    },
  };
}
