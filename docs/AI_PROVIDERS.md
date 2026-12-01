# AI providers

Bang On OS is provider-neutral and **subscription-first**. No metered API key is ever compulsory, and the
router never silently switches to a paid API. All AI features use one router (`src/server/ai/router.ts`):
AI fields, analysis, natural-language filters, the base builder and system planner, the architect, the
assistant, agents and workforce tasks, and automation AI steps.

> **Provider policy re-checked against official provider documentation on 2026-12-01** (sources below).
> Policies change; re-check before relying on them commercially.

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
| Grok subscription | External agent | Not usable as a provider | "xAI lets SuperGrok / X Premium plans sign in only to specific partner tools…" | xAI documents subscription sign-in for named partner tools (OpenCode, Kilo Code, OpenClaw). There is no open programme; using it here would need an xAI partnership. Use an xAI API key or an MCP-capable client. |

Default model names are set in `router.ts` and can be overridden with the environment variables above.

## Official sources (checked 2026-12-01)

| Provider | What the official documentation says | Consequence for Bang On OS |
|---|---|---|
| OpenAI | Sign in with ChatGPT offers website sign-in, a ChatGPT plugin path (limited trial for selected commercial partners) and **ChatGPT plan usage for "open-source partners and selected private clients"** with scopes `offline_access resource.invoke chatgpt.tokens.use.direct`. Users choose separately whether an app may use their plan. ([developers.openai.com/siwc](https://developers.openai.com/siwc/llms-full.txt), [help.openai.com](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)) | Implemented. Self-hosted open-source deployments can register as open-source partners; the hosted commercial service needs OpenAI to accept it as a selected private client. **External dependency.** |
| Anthropic | "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products"; developers must not route requests through Free/Pro/Max/Ultra credentials on behalf of users. Alternatives: API keys, or **linked billing** (customers link their own Claude Console organisation). ([Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview), [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance), [linked billing](https://platform.claude.com/docs/en/manage-claude/oauth-apps/organization-billing-connections)) | Claude subscriptions are not a provider. Claude apps connect over MCP. The optional Claude API stays metered and off by default. |
| Google | Accessing Gemini CLI / Antigravity backends through third-party software is a terms violation; the supported route is a Google AI Studio or Vertex AI API key. ([Gemini CLI terms](https://geminicli.com/docs/resources/tos-privacy/), [FAQ](https://geminicli.com/docs/resources/faq/)) | Gemini subscriptions are not a provider. The optional Gemini API stays metered and off by default. |
| xAI | SuperGrok / X Premium sign-in is offered inside named partner tools; API billing is separate from Grok subscriptions. ([OpenCode](https://x.ai/news/grok-opencode), [API accounts FAQ](https://docs.x.ai/developers/faq/accounts)) | Not available to Bang On OS without an xAI partnership. |

MCP lets Claude, ChatGPT and other clients **use Bang On OS as a tool inside their own apps**, under their own
plans. It does **not** give Bang On OS background inference: scheduled agents and automations need the ChatGPT
plan connection, a private model, or an opted-in metered API.

## The AI Connections screen (Settings → AI Connections)
Each provider card keeps three lanes apart: **use Bang On OS inside the provider's own app** (MCP, with
copyable setup for Claude.ai/Desktop, Claude Code, ChatGPT, Gemini CLI, Cursor and others, plus a server
check), **let Bang On OS call the provider directly** (the ChatGPT plan when OpenAI approves the installation,
otherwise an optional pay-per-use key), and a **private model** you host. The top shows which connection runs
background AI (AI fields, automations, agents), or that they're waiting.

- **Organisation keys**: owners can paste their own API key. It's checked by listing models (nothing is
  billed), stored encrypted (needs `SECRET_ENCRYPTION_KEY`), shown only by its last 4 characters, and used
  only when the owner also allows pay-per-use. Operators can turn this off with `DISABLE_ORG_API_KEYS=true`.
- **Routing**: owners order the connections; Bang On OS skips any that can't do a job (e.g. PDFs).
- **External task execution**: when no direct connection is available, agent tasks wait. A person can take a
  task from Claude, ChatGPT or another MCP client (`claim_agent_task`), work with the read tools (changes become
  approvals) and submit the result (`submit_agent_task_result`), which arrives for human review. Claims expire
  after 30 minutes and go back to the queue, so work can continue with any authorised provider.

## Metered APIs: two switches

A metered provider is used only when **both** of these are true:

1. **A key:** the organisation's own key (added by an owner), or the operator's key when the operator set
   `ENABLE_METERED_AI=true`. The legacy setting `AI_PROVIDER=anthropic`, which
   `install.sh` option 2 writes, also counts.
2. **Owner opt-in:** an organisation owner ticks "Allow pay-per-use" in Settings → AI Connections.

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
