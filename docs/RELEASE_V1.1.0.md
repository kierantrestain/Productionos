# Bang On OS 1.1.0 — product excellence release

Release date: 2026-12-01. Upgrades from 1.0.0 with one additive migration, `0026_forms_engine`, which adds 3 tables
and 1 column and changes no existing rows. Only commands that were actually run are reported here. Evidence lives in
[`V1_COMPLETION_TRACKER.md`](V1_COMPLETION_TRACKER.md).

## Feature matrix

| Area | 1.1 status | Notes |
|---|---|---|
| **Forms Studio: one engine** | Done | Shared links, form views, app blocks (`formViewId`) and portals all use the same engine (`src/server/platform/forms.ts`). See [`FORMS.md`](FORMS.md). |
| Access modes | Done | Public, signed-in, organisation, invitation (signed link) and password (proof cookie). Never established from URL parameters. |
| Linked-record and people fields | Done | Only published choices are offered, as signed refs. There is no enumeration and forged ids are refused. Lists over 50 choices require typing. Dynamic filters are supported. |
| Line items and nested creation | Done | Written in one transaction, which rolls back fully on any error. |
| Pre-fill, invite and update links | Done | Signed and expiring. Pre-fill never sets links, people, files or hidden fields. |
| Submission controls | Done | Duplicates, idempotent re-submit, response limits, one per respondent, close date, throttling. |
| Versions and history | Done | Versions with restore. Submission history records failures as well as successes. |
| Uploads | Done | Session-bound claim, magic-byte sniffing, quotas, and a purge of unclaimed files. |
| Designer | Done | Library, drag and drop, inspector, nested AND/OR logic, sections and layout blocks, signature, calculated blocks, live preview, settings, share with embed and QR, responses. |
| Form template gallery | **Partial** | Forms can be duplicated; there is no gallery yet. |
| **Relational Data Studio: cardinality** | Done | Enforced on both sides under row locks. Tightening is refused when existing data would break it. |
| Relationship structures | Done | Self-reference, junction tables, and a visual relationship designer. See [`RELATIONSHIPS.md`](RELATIONSHIPS.md). |
| Rich picker | Done | Choice view, display fields, dynamic filter, inline create. |
| Related records | Done | Related-record panels with contextual creation. |
| Records tools | Done | Bulk link; duplicates with a safe merge. |
| Shared datasets | Done | Published fields only. Cross-base links are one-way. Visibility is checked on every write, and cross-organisation links are refused. |
| Conditional lookups, rollups and counts | Done | |
| Formula compatibility | Done | Airtable formula additions. |
| Reversible field changes | Done | Dependency warnings before deleting a field; restorable deleted fields. |
| Performance | Preserved | 200k rows: grid page 61 ms, filter 132 ms, search 921 ms, formula sort 3045 ms ([`PERFORMANCE.md`](PERFORMANCE.md)). |
| **AI Connections** | Done | One screen with OpenAI, Claude, Gemini and Grok cards: auth method, capabilities, Test, Manage, Disconnect. Guided MCP setup. Organisation keys are optional, encrypted, verified spend-free and need opt-in. No cookie or CLI-token use. MCP is described as a tool connection, never as background inference. External-client tasks use `claim_agent_task` / `submit_agent_task_result` with review and lease expiry. |
| AI System Architect | **Partial** | New deterministic system advisor: missing relationships, text dates and numbers, similar options, isolated tables, duplicates. It offers one-click reversible fixes, and the MCP tool `suggest_improvements`. The editable blueprint document was not built. |
| Application Studio | Done (scoped) | Engine form block (`formViewId`), validated by the architect. |
| Automation and agents | Done | Triggers on form submitted and on record updated (with watched link fields). New `request_approval` step pauses a run until an approver decides, then resumes or cancels it. |
| Industry acceptance (`industry-systems.test.ts`, 10 tests) | All three systems tested for: installing with passing checks; public and organisation forms; forged ids and duplicates refused; line items and nested creation; conditional counts and rollups; approval workflows; and a second organisation unable to reach records or forms by id. |
| Failure modes (platform suites shared by every system) | Concurrent writers (`relational-studio`, `automation-reliability`); transactional rollback (`forms-engine`, `architect`); interrupted or expired work recovered (`agent-workforce`, `ai-connections` external-task lease); provider failure with no paid fallback (`ai-router`); response limits and upload type checks (`forms-engine`, `forms-automations`; upload size and storage quotas are implemented but not covered by a test); token revocation (`mcp`, `auth`, `platform-security`). These suites run on generic tables, not on the three industry templates. |
| Playwright E2E (production build, fresh demo seed) | 24 of 24, including 3 new V1.1 journeys. One settings-page flake was seen once; it did not reproduce in 6 isolated runs or a full 24/24 re-run. |
| `pnpm audit --prod` | 0 known vulnerabilities |
| Production build | Passed |
| Upgrade rehearsal 1.0.0 → 1.1.0 | 120 → 123 tables; no existing row changed; 27 migrations |
| Docker clean install of the release commit | Passed: build, up, 27 migrations, setup with token, template, jobs (200), backup. Backup checksum OK, and restoring into a scratch database returned 27 migrations and the records. Fixed during this check: the first backup could run before migrations and write an empty dump. It now waits for them. |
| Live MCP OAuth (local production build) | Passed: discovery, dynamic client registration, PKCE with browser login and consent, token, `initialize`, `tools/list`, `list_bases`. A write without the scope is refused. |

## Restore point and rollback

- **Database:** migration 0026 is additive. To roll back, use Neon point-in-time restore to the pre-deploy time recorded in the tracker.
- **Application:** Vercel instant rollback to the 1.0.0 deployment (commit 00386b4).
- This session has no direct Neon access, so no manual snapshot was taken. The restore point is the recorded timestamp plus Neon's point-in-time history.

## Outstanding external approvals and configuration

- **OpenAI Sign in with ChatGPT** client approval (`OPENAI_SIWC_CLIENT_ID`) for hosted ChatGPT-plan inference.
- **Live provider inference was not verified.** No subscription client credentials or approved keys were available, and metered keys were deliberately not requested.
- **`SECRET_ENCRYPTION_KEY`** must be set on the hosted project. It is needed for organisation keys and sync tokens.
- **A mail provider** for real email (see `EMAIL.md`).
- **Authenticated production browser checks** need a production login. Hosted signup is invitation-only.
- **Git tag and GitHub release:** this session cannot push tags or create releases. To publish them:

```bash
git tag -a v1.1.0 -m "Bang On OS 1.1.0" <release commit> && git push origin v1.1.0
```
