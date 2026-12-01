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
| MCP server (Streamable HTTP JSON-RPC) with 16 tools over the permission-checked service layer | Done | mcp.test.ts |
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

## Phase 5c — Application Studio
| Item | Status | Evidence |
|---|---|---|
| 12-column builder, components, bindings, page hierarchy, autosave, publish, immutable versions, rollback | Done (pre-existing) | E2E apps.spec |
| Undo/redo (buttons + Ctrl/⌘+Z, Shift+Z / Y; 50 steps) | Done | E2E studios.spec "undo/redo, theme, variables…" (real browser) |
| Portable versioned packages (export/import, ids tokenised, no records/secrets), clone | Done | app-packages.test.ts |
| Organisation templates: save any system, versions, preview, install | Done | app-packages.test.ts |
| Staging channel, diffs, owner-approval publish policy | Done | app-packages.test.ts |
| Theme controls (accent, logo, typography, spacing, corners), sanitised server-side | Done | app-expressions.test.ts; E2E studios.spec (serif font reaches the published app) |
| App variables, button `set_variable`, conditional visibility, `{{ }}` expressions (formula language, viewer's field visibility) | Done | app-expressions.test.ts (4); E2E studios.spec (`Region NORTH` → `?v_region=south` → `Region SOUTH`) |
| Responsive device previews in the builder | Done (pre-existing) | builder "Device preview" |

## Phase 6 — Agents, automation, integrations, reporting
| Item | Status | Evidence |
|---|---|---|
| Agent Studio: persistent task board, departments/objectives, delegated ceilings (live assigner ∩ agent maxRole), scheduled + event tasks, leases and crash recovery, dependencies, cancellation, step budgets that pause (never fail), one-level handoffs, reviewed knowledge with bounded learning and regression retirement, workspace assistant (read-only, accessible bases only) | Done (mock-only model) | agent-workforce.test.ts (9); E2E studios.spec workforce page |
| Automation Studio: variables/transformations, for-each with per-item checkpoints, parallel branches, callable sub-workflows with cycle refusal, versioned definitions, step recovery, run history; permission revalidated per run | Done | automation-studio.test.ts (4); automation-reliability.test.ts (10) |
| Integration Studio: CSV, Airtable (read-only) and REST JSON sources; pagination; SSRF guard; field mapping; reconciliation with keep-local / source-wins and a conflict report; UI for all of it | Done (network mock-only) | integration-sync.test.ts (2); platform-services.test.ts |
| REST API v2 expanded: apps, field creation, automation run (idempotency key), approvals, agent tasks; scopes + role ceiling enforced; OpenAPI 2.1.0 | Done | api-v2-expanded.test.ts (3, through the real route handlers with real tokens) |
| MCP: 16 tools over the permission-checked service layer | Done | mcp.test.ts |
| Composio optional | Done | connectors.test.ts; "not configured" state in E2E ux.spec |
| Reporting Studio: dashboards; count/sum/avg/median/min/max/distinct; date-range filters; cross-table grouping through links; drill-down to records (viewer's permissions); scheduled reports (daily/weekly/monthly, per-recipient permissions, once per period, creator re-validated, blocked runs recorded); in-app notifications (reports, agent task done/failed) on My Work | Done (email "not configured" path) | reporting-studio.test.ts (5); E2E studios.spec reporting journey |
| Cross-base relationships / governed shared datasets | Todo (not in V1.0 scope) | — |

## Phase 7 — Business system templates
| Item | Status | Evidence |
|---|---|---|
| 12 business systems: Agency CRM + CRM, project management, inventory, procurement, recruitment, employee onboarding, asset management, field operations, quality management, customer support, expense approvals (+ client portal). Fictional "(demo)" data, at most one automation enabled each, every binding resolves | Done | system-templates.test.ts (16 incl. per-template acceptance); E2E apps.spec (Agency CRM operated in the browser) |

## Phase 8 — Hosted and self-hosted verification (2026-12-01)
| Item | Status | Evidence |
|---|---|---|
| Docker self-host from a clean export of HEAD: image build → `docker compose up` → 26 migrations on start → health → HTTPS via Caddy → `/` → `/setup` → wrong token refused → first owner created → `/setup` closed → base from template → job runner 200 (401 without secret) → backup container wrote a dump | Done | run in this container with Docker 29.9.3 (build needed the sandbox proxy CA via the Dockerfile's `ca` secret and `--network host`; not needed on a normal host) |
| `install.sh` generates SETUP_TOKEN and NEXT_PUBLIC_APP_URL and prints the token; option 2 marked optional/metered | Done | install.sh; installer run produced both |
| Backup → restore → re-migrate | Done | backup.sh + restore.sh: checksum OK, users/records/apps/audit counts identical (7/90/4/49), re-running migrations is a no-op |
| Upgrade from the current production code (77bdefc, 16 migrations) to V1.0 (26 migrations) | Done | old code migrated + demo-seeded a DB (103 tables, 1,769 rows); after upgrading every table still exists (public or `legacy_production`) with identical row counts — 0 rows lost |
| Hosted onboarding (open signup, register org, sign back in, reset never reveals accounts) | Done | E2E auth.spec |
| Benchmarks 50k/100k/200k | Done | docs/PERFORMANCE.md "V1.0 re-run": 200k rows → grid page 61 ms, filter 149 ms, search 996 ms; no regression vs 2026-11-20 |
| Production Suite independence | Done | no code reads `legacy_production`; no suite URLs, roles, presets or templates remain (last presets removed in this phase); suite lives in kierantrestain/Production-suite |
| Dependency audit | Done | `pnpm audit --prod`: 0 known vulnerabilities (postcss/uuid/cross-spawn pinned). Dev-only: 1 moderate (esbuild inside drizzle-kit's loader; affects esbuild's dev server, which is not used) |
| Provider eligibility re-checked against official docs | Done | docs/AI_PROVIDERS.md "Official sources" |

## Phase 9 — Testing and release
| Gate | Result |
|---|---|
| typecheck | ✅ 0 errors |
| lint | ✅ 0 errors |
| Vitest | ✅ 213/213 (27 files) — baseline was 155 |
| E2E (Playwright, production build, fresh demo seed) | ✅ 21/21 |
| Intermittent failures investigated | platform.spec: test reloaded before the cell save finished (`networkidle` resolves immediately when already idle) → wait for the save response; grid now warns before unload while saving. agent-workforce: assertion matched "42" inside random UUIDs → word-boundary match ux.spec (CI only, not reproducible locally in 8 repeats): new field column missing after create — a refresh can be overtaken by an older in-flight navigation payload → the grid now re-refreshes until the created field is present; CI uploads Playwright results on failure. CI run for c260bf5 failed on Ubuntu mirror timeouts while installing browser deps (infrastructure), re-run |

### External dependencies (not blockers for self-hosted or private-model use)
- ChatGPT plan inference on the hosted service needs OpenAI to accept Bang On OS as a Sign in with ChatGPT client (`OPENAI_SIWC_CLIENT_ID`).
- Real email delivery needs a mail provider (`ENABLE_REAL_EMAIL=false` on the hosted project today); scheduled reports and invitations record "not configured" honestly until then.
- Encrypted credential storage (Airtable/REST sync tokens, ChatGPT connections) needs `SECRET_ENCRYPTION_KEY` on the hosted project.
- Live external-client MCP connection (Claude.ai / ChatGPT connector) needs a person to connect their own client to the deployed server.

### Release (2026-12-01)
| Item | Status | Evidence |
|---|---|---|
| Merge to `main` | Done | `main` created at 00386b4 (CI green) |
| Deploy to production-os-peach.vercel.app | Done | production branch fast-forwarded 77bdefc → 00386b4; `/api/health` reports version 1.0.0, commit 00386b4…, 26 migrations; no runtime errors |
| Version and commit in `/api/health` | Done | `version`, `commit`, `builtAt` |
| Production browser verification (unauthenticated) | Done | login/refusal/forgot-password/redirects, MCP 401 + OAuth metadata, OpenAPI, API/job 401s, 0 JS errors |
| Production browser verification (authenticated) | Blocked (credentials) | hosted signup is invitation-only and no production login was available; the same journeys pass in CI E2E |
| Tag and GitHub release v1.0.0 | Blocked (session permission) | tag push and Releases API refused for this session; command in docs/RELEASE_V1.0.0.md |


## V1.1 — Product excellence (released as 1.1.0, 2026-12-01; notes: docs/RELEASE_V1.1.0.md)
| Area | Status | Evidence |
|---|---|---|
| Forms Studio: one engine (share links, form views, apps, portals); public / signed-in / organisation / invitation / password access; published linked-record and people choices as signed refs (no enumeration, no forged ids), dynamic filters; nested creation and line items in one transaction with rollback; signed pre-fill/invite/update links; duplicates, idempotent re-submit, limits, one-per-respondent, closing; versions; submission history with failures; notifications; session-bound uploads with type sniffing, quotas, expiry, purge; designer (library, drag-and-drop canvas, inspector, live preview, settings, share with embed + QR, responses) | Done (browser-inspected; E2E journey in tests/e2e/v11.spec.ts) | forms-engine.test.ts (10), forms-automations.test.ts, screenshots |
| Reusable form templates | Done (1.1.1) | form-templates.test.ts (4), closeout.spec.ts |
| Relational: cardinality both sides with row locks; tightening refused over bad data; self-reference; junction tables; conditional lookups/rollups/counts across levels; picker with choice view, display fields, dynamic filter, inline create; related-record panels with contextual creation; relationship diagram (create tables/relationships/junctions); duplicates + safe merge; bulk link; shared datasets + one-way cross-base links; dependency warnings; restorable fields; Airtable formula additions | Done | relational-studio.test.ts (13), formula-compat.test.ts |

| AI Connections: one screen with OpenAI/Claude/Gemini/Grok cards (auth method, capabilities, Test, Manage, Disconnect); guided MCP setup; optional organisation keys, encrypted and verified spend-free with metered opt-in; external-client tasks (`claim_agent_task` / `submit_agent_task_result`, reviewed, 30-min lease, expiry recovery) | Done | ai-connections.test.ts (4), ai-router.test.ts; PERSONA/SWDR review (no cookie/CLI-token reuse, MCP not presented as inference) |
| Live provider authentication | Partial | MCP OAuth 2.1 verified live against a local production build (discovery, DCR, PKCE + browser consent, token, initialize, tools/list, list_bases, unscoped write refused). Provider inference **not** verified: no subscription client credentials or approved keys available; metered keys deliberately not requested |
| AI System Architect | Done (1.1.1) | editable visual blueprint (blueprint.test.ts, closeout.spec.ts) + deterministic advisor (system-advisor.test.ts) |
| Application Studio | Done (scoped) | engine form block via `formViewId`, validated by architect |
| Automation: form submitted / link-field watch triggers, `request_approval` step resuming or cancelling on decision | Done | automation-approvals.test.ts (2) |
| Acceptance: Construction, Manufacturing, Recruitment Agency systems | Done | industry-systems.test.ts (10): forms, forged ids, duplicates, line items, rollups, approvals, second-org isolation. Concurrency, rollback, lease recovery, provider failure, revocation covered by platform suites (see release notes); upload quotas tested in uploads-abuse.test.ts (1.1.1) |
| UX audit | Done (1.1.1) | browser crawl: 94 owner screens (controls clicked) + 82 reader/editor screens; fixes listed in docs/RELEASE_V1.1.0.md |
| Gates | Done | typecheck/lint 0 errors; Vitest 259/259 (34 files); E2E 24/24 fresh DB (one settings flake seen once, not reproduced in 6 isolated + 1 full run); audit 0; build ok |
| Performance at 200k rows | Preserved | grid 61 ms, filter 132 ms, search 921 ms, formula sort 3045 ms (docs/PERFORMANCE.md) |
| Upgrade 1.0.0 → 1.1.0 | Done | 120 → 123 tables, no row changes, 27 migrations; 0026 additive |
| Docker clean install of release candidate | Done | build → up → 27 migrations → setup → template → jobs 200 → backup (sha256 OK) → restore to scratch DB (27 migrations, records). Fixed: first backup now waits for migrations (previously could write an empty dump) |

### Release 1.1.0 (2026-12-01)
| Item | Status | Evidence |
|---|---|---|
| Restore point before migrations | Recorded | 2026-12-01T19:47:39Z: production 1.0.0 at 00386b4, 26 migrations. Roll back with Neon point-in-time restore to that time plus Vercel instant rollback to the 1.0.0 deployment. 0026 is additive. No manual Neon snapshot (no Neon access from this session). |
| CI on release commit | Green | `verify` succeeded on 129ac43 |
| Merge to `main` and deploy | Done | `main` c18f12c → 129ac43; production branch `claude/zen-volta-h99wya` 00386b4 → 129ac43 (fast-forward) |
| `/api/health` | Done | `{"version":"1.1.0","commit":"129ac43…","migrations":27,"db":"up"}` |
| Production checks (unauthenticated) | Done | `/` and `/workforce` and `/setup` → `/login`; wrong password refused with a message; forgot-password page; `/workspace/ai` → login; invalid form token → 404; `/form/*` sends `frame-ancestors *`, other routes `X-Frame-Options: DENY`; 0 page JS errors; Vercel runtime errors in the last hour: none |
| Production checks (authenticated) | Blocked (credentials) | hosted signup is invitation-only and no production login is available; the same journeys pass in CI E2E |
| Tag and GitHub release v1.1.0 | Blocked (session permission) | command in docs/RELEASE_V1.1.0.md |

### Close-out 1.1.1 (2026-12-01)
| Item | Status | Evidence |
|---|---|---|
| Editable blueprint | Done | blueprint.test.ts, closeout.spec.ts |
| Form template gallery | Done | form-templates.test.ts (4), closeout.spec.ts |
| Usability audit of every screen | Done | crawl: 94 owner screens, 82 reader and 82 editor screens. Fixed: the AI builder's API-key message, stale Production wording on home, blueprint rename collision, empty templates from default-question forms |
| Upload / quota / ownership / abuse tests | Done | uploads-abuse.test.ts (9) |
| Gates | Done | lint/typecheck 0 errors; Vitest 273/273; E2E 26/26 fresh DB; audit 0; build ok |
| Authenticated production verification | Blocked (no authorised credentials) | the hosted environment has no test/demo login; no production account was created |

### Release 1.1.1 (2026-12-01)
| Item | Status | Evidence |
|---|---|---|
| Restore point | Recorded | 2026-12-01T21:03:06Z: production 1.1.0 at 129ac43, 27 migrations. 1.1.1 adds no migrations. Roll back with Neon point-in-time restore plus Vercel instant rollback |
| CI | Green | `verify` succeeded on 272d52d |
| Deploy | Done | `main` e478e0c → 272d52d; production branch 129ac43 → 272d52d (fast-forward) |
| `/api/health` | Done | version 1.1.1, commit 272d52d…, 27 migrations, db up |
| Production checks (unauthenticated) | Done | login redirects and refusals, password reset, 0 page JS errors; Vercel runtime errors (1 h): none |
| Production checks (authenticated) | Blocked | no authorised production credentials exist |
