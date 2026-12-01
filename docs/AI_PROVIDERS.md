# AI providers

Bang On OS is provider-neutral and **subscription-first**. No metered API key is ever compulsory, and the
router never silently switches to a paid API. All AI features use one router (`src/server/ai/router.ts`):
AI fields, analysis, natural-language filters, the base builder and system planner, the architect, the
assistant, agents and workforce tasks, and automation AI steps.

> **Provider-policy statements on this page are to be re-verified against official provider
> documentation before release.** They reflect the policy notes recorded in the completion tracker
> (checked 2026-12-01 from press coverage and forum posts, not primary documentation) and the statuses
> the code reports. They have not been verified against primary sources for this document.

## Provider matrix

| Provider (id) | Kind | How it is enabled | Status shown when unavailable | Notes |
|---|---|---|---|---|
| ChatGPT plan, via Sign in with ChatGPT (`chatgpt`) | Subscription | Operator sets `OPENAI_SIWC_CLIENT_ID` (OpenAI-issued) and `SECRET_ENCRYPTION_KEY`. Each person connects their own plan in Settings → AI & external clients. | "needs an OpenAI-issued client ID…", "Connect your ChatGPT plan…", or private-only | Uses the person's own Plus/Pro allowance within the per-app limit they set in ChatGPT. **External dependency:** needs an OpenAI-issued client registration, and hosted commercial use needs OpenAI's approval of the installation. Tracker status: *Blocked (external)*. It is implemented with PKCE, refresh, revocation and encrypted tokens, but only mock-tested. |
| Private model (`private`) | Customer-hosted | `LOCAL_AI_BASE_URL` (any OpenAI-compatible endpoint, such as Ollama, vLLM or LM Studio), `LOCAL_AI_MODEL`, optional `LOCAL_AI_API_KEY`, `LOCAL_AI_SMALL_MODEL` | "No private model server is configured" | Nothing leaves your network. Supports tools, JSON and vision. No PDF input or web search. Use a model with tool calling. |
| Claude API (`anthropic_api`) | Metered (optional) | `ANTHROPIC_API_KEY`, plus operator enablement and owner opt-in (below). Optional `ANTHROPIC_MODEL`, `ANTHROPIC_SMALL_MODEL`. | Disabled, key missing, or owner has not opted in | Billed per token by Anthropic. Supports web search. |
| OpenAI API (`openai_api`) | Metered (optional) | `OPENAI_API_KEY` (+ enablement and opt-in). Optional `OPENAI_MODEL`, `OPENAI_SMALL_MODEL`. | as above | Billed per token by OpenAI. |
| Gemini API (`gemini_api`) | Metered (optional) | `GEMINI_API_KEY` (+ enablement and opt-in). Optional `GEMINI_MODEL`, `GEMINI_SMALL_MODEL`. | as above | Billed per token by Google. OpenAI-compatible endpoint, no PDF input. |
| Grok / xAI API (`xai_api`) | Metered (optional) | `XAI_API_KEY` (+ enablement and opt-in). Optional `XAI_MODEL`, `XAI_SMALL_MODEL`. | as above | Billed per token by xAI. No PDF input. |
| Claude subscription (Free/Pro/Max) | External agent | Not usable as a provider | "Anthropic doesn't allow third-party apps to use Claude … subscriptions. Connect Claude … over MCP instead." | Connect Claude's own apps to the Bang On OS MCP server. |
| Gemini subscription (Google AI Pro/Ultra) | External agent | Not usable as a provider | "Google offers no sanctioned way for third-party apps to use consumer Gemini plans…" | Use an MCP-capable Gemini client, or a Gemini API key. |
| Grok subscription | External agent | Not usable as a provider | "No official programme lets third-party apps use Grok consumer plans (not verified as of Dec 2026)…" | Use an xAI API key or an MCP-capable client. |

Default model names are set in `router.ts` and can be overridden with the environment variables above.

## Metered APIs: two switches

A metered provider is used only when **both** of these are true:

1. **Operator enablement:** `ENABLE_METERED_AI=true`. The legacy setting `AI_PROVIDER=anthropic`, which
   `install.sh` option 2 writes, also counts.
2. **Owner opt-in:** an organisation owner ticks "Allow pay-per-use" in Settings → AI & external clients.

`AI_PROVIDER=local` disables both metered providers and the ChatGPT plan. `AI_PROVIDER=off`, or an owner
switching AI off, disables everything.

## Routing and failover

- The default order is ChatGPT plan → private model → Claude API → OpenAI API → Gemini API → xAI API.
  The organisation settings can store a custom order. The settings page does not yet offer a control for it.
- Providers that lack a capability the request needs (tools, JSON, vision, PDF, web search) are skipped.
- A transient error gets one retry before the router tries the next provider. The router never moves from a
  subscription or private provider to a metered one unless the owner has opted in.
- An optional monthly budget of successful calls applies per organisation. Every call, including failed
  ones, is recorded in `ai_usage` and summarised for owners.
- Owners can run a connection test per provider.

## MCP is not background inference

Connecting an external AI client over MCP ([`MCP.md`](MCP.md)) lets the customer's own AI client
(for example Claude, ChatGPT or a Gemini client) do the reasoning **under the customer's own plan, inside
that client**, using Bang On OS tools. It does **not** give Bang On OS subscription-backed background
inference. Server-side features such as AI fields, automation AI steps and agent workforce tasks still need
one of the router providers above: a connected ChatGPT plan, a private model, or opted-in metered keys.

## Verification status

The router tests (`tests/integration/ai-router.test.ts`) and adapter tests use mock adapters. No live
provider call is recorded as verified in the tracker. Live external-client connectivity over MCP is listed as
*Todo* there.
