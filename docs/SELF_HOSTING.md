# Self-hosting Bang On OS

A dedicated installation runs the whole system on your own server: the app, PostgreSQL, automatic HTTPS,
background jobs and nightly backups. Private AI (Ollama) and S3-compatible file storage (MinIO) are optional.
Everything below describes `install.sh`, `upgrade.sh`, `docker-compose.yml`, `Dockerfile` and `deploy/*` as
they are in this repository.

> **Verification status.** The tracker lists self-host install verification as outstanding (Phase 8–9).
> Test the install on a staging machine before you rely on it.

## Requirements

- Docker with the compose plugin (the installer checks for both). It also uses `openssl`.
- A domain name pointing at the server, with ports 80 and 443 open. Use `localhost` to try it locally,
  which gives Caddy a local certificate.
- Enough memory for your choices. Private AI needs about 8 GB of RAM for the default 7B model, and a GPU helps.
- A git clone of this repository (`upgrade.sh` uses `git pull --ff-only`).

## Install

```bash
git clone <this repository> bangon && cd bangon
./install.sh
```

The installer asks for:

1. **Domain**, written to `.env` as `DOMAIN`.
2. **AI**:
   1. Private (Ollama on this server, `AI_PROVIDER=local`, model `qwen2.5:7b`).
   2. Claude via the Anthropic API (`AI_PROVIDER=anthropic` and the key you enter). This is metered and
      billed by Anthropic. An organisation owner must still enable pay-per-use AI in Settings →
      AI & external clients before it is used.
   3. No AI (`AI_PROVIDER=off`).
3. **File storage**: in Postgres (`STORAGE_PROVIDER=db`) or in MinIO (`STORAGE_PROVIDER=s3` plus generated credentials).

It generates `POSTGRES_PASSWORD`, `SECRET_ENCRYPTION_KEY` and `CRON_SECRET`, writes `.env` (mode 600), creates
`./backups`, runs `docker compose up -d --build` with the profiles your answers need, and waits for
`/api/health`. If `.env` already exists, the installer keeps it.

## First-run setup (SETUP_TOKEN)

Dedicated installs default to `SIGNUP_MODE=closed` (invitation only). With no accounts in the database,
the first visit redirects to `/setup`. That page creates the organisation, its first owner and the
installation's platform administrator, and it works only once.

The container runs with `NODE_ENV=production`, so `/setup` **requires a setup token** matching `SETUP_TOKEN`
in `.env`. `install.sh` generates one and prints it when the app is healthy (`grep SETUP_TOKEN .env`
shows it again). For installs made with an older installer, add one yourself:

```bash
echo "SETUP_TOKEN=$(openssl rand -hex 24)" >> .env
docker compose up -d --force-recreate app
```

Then open `https://<your-domain>/setup` and enter the token. You can also pass it as `/setup?token=…`.
Without `SETUP_TOKEN`, setup refuses with "This installation has no SETUP_TOKEN configured". Afterwards,
invite your team from Settings → Members & roles.

## What runs (`docker-compose.yml`)

| Service | What it does |
|---|---|
| `app` | Bang On OS (Next.js standalone server, `Dockerfile`). Applies migrations on every start (`scripts/migrate.mjs`). Listens on `127.0.0.1:${APP_PORT:-3000}` only. |
| `db` | PostgreSQL 16 (database and user `bangon`) with a persistent volume. Not published on a host port. |
| `caddy` | Automatic HTTPS (Let's Encrypt) and compression for `DOMAIN` (`deploy/Caddyfile`, 30 MB request bodies). |
| `jobs` | Calls `POST /api/jobs/run` with `CRON_SECRET` every `JOBS_EVERY` seconds (default 300) (`deploy/jobs.sh`). |
| `backup` | Daily `pg_dump` (custom format) to `./backups/bangon-<timestamp>.dump` with a `.sha256` file, deleting files older than `BACKUP_KEEP_DAYS` (default 14) (`deploy/backup.sh`). |
| `minio`, `minio-setup` *(profile `files`)* | S3-compatible storage for attachments. Creates the bucket. |
| `ollama`, `ollama-pull` *(profile `ai`)* | Private model server. Pulls `LOCAL_AI_MODEL` (default `qwen2.5:7b`) on start. |

The job runner handles the outbox, due syncs, scheduled automations, waits, agent schedules and tasks, and
recovery of interrupted architect runs. It returns an error if any of these fails, and `deploy/jobs.sh` logs
`job run failed`.

## Configuration (`.env`)

See `.env.selfhost.example` (self-hosted) and `.env.example` (full list).

| Variable | Purpose |
|---|---|
| `DOMAIN`, `APP_PORT` | Public hostname for Caddy; local app port |
| `POSTGRES_PASSWORD` | Database password (`DATABASE_URL` is composed in `docker-compose.yml`) |
| `SECRET_ENCRYPTION_KEY` | 32 random bytes, base64. Encrypts stored credentials (sync tokens, SSO secrets, ChatGPT tokens). Without it, storing them is refused. |
| `CRON_SECRET` | Bearer secret for `/api/jobs/run` |
| `SETUP_TOKEN` | Required for `/setup` in production (see above) |
| `SIGNUP_MODE` | `closed` (default when not on Vercel) or `open` (public self-service registration) |
| `NEXT_PUBLIC_APP_URL` | Public base URL used in emails, OAuth metadata and the MCP `WWW-Authenticate` header. `install.sh` sets it to `https://<DOMAIN>`. |
| `REQUIRE_EMAIL_VERIFICATION` | Leave unset to enforce verification only when mail can be delivered. Set `true` or `false` to override. |
| `ALLOW_DEMO_WORKSPACE` | Set `false` to stop people creating the fictional demo workspace |
| `ALLOW_INSECURE_OUTBOUND` | Development only: allows outbound `http://` |

### Mail

Mail is off until all of `MAIL_PROVIDER=resend`, `MAIL_API_KEY`, `MAIL_FROM` and `ENABLE_REAL_EMAIL=true` are
set. Resend is the only adapter implemented. Without mail, verification is not enforced (unless
`REQUIRE_EMAIL_VERIFICATION=true`), and invitation and reset emails are not delivered. Automation `notify`
steps can also post to `SLACK_WEBHOOK_URL`.

### Storage

- `STORAGE_PROVIDER=db`: attachments are stored in Postgres and included in database backups.
- `STORAGE_PROVIDER=s3` with `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY_ID`
  and `STORAGE_SECRET_ACCESS_KEY`: any S3-compatible service, or the bundled MinIO profile. Database backups
  do **not** include MinIO data. Back up the `minio` volume separately.
- `local` is for development only.

### AI

Full details are in [`AI_PROVIDERS.md`](AI_PROVIDERS.md). In short:

- **Private model.** `LOCAL_AI_BASE_URL` (any OpenAI-compatible endpoint, for example `http://ollama:11434/v1`,
  vLLM or LM Studio), `LOCAL_AI_MODEL`, and optionally `LOCAL_AI_API_KEY` and `LOCAL_AI_SMALL_MODEL`. Add
  `AI_PROVIDER=local` to restrict the installation to this model. Choose a model with tool calling. PDF input
  and web search are not available on the private model.
- **ChatGPT plan.** People connect their own plan via Sign in with ChatGPT. This needs `OPENAI_SIWC_CLIENT_ID`,
  which OpenAI issues, plus `SECRET_ENCRYPTION_KEY`. Callback: `https://<DOMAIN>/api/connect/chatgpt/callback`.
  It is unavailable when `AI_PROVIDER=local`.
- **Metered API keys (optional).** `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` or `XAI_API_KEY`
  are used only when `ENABLE_METERED_AI=true` (or the legacy `AI_PROVIDER=anthropic`) **and** an owner has
  allowed pay-per-use AI for the organisation.
- **External AI clients.** Claude, ChatGPT, Gemini and other MCP clients can connect to `/api/mcp`. See [`MCP.md`](MCP.md).
- `AI_PROVIDER=off` disables AI.

Settings → AI & external clients shows each provider's availability and the reason when it is unavailable.

## Day-2 operations

| Task | Command |
|---|---|
| Upgrade | `./upgrade.sh`. Writes `backups/pre-upgrade-<timestamp>.dump`, runs `git pull --ff-only`, then `docker compose up -d --build`. Migrations apply on start. |
| Logs | `docker compose logs -f app` (also `jobs`, `backup`, `ollama-pull`) |
| Health | `curl -s https://<domain>/api/health` |
| Grant or revoke platform administrator | `pnpm admin:grant <email> [--revoke]`. The standalone app image does not contain the `pnpm` scripts, so run it from a checkout with `DATABASE_URL` pointing at the database. The compose `db` service publishes no host port. |
| Manual backup | `docker compose exec -T db pg_dump -U bangon -d bangon --format=custom > backups/manual.dump` |
| Restore (into the running stack's database) | `docker compose exec -T db pg_restore -U bangon -d bangon --clean --if-exists --no-owner < backups/<file>.dump` |
| Stop / start | `docker compose down` / `docker compose up -d` (add `--profile files` / `--profile ai` if used) |

Restoring replaces existing objects. Rehearse on a staging copy first. Check a backup against its checksum
with `sha256sum -c backups/<file>.dump.sha256`, run from the directory containing the dump. The checksum file
records the in-container path `/backups/...`, so adjust the path if needed.

### Non-Docker installs

`scripts/backup.sh` and `scripts/restore.sh` (also `pnpm backup` / `pnpm restore`) need the PostgreSQL
client tools on the host:

```bash
DATABASE_URL=… scripts/backup.sh [output-dir]                     # pg_dump custom format + .sha256
TARGET_DATABASE_URL=… scripts/restore.sh <file.dump> [--yes]       # verifies checksum, asks you to type RESTORE
```

`restore.sh` runs `pg_restore --clean --if-exists` into the target. Use a fresh staging database, never
production without sign-off.

Keep `.env` and `./backups` private and copied off the server, because they hold your secrets and data.
Behind a corporate proxy, build with `--build-arg HTTPS_PROXY=…`, and for a private CA add
`--secret id=ca,src=ca.pem` (see `Dockerfile`).

## The Production Suite

The film/TV Production Suite is a separate product (`kierantrestain/Production-suite`) with its own install
and database. Bang On OS has no suite integration. Data from the old embedded suite remains in the
`legacy_production` schema of upgraded databases and is not used by the application.
