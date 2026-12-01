/**
 * Provider-neutral AI contract. Every AI feature (fields, filters, planner, assistant, agents,
 * automations, briefings) speaks this format; adapters translate it for each provider.
 */
export type AiTextBlock = { type: "text"; text: string };
export type AiImageBlock = { type: "image"; mediaType: string; data: string };
export type AiDocumentBlock = { type: "document"; mediaType: "application/pdf"; data: string; title?: string };
export type AiToolUseBlock = { type: "tool_use"; id: string; name: string; input: unknown };
export type AiToolResultBlock = { type: "tool_result"; toolUseId: string; content: string; isError?: boolean };
export type AiBlock = AiTextBlock | AiImageBlock | AiDocumentBlock | AiToolUseBlock | AiToolResultBlock;
export type AiMessage = { role: "user" | "assistant"; content: string | AiBlock[] };
export type AiTool = { name: string; description: string; inputSchema: Record<string, unknown> };

export type AiPurpose = "field" | "filter" | "planner" | "builder" | "assistant" | "agent" | "automation" | "briefing" | "test";

export interface AiRequest {
  purpose: AiPurpose;
  system?: string;
  messages: AiMessage[];
  tools?: AiTool[];
  /** Ask for JSON matching this JSON Schema (validated by the caller). */
  json?: { name: string; schema: Record<string, unknown> };
  /** Let the provider search the web (only where the provider supports it server-side). */
  webSearch?: boolean;
  maxTokens?: number;
  /** "small" prefers a cheaper/faster model where the provider offers one. */
  size?: "small" | "standard";
}

export type AiStopReason = "end_turn" | "tool_use" | "max_tokens" | "refusal" | "pause" | "error";
export interface AiResponse {
  content: AiBlock[];
  stopReason: AiStopReason;
  provider: ProviderId;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
}

export type ProviderId = "chatgpt" | "private" | "anthropic_api" | "openai_api" | "gemini_api" | "xai_api" | "claude_subscription" | "gemini_subscription" | "grok_subscription";

/** How a provider is paid for / authorised. */
export type ProviderKind =
  | "subscription"   // the person's own consumer plan, through the provider's official third-party programme
  | "private"        // a model the customer hosts (no data leaves their network)
  | "metered_api"    // pay-per-token API key — optional, disabled by default
  | "external_agent"; // no in-app inference; the customer's own AI client connects to Bang On OS over MCP

export interface ProviderCapabilities { tools: boolean; json: boolean; vision: boolean; pdf: boolean; webSearch: boolean; background: boolean }

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  kind: ProviderKind;
  available: boolean;
  /** Why it isn't available (missing approval/credential, disabled by policy, …). */
  reason?: string;
  capabilities: ProviderCapabilities;
  /** Short, factual note on provider policy (shown in settings). */
  policy: string;
}

export interface AiCallContext { orgId: string; userId: string; signal?: AbortSignal }

export interface AiAdapter {
  id: ProviderId;
  complete(req: AiRequest, call: AiCallContext): Promise<AiResponse>;
}

export class AiProviderError extends Error {
  constructor(message: string, public retryable: boolean, public status?: number) { super(message); }
}

export const textOf = (r: Pick<AiResponse, "content">) => r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
