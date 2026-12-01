# Archived (production-era) documents

The documents listed below come from the period when this repository contained the embedded film/TV
Production Suite (also called "Production OS"). That suite was removed from Bang On OS and is now a separate
product (`kierantrestain/Production-suite`). Its legacy tables were moved into the `legacy_production` Postgres
schema by migration `0016`, with no data deleted. These documents are **historical and superseded**. They
describe production domain models, roles, screens, importers, release evidence and deployments that no
longer exist in this codebase. They are kept in place for audit and history only. Do not use them as a
specification for Bang On OS. Current documentation starts at the repository [`README.md`](../../README.md),
with status in [`V1_COMPLETION_TRACKER.md`](../V1_COMPLETION_TRACKER.md).

Historical files: `docs/RELEASE_REPORT.md`; `docs/release/RELEASE_REPORT.md`, `docs/release/ACCEPTANCE_MATRIX.md`;
`docs/reports/INTERFACE_PAGES.md`, `docs/reports/AUTOMATIONS.md`; `docs/handoff/` (`ACCEPTANCE_AND_QA.md`,
`AUTOMATION_AND_RULES_REGISTER.md`, `DOMAIN_AND_DATABASE_SPEC.md`, `INTEGRATION_BOUNDARIES.md`,
`MULTI_AGENT_BUILD_PLAN.md`, `PROJECT_STATUS_AT_HANDOFF.md`, `RELEASE_DELIVERABLES.md`,
`SCREENS_AND_VISUAL_DIRECTION.md`, `SECURITY_AND_CUTOVER.md`); and `docs/source/` (`Airtable_Source_Audit.md`,
`AUTOMATION_AND_RULES_REGISTER.md`, `FACTS_AND_GAPS.json`, `90_table_mapping_matrix.csv`,
`75_interface_page_mapping.csv`, `airtable_table_inventory.csv`, `airtable_table_inventory.json`), which hold
the metadata-only source audit of the two production-era Airtable bases.
