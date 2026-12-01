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

## Phases 3–9
Tracked below as they start.
