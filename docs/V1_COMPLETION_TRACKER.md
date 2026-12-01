# Bang On OS V1.0 — completion tracker

Single tracker for the V1.0 assignment. Evidence = commands actually run in this repository. Statuses:
**Done** (implemented + verified), **Partial** (implemented, gaps listed), **Blocked** (external dependency),
**Todo**.

Baseline (commit 77bdefc, 2026-12-01): typecheck ✅, lint ✅ (0 errors), 155/155 Vitest ✅, build ✅;
Playwright blocked — demo seed left `/login` redirecting to `/setup` (fixed in Phase 1).

## Phase 1 — Authentication, onboarding, first-run setup, registration

| Item | Status | Evidence |
|---|---|---|
| Login/setup bug (demo seed → /setup redirect) | Done | `needsSetup()` now: dedicated mode and zero accounts only. 14/14 E2E (incl. 3 new onboarding) pass |
| Destructive first-run "recovery" (deleted all orgs/users) removed | Done | `tests/integration/auth.test.ts` "never deletes existing data" |
| Hosted self-service registration (any email domain), SIGNUP_MODE open/closed | Done | auth.test.ts hosted registration; E2E `auth.spec.ts` |
| Dedicated bootstrap guarded by installer SETUP_TOKEN (no global signup token) | Done | auth.test.ts setup token |
| Email verification, resend, enforcement when mail is deliverable | Done | auth.test.ts (dev mailbox) |
| Password recovery: hashed single-use 1 h tokens, session revocation, no enumeration | Done | auth.test.ts password recovery; E2E forgot-password |
| Invitations: hashed, single-use (atomic claim), revocable, superseded, emailed; existing accounts must sign in | Done | auth.test.ts (takeover + concurrency tests) |
| Organisation creation, switching, rename; ownership transfer; member removal/suspension (org-local); last-owner guard | Done | auth.test.ts membership management |
| Platform administrators separate from tenant owners; global lock is operator-only | Done | auth.test.ts; `/platform-admin`, `pnpm admin:grant` |
| Durable rate limiting (sign-up, failed sign-in, reset, invites, setup) | Done | auth.test.ts sign-up limit; login limits count failures only |
| Workspace role model (owner/creator/editor/commenter/reader/portal) replaces 11 production roles | Done | `src/lib/permissions.ts`; all tests migrated |

## Phase 2 — Remove embedded Production Suite
| Item | Status | Evidence |
|---|---|---|
| Production services, entity registry, workflow rules, S'appening importer, production templates, roles, demo data, suite redirects/navigation | Done | removed; typecheck/lint/tests green |
| Legacy tables archived to `legacy_production` schema (no data deleted) | Done | migration 0016 |
| Package/env identity renamed to Bang On OS | Partial | package.json, .env.example, CLAUDE.md done; README/docs rewrite pending |

## Phase 3 — Permission bypasses, tenant isolation, automation execution
| Item | Status | Evidence |
|---|---|---|
| Automation snapshots no longer read as `owner`: runs use the creator's live base role | Done | automation-reliability.test.ts "never reads fields hidden…" |
| Automated record creation obeys table/field permissions (removed `skipPermission`) | Done | "created records obey table create permissions" |
| Identity revalidated every run (removed/suspended/demoted owners → `blocked`) | Done | "revalidates the owner at run time" |
| Saving an automation transfers run identity to the saver (no borrowing an owner's rights) | Done | "saving someone else's automation…" |
| Versioned definitions with history + restore-as-new-version | Done | migration 0017; same test |
| Atomic run claiming, lease recovery, per-step checkpoints, permanent vs transient failures | Done | "concurrent workers run once", "retries from its checkpoint" |
| Outbox retry/backoff/dead-letter; failures never reported as success | Done | "persistent failures back off and dead-letter" |
| Webhook replay protection (Idempotency-Key / X-Delivery-Id), payload cap | Done | "webhook deliveries with the same Idempotency-Key" |
| Timezone/DST-correct schedules (org or per-schedule IANA zone) | Done | "daily schedules use the local hour, across daylight-saving" |
| Wait steps: lease recovery, retries with backoff, identity revalidation | Done | code review; covered indirectly |
| Hostile two-organisation tests across bases, tables, fields, views, records, comments, search, links, automations, interfaces, agents, approvals, syncs, members, apps, API tokens | Done | tenant-isolation.test.ts (6 tests, ~70 hostile calls) |
| Tokens: live creator identity, role ceiling (workspace + base), base allow-list, expiry, revocation | Done | tenant-isolation.test.ts API tokens; `src/server/auth/tokens.ts` |
| SSRF: connect-time IP validation (anti-rebinding), redirect re-validation, credential stripping, size/time caps | Done | tests/unit/safe-fetch.test.ts; used by sync, approvals (webhooks), SSO |

Test count after Phase 3: 141 Vitest (baseline 155 − 48 production-only tests removed with the suite + 34 new).

## Phase 4 — Subscription-first AI and MCP connectivity
Provider policy checked 2026-12-01 (press coverage + forum posts; primary docs to be re-checked before launch):
OpenAI "Sign in with ChatGPT" lets Plus/Pro users spend plan allowance in third-party apps, with hosted commercial
use subject to OpenAI approval. Anthropic prohibits consumer Claude subscription OAuth in third-party apps.
Google offers no sanctioned third-party use of consumer Gemini plans. Grok: no programme found (unverified).

| Item | Status | Evidence |
|---|---|---|
| Provider-neutral AI contract (`src/server/ai/types.ts`) and router; all features ported (fields, analyse, research, filters, base builder, planner, assistant, agents, automations, briefings) | Done | ai-router.test.ts (9); typecheck; Anthropic SDK dependency removed |
| Adapters: ChatGPT plan (Responses API), private OpenAI-compatible model, optional Claude/OpenAI/Gemini/xAI API keys | Done | mock-only adapter tests |
| Metered APIs disabled by default (operator `ENABLE_METERED_AI` + owner opt-in) | Done | "metered API keys are disabled by default" |
| Never silently switch to a paid API | Done | "never silently fails over…" |
| Capability detection, connection test, routing, usage log, monthly budget, cancellation (AbortSignal), bounded retries | Done | ai-router.test.ts; Settings → AI & external clients |
| Honest statuses for Claude/Gemini/Grok subscriptions (not usable by third-party apps → MCP) | Done | "honest provider statuses" |
| Sign in with ChatGPT | Blocked (external) | Implemented (PKCE, refresh, revocation, encrypted tokens; mock-tested). Needs OpenAI-issued `OPENAI_SIWC_CLIENT_ID` and OpenAI approval for hosted commercial use |
| MCP server (Streamable HTTP JSON-RPC) with 12 tools over the permission-checked service layer | Done | mcp.test.ts |
| MCP auth: scoped, role-capped, expiring bearer tokens + OAuth 2.1 (DCR, PKCE S256, rotating refresh with reuse detection, revocation, RFC 8414/9728 metadata, consent screen) | Done | mcp.test.ts OAuth tests |
| Deletions and schema changes from MCP are approvals; machine credentials can never approve | Done | mcp.test.ts; approvals.ts |
| Real external-client connectivity (Claude.ai / ChatGPT connector against the deployed server) | Todo | requires deployment + a live client session |

## Phase 5a — Database Studio
| Item | Status | Evidence |
|---|---|---|
| Grid editing, keyboard nav, multi-cell selection, copy/paste, fill-down, undo/redo, duplication | Done (pre-existing) | grid.tsx; E2E platform.spec |
| 7 views, personal/collaborative views, persistent sort/group/filter | Done (pre-existing) | E2E ux.spec |
| Nested filter groups (UI + in-memory + SQL fast path + large-table aggregates) | Done | database-studio.test.ts |
| Constraints: required, unique (race-safe), validation rules (min/max/length/pattern/message), defaults; refuse enabling over violating data | Done | database-studio.test.ts; field dialog "Rules" |
| Record-level access policies (own / own-or-assigned, threshold role) + explicit sharing (reader/editor) across views, search, SQL path, links, lookups/rollups/counts, API, comments, history, attachments | Done | database-studio.test.ts (4 policy tests) |
| Recycle bin (list + restore, policy-aware) | Done | database-studio.test.ts; table menu → Recycle bin |
| Formula circular-reference detection, safe type conversion preview | Done (pre-existing) | schema.ts validateComputed / previewFieldChange |
| `searchTitles` (link picker) now checks base access | Done (security fix) | query.ts |
| Cross-base relationships and governed shared datasets | Todo | — |

## Phase 5b — AI System Architect
| Item | Status | Evidence |
|---|---|---|
| Plan from natural language with review/revise/approve (pre-existing planner, now provider-neutral) | Done | apps.test.ts planner |
| Recoverable creation: journalled runs, compensation on failure, crash recovery from the job runner (no orphaned bases/apps) | Done | architect.test.ts (2) |
| Deep validation of every binding (tables, fields, pages, automations, portal scope) | Done | `bindingProblems`; architect.test.ts |
| Inspect existing systems + deterministic repair patches | Done | architect.test.ts inspection |
| Incremental typed patches: validate → preview impact → apply (schema + draft, automations OFF) → undo on failure → rollback | Done | architect.test.ts (3) |
| AI proposes patches for existing systems (asks questions, one repair round) | Done (mock-only AI) | architect.test.ts |
| Acceptance scenarios executed after create/patch (components load, bindings resolve, automations validate on samples) | Done | `runAcceptance`; tests assert all pass |
| External AI (MCP) proposes app changes → creator approval → applied | Done | architect.test.ts MCP |
| Builder UI: AI changes panel (describe/review/apply/acceptance), inspect & repair, history with rollback | Done | builder → "AI changes" |
| Requirements from documents/spreadsheets as planner input | Partial | CSV/Excel import builds tables; planner takes text only |

## Phases 5c–9
Tracked below as they start.
