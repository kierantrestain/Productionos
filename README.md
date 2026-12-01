# Bang On OS

Bang On OS is an industry-agnostic, AI-native business operating system. Organisations build and run
their own systems (relational databases, applications, automations, AI agents, reports and integrations)
without writing code. It runs as a hosted multi-tenant service or as a dedicated, self-hosted Docker
installation.

> The film/TV **Production Suite is a separate product** (`kierantrestain/Production-suite`). It is no
> longer part of this repository. Its legacy tables were moved into the `legacy_production` Postgres schema
> by migration `0016_bang_on_os_core.sql`, with no data deleted, and application code does not use them.

Version: `1.1.1` (`package.json`). Progress and verification evidence are tracked in
[`docs/V1_COMPLETION_TRACKER.md`](docs/V1_COMPLETION_TRACKER.md). Where this README and the tracker
disagree, the tracker is authoritative.

## Feature map

| Studio | What it does | Main code |
|---|---|---|
| **Database** | Bases, tables and 30 field types (links with inverses, lookups, rollups, counts, sandboxed formulas, attachments, buttons, AI text, autonumber, system fields). Views: grid, kanban, calendar, gallery, timeline, list and form, either personal or collaborative. Nested filter groups, constraints (required, unique, validation rules, defaults), record-level access policies and record sharing, a recycle bin, comments, history, CSV/Excel import and export, and one-way syncs from a CSV URL or Airtable (read-only). Large tables filter, sort and page in SQL. | `src/server/platform/*`, `src/lib/platform/*` |
| **Application** | 12-column page builder with KPI, chart, table, kanban, calendar, gallery, form, record and button components. Live data bindings, role-gated pages, autosaved drafts, undo/redo, immutable published versions and rollback. Includes client portals scoped per visitor, portable versioned packages (export, import, clone), organisation templates, a staging channel, and an owner-approval publish policy. | `src/server/apps/{apps,packages,templates}.ts`, `src/components/builder/*` |
| **AI System Architect** | Plans a system (data, pages, automations) from natural language for review and approval. Creates it as a journalled, compensating run that leaves no orphans on failure. Can inspect and repair existing systems, apply typed incremental patches with preview and rollback, and runs acceptance checks after every change. | `src/server/apps/architect.ts`, `src/server/apps/ai-plan.ts` |
| **Automation** | Triggers: record created, updated or matching conditions; schedule (hourly, daily or weekly, DST-correct); inbound webhook; form submission; manual/callable. Steps: update, find-and-update, create, comment, notify, AI generate, wait, branch, variables, for-each loops, parallel branches, sub-workflows, assign an agent task, and outbound webhook (which always goes through approval). Definitions are versioned. Runs are leased, checkpointed, idempotent, retried and dead-lettered. | `src/server/platform/automations.ts`, `src/server/workflows/engine.ts` |
| **Agent** | In-base AI agents that read with the user's permissions and *propose* changes into an approval queue. AI workforce: queued, scheduled and event-triggered agent tasks with leases, checkpoints, budgets, one-level handoffs and reviewed knowledge. Workspace assistant (read-only). | `src/server/platform/agents.ts`, `src/server/agents/workforce.ts` |
| **Integration / MCP** | MCP server at `/api/mcp` for external AI clients (MCP tokens or OAuth 2.1). REST API v2 at `/api/v2` with an OpenAPI description. OIDC single sign-on. Optional Composio connector catalogue. Airtable export-pack importer. SSRF-guarded outbound HTTP. | `src/server/mcp/*`, `src/server/platform/api-v2.ts`, `src/server/auth/sso.ts`, `src/server/net/safe-fetch.ts` |
| **Reporting** | Dashboards built from KPI, chart, progress and activity components (aggregated in SQL for large tables), view exports, and owner-only audit log and AI usage summaries. Cross-table and scheduled reports are **not built yet** (tracker: Todo). | `src/lib/apps/types.ts`, `src/server/platform/query.ts` |

Templates: Agency CRM, Client Portal and 11 business systems (CRM, project management, inventory,
procurement, recruitment, employee onboarding, asset management, field operations, quality management,
customer support, expense approvals). All sample data in them is fictional and labelled "(demo)".
See `src/server/apps/system-templates.ts`.

### Access model (summary)

Workspace roles are `owner`, `creator`, `editor`, `commenter`, `reader` and `portal`. The platform
administrator (`users.is_platform_admin`) is a separate installation-operator flag, not a workspace role.
Base, table, field and record permissions are enforced server-side. API and MCP tokens act as their creator's live
identity, capped by a role ceiling and scopes. Deletions and schema changes from machines, and every outbound
action, become approvals that a person decides. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### AI (summary)

AI is provider-neutral and subscription-first. The options are a person's own ChatGPT plan (Sign in with
ChatGPT, which needs an OpenAI-issued client registration), a private model you host (any OpenAI-compatible
endpoint), or, only if the operator enables them and an owner opts in, metered API keys (Claude, OpenAI,
Gemini, xAI). Bang On OS never silently fails over to a paid API. Claude, Gemini and Grok consumer subscriptions connect through
MCP instead. See [`docs/AI_PROVIDERS.md`](docs/AI_PROVIDERS.md).

## Stack

| Layer | Choice |
|---|---|
| App | Next.js 15 (App Router, server actions), React 19, TypeScript 5.9 |
| Design system | Astryx (`@astryxdesign/core`, theme `src/themes/bangon.ts`), StyleX |
| Data | PostgreSQL 16, Drizzle ORM, SQL migrations in `drizzle/` (applied by `pnpm db:migrate`, or on container start) |
| Auth | Email and password (scrypt), database sessions (hashed token in an httpOnly cookie), email verification, password reset, invitations, OIDC SSO, hashed `pat_` / `mcp_` tokens, OAuth 2.1 for MCP clients |
| Files | `STORAGE_PROVIDER`: `s3` (any S3-compatible service), `db` (Postgres) or `local` (development only) |
| Jobs | Transactional outbox and job runner at `POST /api/jobs/run` (Bearer `CRON_SECRET`) |
| Tests | Vitest integration tests against a real Postgres test database; Playwright browser journeys |

## Quick start (local development)

Requirements: Node 20 or later (CI uses 22), pnpm 10, and a local PostgreSQL.

```bash
pnpm install
cp .env.example .env          # set DATABASE_URL; set SECRET_ENCRYPTION_KEY (openssl rand -base64 32)
pnpm db:migrate
DEMO_PASSWORD='choose-a-local-password' pnpm db:seed:demo   # optional: clearly flagged demo organisation
pnpm dev                      # http://localhost:3000
```

Outside Vercel, `SIGNUP_MODE` defaults to `closed`. In that mode, an empty database redirects to `/setup` to
create the first owner (outside production no setup token is required unless `SETUP_TOKEN` is set). Set
`SIGNUP_MODE=open` to allow self-service registration locally. The demo seed creates accounts
`<role>@demo.bangonos.test`.

Useful scripts (`package.json`):

| Command | Purpose |
|---|---|
| `pnpm db:migrate` | Apply SQL migrations |
| `pnpm db:seed:demo [--reset]` | Create the demo organisation (`DEMO_PASSWORD`, or a generated password printed once) |
| `pnpm jobs:run [--watch]` | Run every background job once (outbox, syncs, schedules, waits, agent tasks, architect recovery) — the same as `/api/jobs/run`. Exits 1 if a job failed |
| `pnpm admin:grant <email> [--revoke]` | Grant or revoke platform-administrator rights |
| `pnpm import:airtable-pack --dir <pack> --org <slug> [--apply]` | Import an Airtable export pack (dry run by default) |
| `pnpm backup` / `pnpm restore` | `scripts/backup.sh` / `scripts/restore.sh` (`pg_dump` / `pg_restore`) |

## Testing

```bash
pnpm typecheck && pnpm lint
pnpm test        # Vitest; uses TEST_DATABASE_URL (default postgres://postgres:postgres@localhost:5432/productionos_test)
pnpm build
```

The test setup refuses any database URL that does not contain `test`. It drops and re-migrates that
database. Some AI and external-provider tests use mock adapters and are labelled mock-only in the tracker.

Browser journeys run against a migrated, demo-seeded database, as CI does (`.github/workflows/ci.yml`):

```bash
DATABASE_URL=… pnpm db:migrate
DATABASE_URL=… DEMO_PASSWORD=… pnpm db:seed:demo
pnpm build
DATABASE_URL=… DEMO_PASSWORD=… SIGNUP_MODE=open pnpm test:e2e   # starts `pnpm start` unless E2E_BASE_URL is set
```

`pnpm verify` runs typecheck, lint, Vitest and build in sequence.

## Deployment options

**Hosted (Vercel + Neon).** `vercel.json` runs `pnpm db:migrate && pnpm build`, pins region `lhr1` and
schedules `/api/jobs/run` daily. Vercel Hobby only allows daily crons, so `.github/workflows/jobs.yml` also calls the job
runner hourly when the repository secrets `JOBS_URL` and `CRON_SECRET` are set. Set at least:
`DATABASE_URL` (pooled), `DIRECT_URL` (unpooled, for migrations), `SECRET_ENCRYPTION_KEY`, `CRON_SECRET`,
`NEXT_PUBLIC_APP_URL`, and `STORAGE_PROVIDER=s3` with bucket credentials (local storage is refused on Vercel).
On Vercel, `SIGNUP_MODE` defaults to `open`. Keep `ENABLE_REAL_EMAIL=false` until a mail provider is configured.
The tracker does not yet record a verified V1 production deployment.

**Self-hosted (Docker).** `./install.sh` writes `.env`, then builds and starts Postgres, the app, Caddy
(automatic HTTPS), the job runner and nightly backups. Optional profiles add MinIO and Ollama. See
[`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md).

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): system shape, tenancy and security, AI router, MCP, automations, agents, architect, packages
- [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md): Docker install, first-run setup, configuration, jobs, backups, upgrades
- [`docs/FORMS.md`](docs/FORMS.md): Forms Studio — access, relational questions, line items, signed links, security
- [`docs/RELATIONSHIPS.md`](docs/RELATIONSHIPS.md): cardinality, conditional roll-ups, shared datasets, duplicates and suggestions
- [`docs/EMAIL.md`](docs/EMAIL.md): transactional email configuration
- [`docs/AI_PROVIDERS.md`](docs/AI_PROVIDERS.md): AI Connections, provider matrix and eligibility
- [`docs/MCP.md`](docs/MCP.md): connecting external AI clients over MCP
- [`docs/API.md`](docs/API.md): REST API v2
- [`docs/MIGRATION.md`](docs/MIGRATION.md) and [`docs/AIRTABLE_PACK_IMPORT.md`](docs/AIRTABLE_PACK_IMPORT.md): moving data in from Airtable and spreadsheets
- [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md): view-engine measurements (historical, with dates)
- [`docs/V1_COMPLETION_TRACKER.md`](docs/V1_COMPLETION_TRACKER.md): V1 status and evidence
- [`docs/archive/README.md`](docs/archive/README.md): production-era documents kept for history
