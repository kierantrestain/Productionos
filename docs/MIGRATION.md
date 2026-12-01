# Migrating data into Bang On OS

Bang On OS imports data into **native bases** (tables, fields, views, automations). There is no
industry-specific data model to map onto.

## Rules that always apply

- **Airtable access is read-only.** Every Airtable path (export tool, export-pack importer, sync) only
  reads, using a personal access token scoped to `schema.bases:read` and `data.records:read`. The source bases
  are never modified.
- **Real customer data is never imported into a production organisation without the owner's explicit
  approval.** Rehearse with a dry run and in a staging organisation first.
- Exports, packs and import reports contain private data. Keep them out of git: `private_exports/` and
  `/private-import/` are gitignored. Never put tokens in code, chat or committed files. Supply them only
  through environment variables.
- Imports never fire automations, email, AI or webhooks. Imported automations are created switched **off**.

## Paths

| Source | How | Notes |
|---|---|---|
| CSV / Excel file | In the app: create a base or table from a spreadsheet (`src/server/platform/importer.ts`) | Field types are inferred per column |
| Airtable export pack | `pnpm import:airtable-pack` (dry run by default, `--apply` to write) | Idempotent and resumable, with a reconciliation report. See [`AIRTABLE_PACK_IMPORT.md`](AIRTABLE_PACK_IMPORT.md). |
| Live Airtable table or public CSV URL | In the app: base → Sync (`src/server/platform/sync.ts`) | One-way and read-only (Airtable token encrypted at rest; needs `SECRET_ENCRYPTION_KEY`). Upserts by source key. Missing source rows are reported, never deleted. Synced writes never trigger automations. |
| Another Bang On OS installation | Export and import an app package (Application Studio → More) | Structure, app and automations only. Records are included only as an explicit, capped sample. |

## Recommended sequence for an Airtable migration

1. **Export (owner-run, read-only).** Produce an export pack in the `Airtable_Migration_Pack/` layout (see
   [`AIRTABLE_PACK_IMPORT.md`](AIRTABLE_PACK_IMPORT.md)) and keep it on restricted storage.
2. **Dry run.** `pnpm import:airtable-pack --dir <pack> --org <staging-org-slug>` validates and reports
   without writing anything.
3. **Apply in staging.** Add `--apply`. For a throwaway rehearsal organisation, use `--create-org "<name>" --owner-email <email>`.
4. **Re-run to prove idempotency.** The same `--apply` run should only report unchanged items.
5. **Reconcile.** Review the JSON and Markdown report in `./private-import/`: counts, unresolved links, untranslated
   automations, and formula fidelity.
6. **Production import**, only after the owner explicitly approves it, using a fresh export and the same steps.

## Production-era tooling (historical)

`tools/airtable/export_airtable_readonly.py` and `reconcile_export.py` were written for the retired
embedded Production Suite. The exporter is GET-only, but it has two production-era Airtable base ids
hard-coded. It writes `export_manifest.json`, **not** the `00_MANIFEST.json` pack layout that
`pnpm import:airtable-pack` reads. Do not treat it as a general-purpose exporter.

The earlier production importer (`pnpm import:airtable`, which mapped two specific Airtable bases into the
production schema) was removed together with the suite. The tables it targeted now live in the
`legacy_production` schema (migration `0016`), with their data preserved. Its 90-table disposition and source
audit remain in `docs/source/` as historical records. See [`archive/README.md`](archive/README.md).
