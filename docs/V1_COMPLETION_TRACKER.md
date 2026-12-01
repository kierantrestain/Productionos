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

## Phases 4–9
Tracked below as they start.
