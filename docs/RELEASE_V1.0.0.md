# Bang On OS 1.0.0 — release notes and commercial handover

Release date: 2026-12-01. Evidence for every claim below is in [`V1_COMPLETION_TRACKER.md`](V1_COMPLETION_TRACKER.md);
only commands actually run are reported. Mock-only tests are labelled as such there.

## What Bang On OS 1.0 is

An industry-agnostic, AI-native business operating system. It runs hosted on Vercel and Neon, or self-hosted
with Docker. The film/TV Production Suite is a separate product in `kierantrestain/Production-suite`. Its old
embedded tables are archived in the `legacy_production` schema, with no data deleted, and no application code
uses them.

| Studio | Highlights in 1.0 |
|---|---|
| Database | Grid, seven view types, nested filter groups, constraints (required, unique, validation, defaults), record-level access policies and sharing, recycle bin, SQL fast path for large tables |
| Application | 12-column builder, live bindings, undo/redo, theme (accent, logo, typography, spacing, corners), app variables, conditional visibility, `{{ }}` expressions, staging channel, publish approval, versions and rollback, portable packages, organisation templates, client portals |
| AI System Architect | Plan → review → create with a journalled, compensating run; inspect and repair; typed patches with preview, apply and rollback; acceptance checks; MCP-proposed changes go through creator approval |
| Agents | Persistent task board, departments and objectives, delegated permission ceilings, scheduled and event tasks, lease recovery, cancellation, budgets that pause work, one-level handoffs, reviewed knowledge with bounded learning, workspace assistant |
| Automation | Durable, idempotent, leased and retried runs with dead-lettering; variables and transformations, for-each, parallel branches, callable sub-workflows, versioned definitions, step checkpoints; permissions re-validated on every run |
| Integration | CSV, Airtable (read-only) and REST JSON syncs with mapping and conflict reconciliation; REST API v2 with OpenAPI 2.1.0; MCP server with 16 tools and OAuth 2.1; optional Composio |
| Reporting | Dashboards with seven aggregations, date ranges, cross-table grouping, drill-down to records, scheduled reports computed with each recipient's own permissions, in-app notifications |
| Templates | 12 business systems: Agency CRM, CRM, project management, inventory, procurement, recruitment, employee onboarding, asset management, field operations, quality management, customer support and expense approvals, plus a client portal |

## AI: subscription-first

No metered API key is ever required. The router uses a ChatGPT plan (Sign in with ChatGPT) or a private
model. Metered APIs need two switches: operator `ENABLE_METERED_AI=true` and owner opt-in. There is never a
silent paid failover. Claude, Gemini and Grok subscriptions connect over MCP. MCP makes Bang On OS a tool
inside those clients. It does **not** provide background inference. Policies were re-checked against
official documentation; see [`AI_PROVIDERS.md`](AI_PROVIDERS.md).

## Verification at release

| Gate | Result |
|---|---|
| Typecheck and lint | 0 errors |
| Vitest | 213 of 213 (baseline 155) |
| Playwright E2E (production build, fresh demo seed) | 21 of 21 |
| `pnpm audit --prod` | 0 known vulnerabilities |
| Docker self-host from a clean export | build → up → migrations → HTTPS → setup with token → template → jobs → backup: passed |
| Backup → restore → re-migrate | identical row counts |
| Upgrade from the previous production code (16 → 26 migrations) | 103 tables and 1,769 rows preserved, 0 lost |
| Benchmarks | 200,000 rows: grid page 61 ms, filter 149 ms, search 996 ms ([`PERFORMANCE.md`](PERFORMANCE.md)) |

Production deployment results are recorded in the final section below.

## Operating the hosted service

- Deploys come from the Vercel project `production-os`. The build runs `pnpm db:migrate && pnpm build`, and
  `/api/jobs/run` is called daily by Vercel Cron using `CRON_SECRET`. For more frequent background work,
  point an external scheduler at it.
- `/api/health` reports `version`, `commit`, `builtAt`, `migrations` and database status.
- Rollback: promote the previous production deployment in Vercel. The schema changes are additive or
  archival, so the previous code keeps working, apart from the archived suite tables it no longer needs.

## Configuration still to provide (external dependencies)

| Capability | What to provide | Until then |
|---|---|---|
| ChatGPT plan inference (hosted) | `OPENAI_SIWC_CLIENT_ID`, plus OpenAI accepting Bang On OS as a Sign in with ChatGPT client | AI features show an honest "not configured" status; private model or opted-in metered API can be used |
| Encrypted credentials (sync tokens, ChatGPT connections) | `SECRET_ENCRYPTION_KEY` (32 random bytes, base64) | Airtable and REST syncs that need credentials can't be saved; the UI says so |
| Real email (invitations, resets, scheduled reports) | Mail provider settings, then `ENABLE_REAL_EMAIL=true` | Emails are recorded as "not configured"; reports still arrive as in-app notifications |
| Live MCP client connection | A person connects Claude.ai or ChatGPT to `/api/mcp` with OAuth | Server, OAuth and tools are tested; a live client session hasn't been run |

## Self-hosted customers

Install with `./install.sh`, upgrade with `./upgrade.sh`, back up and restore with `scripts/backup.sh` and
`scripts/restore.sh`. Full guide: [`SELF_HOSTING.md`](SELF_HOSTING.md).

## Production deployment (2026-12-01)

- Released commit `00386b4` (CI green: typecheck, lint, 213 tests, build, 21/21 E2E). `main` was created at
  it, and the production branch `claude/zen-volta-h99wya` was fast-forwarded from `77bdefc` (no history rewritten).
- Before releasing, production `/api/health` showed 16 migrations, confirming preview builds had not touched
  the production database. The production build applied 0016–0025. The same upgrade had been rehearsed on a
  copy built by the previous code, with 0 rows lost.
- `https://production-os-peach.vercel.app/api/health` →
  `{"ok":true,"version":"1.0.0","commit":"00386b4c819a16b1b0b42955fceaae0e7b6718f6","db":"up","migrations":26}`.
- Production browser checks (Chromium, no sign-in): `/` → `/login`; a wrong password gets a generic refusal;
  the forgot-password page renders; protected pages and `/setup` redirect to sign-in; 0 page JavaScript errors.
- Production HTTP checks: MCP without a token → 401 with a `WWW-Authenticate` resource-metadata header;
  OAuth protected-resource and authorization-server metadata (S256); OpenAPI 2.1.0 with 9 paths; REST v2
  without a token → 401; job runner without the secret → 401; security headers present.
- Vercel runtime errors since the deploy: none.
- **Not done:** authenticated production workflows. Signup on the hosted service is invitation-only
  (`SIGNUP_MODE` not set) and no production credentials were available to the release engineer. The same
  workflows pass in CI and locally against a production build (21 E2E journeys). An owner should sign in once
  and open a base, an app and Settings → AI to confirm.
- **Not done:** the git tag and GitHub release. The release session wasn't permitted to publish tags or
  releases. To publish: `git tag -a v1.0.0 00386b4 -m "Bang On OS 1.0.0" && git push origin v1.0.0`.
