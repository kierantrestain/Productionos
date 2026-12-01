# Architecture

This document describes Bang On OS as implemented in this repository. Verification status for each area
is recorded in [`V1_COMPLETION_TRACKER.md`](V1_COMPLETION_TRACKER.md).

## 1. Shape of the system

```
Browser ─► Next.js App Router (server components + server actions) ─► service layer (src/server/**) ─► PostgreSQL
                │                                                          │                          ▲
                ├─ /api/v2/*           REST (pat_ tokens)                  ├─► object storage          │ outbox (same txn)
                ├─ /api/mcp            MCP (mcp_ / OAuth tokens)           ├─► AI router ─► adapters   │
                ├─ /oauth/authorize, /api/oauth/*, /.well-known/*          └─► safe-fetch (outbound)   │
                ├─ /api/hooks/[token]  inbound automation webhooks                                     │
                ├─ /api/jobs/run       job runner (Bearer CRON_SECRET) ────────────────────────────────┘
                └─ /api/health
```

- **One permission-checked service layer.** UI server actions, REST v2, MCP tools, automations and agents
  all call the same services in `src/server/**`. Services take an explicit `Ctx`: organisation, user, live
  role, any token role cap and base scope, and the channel (`session`, `api_token` or `mcp_token`).
- **Generic platform, no domain code.** Every business system is a configuration of bases, apps and
  automations. Templates (`src/server/apps/templates.ts`, `system-templates.ts`) are name-based specs
  resolved by one generic path.
- **Legacy data.** Migration `0016_bang_on_os_core.sql` moved the embedded Production Suite tables into
  the `legacy_production` schema with data, constraints and indexes intact. Application code must not use
  that schema.

Migrations `0016`–`0023` are the V1 additions. They cover core identity and archiving, automation reliability and
versions, AI usage, MCP OAuth, record policies, architect runs, app packages and the agent workforce.

## 2. Tenancy and security model

| Concern | Implementation |
|---|---|
| Tenancy | Every tenant row carries `org_id`, and services scope every query to the caller's organisation. Inaccessible bases and records are reported as *not found*, so their existence is not leaked. Hostile two-organisation tests: `tests/integration/tenant-isolation.test.ts`. |
| Workspace roles | `src/lib/permissions.ts`. `owner` (members, security, connectors, audit, every base), `creator` (builds bases, apps, automations, agents, templates; manages tokens), `editor` (edits records), `commenter` and `reader` (free seats), and `portal` (external client: only published portal apps, scoped to their own records). Anything not granted is denied. |
| Platform administrator | `users.is_platform_admin`. An installation operator, not a workspace role, and never implied by one. Sees installation health and can lock accounts globally. Has no tenant record access through this flag. Granted with `pnpm admin:grant`. The first owner created at `/setup` is also made platform administrator. |
| Base, table, field permissions | Effective base role = explicit base membership (`none` = deny), otherwise the workspace role for workspace-visible bases. Private bases admit only members and workspace owners. Table, field and view permissions apply on top (`src/server/platform/access.ts`). |
| Record-level policies | Per table, people below a threshold role (default `creator`) see only `own` records, or `own_or_assigned` records (via a person field), plus records explicitly shared with them (`record_shares`, reader or editor). Enforced in views, the SQL fast path, search, links, lookups, rollups, counts, the API, comments, history and attachments. Aggregates cover visible rows only (`record-policy.ts`, migration `0020`). |
| Tenant administration | Owners suspend or remove memberships in their own organisation only. Every organisation keeps at least one owner. Global account locks are a platform-administrator action (`src/server/auth/account.ts`). |
| Sessions | Random token, of which only the SHA-256 is stored. httpOnly cookie, 14-day lifetime. A password reset revokes existing sessions (`sessions.ts`, `account.ts`). Passwords use scrypt. |
| Registration | `SIGNUP_MODE=open` (hosted self-service, the default on Vercel) or `closed` (invitation only, the default elsewhere). A dedicated install creates its first owner once at `/setup`. In production this requires `SETUP_TOKEN`. Verification, reset and invitation tokens are hashed, expiring and single-use. Durable rate limits apply to sign-up, failed sign-in, reset, invites and setup. |
| Tokens | `pat_` (REST) and `mcp_` / `mcpo_` / `mcpr_` (MCP and OAuth). A token is never an independent principal. It acts as its creator's **live** identity, re-resolved on every request, capped by a role ceiling (`max_role`, applied to the workspace and every base role), limited by scopes, an optional base allow-list, expiry and revocation. Removing or demoting the creator narrows or disables their tokens immediately. Portal accounts cannot use tokens (`src/server/auth/tokens.ts`). |
| Approvals | Agents never write directly. Automations never call external URLs directly. MCP deletions, schema changes and app changes are filed as approvals. Approvals must be decided by a signed-in person: tokens, automations and agents can never approve. On approval the action runs with the **approver's** permissions. Publishing under the owner-approval policy needs an owner other than the requester (`src/server/platform/approvals.ts`). |
| Audit | `audit_events` is append-only, enforced by a database trigger (migration `0001`). Secrets and hashes are never written to audit payloads. Sensitive actions (tokens, OAuth consent, MCP writes, setup, membership changes) are audited. |
| Secrets | Stored credentials (sync tokens, SSO secrets, ChatGPT tokens) are encrypted with `SECRET_ENCRYPTION_KEY`. Without the key, storing them is refused; they are never stored in plaintext. |
| Outbound HTTP | `src/server/net/safe-fetch.ts`: https only, IP validated at connect time (anti-DNS-rebinding), private, loopback, link-local, CGNAT and metadata ranges refused, redirects re-validated per hop, credentials never cross hosts, time and size caps. |
| Files | Per-file authorisation on download. Storage via `STORAGE_PROVIDER` (`s3`, `db` or `local` for development). |

## 3. AI router

All AI calls go through `src/server/ai/router.ts`, which has a provider-neutral contract in `types.ts`.
Adapters live in `src/server/ai/adapters/`: `chatgpt.ts`, `openai-compat.ts` (private model, OpenAI, Gemini
and xAI) and `anthropic.ts`.

- **Default order:** ChatGPT plan → private model → metered APIs (Claude, OpenAI, Gemini, xAI). An owner can
  turn AI off or set a monthly budget of successful calls (Settings → AI & external clients). The
  organisation settings can also store a custom order, but no UI control for it exists yet.
- **Metered APIs are off by default.** They need both operator enablement (`ENABLE_METERED_AI=true`, or the
  legacy `AI_PROVIDER=anthropic`) **and** the organisation owner's opt-in (`allowMetered`).
- **No silent paid failover.** If a subscription or private provider fails, the router will not move on to
  a metered provider unless the owner has opted in.
- `AI_PROVIDER=off` disables AI. `AI_PROVIDER=local` restricts the installation to the private model.
- Requests are routed by capability (tools, JSON, vision, PDF, web search). Transient faults get one retry,
  and calls can be cancelled through `AbortSignal`. Every call, successful or not, is logged to `ai_usage`
  (migration `0018`).
- Claude, Gemini and Grok consumer subscriptions are shown honestly as not usable by third-party apps, with
  MCP offered instead. Details: [`AI_PROVIDERS.md`](AI_PROVIDERS.md).

## 4. MCP and OAuth

`/api/mcp` is a Model Context Protocol server: Streamable HTTP transport, JSON responses, POST only, JSON-RPC
batches of up to 20 messages, 1 MB request cap, and 600 requests per minute per token. Clients authenticate
with an `mcp_` token or an OAuth 2.1 access token (`mcpo_`). The OAuth server offers dynamic client
registration, PKCE S256, public clients only, rotating refresh tokens with reuse detection, revocation, and
RFC 8414 / RFC 9728 metadata, with a consent screen where the person picks the role ceiling, bases and scopes.
Tools run through the same service layer. Deletions, schema changes and app changes become approvals. Tool
results are labelled as untrusted customer data. MCP lets a customer's own AI client do the reasoning under
their own plan. It does **not** give Bang On OS subscription-backed background inference. See [`MCP.md`](MCP.md).

## 5. Automation engine

Code: `src/server/platform/automations.ts` and `src/server/workflows/engine.ts`. Tests:
`automation-reliability.test.ts` and `automation-studio.test.ts`.

- **Transactional outbox.** Business writes and their events commit together. Workers claim events with
  `FOR UPDATE SKIP LOCKED` under a 2-minute lease. Transient failures back off exponentially (30 s up to
  1 h) and dead-letter after the maximum number of attempts. Failures are recorded and surfaced, never
  reported as success.
- **Runs.** Each run has a unique idempotency key and is claimed atomically (insert-or-reclaim). Crashed
  runs are reclaimed after a 10-minute lease. Every side-effecting step records a checkpoint, so a retry
  skips completed steps. Loops, parallel branches and sub-workflows each have their own checkpoint namespace.
  Permission and validation errors fail permanently.
- **Identity.** A run acts as the automation's creator, re-resolved at run time with their live base role.
  If the creator is removed, suspended or no longer a creator, the run is `blocked`. Saving someone
  else's automation transfers the run identity to the saver.
- **Versions.** Definitions are versioned (`automation_versions`, migration `0017`), and a previous version
  can be restored as a new one.
- **Schedules.** Hourly, daily or weekly schedules run in local time (per-schedule IANA zone or the
  organisation's zone) and stay correct across daylight-saving changes.
- **Safety.** Outbound webhook steps are filed as approvals. Inbound webhooks support replay protection
  (`Idempotency-Key` / `X-Delivery-Id`) and a payload cap. Chain depth is limited. Imports and syncs never
  trigger automations. Generated and imported automations are created switched off. Sub-workflow calls have
  cycle and depth protection.
- **Job runner.** `POST /api/jobs/run` (Bearer `CRON_SECRET`, or legacy `JOB_SECRET`) drains the outbox and runs due syncs,
  scheduled automations, waits, agent schedules and tasks, and architect-run recovery. It returns HTTP 500
  if any part errored.

## 6. Agents and the AI workforce

- **In-base agents** (`src/server/platform/agents.ts`) read records with the chatting user's permissions
  and propose writes (create, update, comment) into the approval queue. They make no external sends.
- **Workforce** (`src/server/agents/workforce.ts`, migration `0023`, page `/workforce`). Agent tasks can be
  manual, scheduled (local time, once per period) or event-triggered (the automation step "assign agent task"),
  with priorities and dependencies. A task runs as the assigner's live identity, capped by the agent's ceiling
  (reader to creator). Agents only read and propose, and cannot change their own configuration, ceiling or
  knowledge status. Tasks are claimed atomically with a lease (one running task per agent), checkpoint each
  model step, and support cancellation, dependency cascades and up to 3 retries. Daily step budgets and the
  organisation's AI budget pause tasks rather than failing them. Handoffs go one level deep with no cycles.
  Knowledge (facts and corrections from people; strategies that need creator approval) is versioned, capped,
  and retired when reviewed outcomes regress. The workspace assistant is read-only across the bases a person
  can access. Tests use a mock model (`agent-workforce.test.ts`).

## 7. AI System Architect

`src/server/apps/architect.ts` (migration `0021`, `architect_runs`).

- **Recoverable creation.** Every step of a system-creation run is journalled. On failure, or when the
  job runner detects a stale run, the journal is replayed backwards to archive what was created, so no
  orphaned bases, automations or apps remain.
- **Validation and acceptance.** Every binding (tables, fields, pages, automations, portal scope) is
  validated. After creation and after each patch, acceptance checks confirm that components load, bindings
  resolve and automations validate on sample records.
- **Incremental patches.** Typed operations (add table or field, rename field, set field rules, add page,
  component or automation) are validated against the live structure, previewed, applied to the schema and the
  app *draft*, undone on failure and can be rolled back later. Patches never delete data. Generated
  automations are created off. The AI can propose patches, and MCP clients can propose them for a creator to
  approve. The inspect and repair features produce deterministic repair patches.
- **Editable blueprint** (`src/server/apps/ai-plan.ts`, `src/components/platform/blueprint-editor.tsx`). Before
  anything is built, the plan is shown as a blueprint you can edit:
  - tables and fields (type, options, formulas, rollups);
  - relationships, with a diagram;
  - forms (questions, and who can submit);
  - app pages and blocks;
  - automations, which are always created off;
  - per-table permissions (minimum role to create, edit and delete; "own records only" visibility).

  Renaming a table or field updates every reference to it. Every edit is re-validated on the server
  (`reviewPlan`), and building stays disabled while problems remain. A blank blueprint works without any AI
  connection. Building goes through the same journalled `createSystem` path. Tests:
  `tests/integration/blueprint.test.ts`.

## 8. Packages, templates and release channels

`src/server/apps/packages.ts` (migration `0022`). A package is plain JSON: base structure, app config and
automations, with every internal id tokenised. Import creates fresh ids, so packages move between
organisations and between hosted and dedicated installations. Packages never include records (unless the
exporter opts into a capped sample), secrets, credentials, members, comments or history. Imported automations
are off, and import runs as a journalled architect run. Any system can be saved as a versioned organisation
template. Apps support a staging channel (`?env=staging`), config diffs, and a policy where only owners publish
directly. Creators' publish requests become approvals decided by an owner other than the requester.

## 9. Integrations

- **REST API v2.** See [`API.md`](API.md).
- **OIDC SSO** per organisation (`src/server/auth/sso.ts`): PKCE, state and nonce, ID tokens verified
  against JWKS, just-in-time provisioning with a least-privilege role, and owner password break-glass.
- **Syncs.** One-way sync from a CSV URL, or from Airtable with an encrypted personal access token using read-only GET
  requests (`sync.ts`). Upserts are keyed by source. Missing rows are reported, never deleted.
- **Composio** (`src/server/integrations/composio.ts`) is optional. Without `COMPOSIO_API_KEY` it reports
  "not configured".
- **Mail.** The Resend adapter is disabled unless `MAIL_PROVIDER`, `MAIL_API_KEY` and `ENABLE_REAL_EMAIL=true`
  are all set.
