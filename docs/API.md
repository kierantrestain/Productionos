# REST API v2

A small, token-authenticated REST API over bases, tables and records. It uses the same permission-checked
service layer as the app. Code: `src/app/api/v2/**`, `src/server/platform/api-v2.ts`.

## Authentication

- Personal access tokens (`pat_…`) are created in Settings → API & access tokens, by **owners and creators** only,
  from a signed-in session. Send them as `Authorization: Bearer pat_…`. Only the token's SHA-256 is stored.
- A token acts as its creator's **live** identity in the organisation where it was created. On top of that it has:
  - **scopes** (below);
  - a **role ceiling** (`reader`, `commenter`, `editor`, `creator` or `owner`, never above the creator's
    role). It applies to the workspace role and to every base role. If unset, it defaults to `editor` for
    tokens with write or run scopes and `reader` otherwise;
  - an optional **base allow-list**;
  - an **expiry** of 1–366 days (default 90), and revocation.
- Removing, suspending or demoting the creator narrows or disables the token immediately. Creating and
  revoking tokens is audited.

Error responses use the shape `{ "error": { "type": "...", "message": "..." } }`. Types include
`AUTHENTICATION_REQUIRED`, `INVALID_TOKEN`, `TOKEN_EXPIRED` (401), `INSUFFICIENT_SCOPE` and `FORBIDDEN` (403),
and `NOT_FOUND` (404). Validation errors return 422 and conflicts return 409.

## Endpoints

| Method and path | Scope | Notes |
|---|---|---|
| `GET /api/v2/bases` | `bases:read` | Bases you can access, with `permissionLevel` |
| `GET /api/v2/bases/{baseId}/tables` | `schema:read` | Tables, visible fields (with select choices or linked table) and views |
| `GET /api/v2/tables/{tableId}/records` | `records:read` | Query parameters: `view` (id or name), `search`, `pageSize` (max 100, default 100), `offset`, `fields[]` |
| `POST /api/v2/tables/{tableId}/records` | `records:write` | Body `{ "records": [{ "fields": { … } }] }` (1–50) or a single `{ "fields": … }`. Returns 201. |
| `GET /api/v2/tables/{tableId}/records/{recordId}` | `records:read` | |
| `PATCH /api/v2/tables/{tableId}/records/{recordId}` | `records:write` | Body `{ "fields": { … } }`. Fields you do not mention are unchanged. |
| `DELETE /api/v2/tables/{tableId}/records/{recordId}` | `records:write` | Moves the record to the table's recycle bin, subject to table and record permissions |
| `POST /api/v2/tables/{tableId}/fields` | `schema:write` | Body `{ "name", "type", "options"?, "description"? }`. Needs creator access (and a role ceiling of at least `creator`). Returns 201. |
| `GET /api/v2/apps` | `apps:read` | Apps you can open: id, name, slug, base, audience, published |
| `POST /api/v2/automations/{automationId}/run` | `automations:run` | Body `{ "recordId", "idempotencyKey"? }`. Runs an enabled automation on one record with your live permissions; repeat calls with the same key run once. Outbound steps still need approval. |
| `GET /api/v2/bases/{baseId}/approvals` | `approvals:read` | Approvals in the base. Deciding an approval is only possible from a signed-in session. |
| `GET /api/v2/agent-tasks` | `tasks:read` | Optional `?status=queued\|running\|done\|failed\|cancelled\|awaiting_review` |
| `POST /api/v2/agent-tasks` | `tasks:write` | Body `{ "agentId", "title", "instructions"? }`. Needs editor access to the agent's base. Returns 201. |
| `GET /api/v2/openapi.json` | none | OpenAPI 3.1 description (no data) |

Records use field **names** as keys. Select values are returned as choice names, and links as record ids.
Table, field and record-level permissions apply to every call, so hidden fields and records are not returned.

For AI clients, use the MCP server instead ([`MCP.md`](MCP.md)), which has its own `mcp_` tokens and scopes.
