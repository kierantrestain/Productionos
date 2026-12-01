# Instructions for Claude Code in this repository

This repository is **Bang On OS** — an industry-agnostic, AI-native business operating system
(databases, applications, automations, agents, reports, integrations) for hosted and dedicated
(self-hosted Docker) customers. The film/TV **Production Suite is a separate product** in
`kierantrestain/Production-suite`; do not re-embed production-specific features, roles, templates or
data here. Legacy embedded suite tables live in the `legacy_production` Postgres schema (archived by
migration 0016, data preserved) and must not be used by application code.

The single source of truth for progress is `docs/V1_COMPLETION_TRACKER.md`. Update it with verified
evidence only.

Non-negotiables

- Completion over rebuild: preserve the Astryx design system, PostgreSQL foundation, base platform,
  app builder, automation engine and their tests. Never delete customer data; never rewrite history.
- Security: workspace roles owner/creator/editor/commenter/reader/portal + platform administrator
  (users.is_platform_admin). Least privilege, tenant isolation on every query, server-side checks,
  immutable audit for sensitive actions. Tenant admins never act on other organisations or lock
  accounts globally. API/MCP tokens act as their creator's live identity, capped by role and scope.
- AI: provider-neutral and subscription-first. Never make metered API keys compulsory, never silently
  fail over to a paid API, never use unsupported consumer credentials. Generated changes are
  proposals until approved; outbound actions require approval.
- Automations: durable, idempotent, leased, retried, dead-lettered, permission-revalidated at run
  time. Failures must never look like success.
- Integrations: Composio is optional. Airtable access is read-only and never imports real customer
  data into production without explicit approval. Do not commit customer data or secrets.
- Testing: report only what was actually run. Label mock-only tests as such. Keep the browser
  journeys green (`pnpm test:e2e`, demo seed with DEMO_PASSWORD, SIGNUP_MODE=open for onboarding).
- Commit coherent increments to the working branch and push; CI must pass.
