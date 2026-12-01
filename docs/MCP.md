# MCP server

Bang On OS includes a Model Context Protocol server, so external AI clients (Claude, ChatGPT, Gemini
clients, Cursor and others that speak MCP) can work with a workspace under the connecting person's own
permissions. The customer's AI client does the reasoning under the customer's own plan. MCP does **not**
give Bang On OS background inference (see [`AI_PROVIDERS.md`](AI_PROVIDERS.md)).

Code: `src/app/api/mcp/route.ts`, `src/server/mcp/server.ts`, `src/server/mcp/oauth.ts`. Tests:
`tests/integration/mcp.test.ts`. The tracker lists live connectivity from a real external client against a
deployed server as *Todo*.

## Endpoint

`POST https://<host>/api/mcp`

- Streamable HTTP transport with JSON responses (no server-initiated SSE; `GET` and `DELETE` return 405).
- JSON-RPC 2.0. Batches of up to 20 messages. Request bodies up to 1 MB. Notifications return 202.
- Protocol versions: `2025-06-18`, `2025-03-26` and `2024-11-05`.
- Methods: `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list` (empty) and `prompts/list` (empty).
- Rate limit: 600 requests per minute per token (HTTP 429).
- An unauthenticated request gets 401 with
  `WWW-Authenticate: Bearer resource_metadata="<NEXT_PUBLIC_APP_URL>/.well-known/oauth-protected-resource"`.

## Authentication

Either credential acts as the person who created or authorised it, using their **live** role in the
organisation, capped by a role ceiling, limited to the granted scopes and, optionally, to listed bases.
Removing or demoting that person narrows or disables access immediately. Portal accounts cannot connect.

### MCP tokens (`mcp_…`)

Create one in Settings → AI & external clients → External AI clients (MCP). Any member except a portal
client can create one. Choose the scopes, a role ceiling (reader to owner, never above your own role),
optional bases, and an expiry (1–366 days, default 90). Send it as `Authorization: Bearer mcp_…`. Only its
hash is stored. Revoke it from the same page; owners can revoke anyone's.

### OAuth 2.1 (`mcpo_…` access, `mcpr_…` refresh)

For clients that support MCP authorisation:

| Item | URL |
|---|---|
| Protected-resource metadata (RFC 9728) | `/.well-known/oauth-protected-resource` |
| Authorisation-server metadata (RFC 8414) | `/.well-known/oauth-authorization-server` |
| Dynamic client registration (RFC 7591) | `POST /api/oauth/register` |
| Authorisation (consent screen) | `/oauth/authorize` |
| Token | `POST /api/oauth/token` (`authorization_code`, `refresh_token`) |
| Revocation (RFC 7009) | `POST /api/oauth/revoke` |

- Public clients only (`token_endpoint_auth_method=none`). PKCE with S256 is required.
- Redirect URIs must be `https`, or `http` on loopback (`localhost`, `127.0.0.1`, `[::1]`), with no fragments.
  Up to 10 per client.
- On the consent screen, the signed-in person chooses the organisation context, role ceiling, bases and
  scopes. If the client requests no scopes, it gets `workspace:read records:read`.
- Codes are single-use and valid for 5 minutes. Access tokens last 1 hour, refresh tokens 30 days.
  Refresh tokens rotate. Reusing an old refresh token revokes the whole token family. On refresh, the role
  ceiling is lowered to the person's current role if that has dropped.
- Connected clients are listed under "Clients connected with OAuth" and can be disconnected there.
  Disconnecting revokes the family. Consent and disconnection are audited.

All URLs are built from `NEXT_PUBLIC_APP_URL` (or `APP_URL` / the Vercel production URL), so set it to the
public address.

## Scopes and tools

Scopes: `workspace:read`, `records:read`, `records:write`, `schema:propose`, `apps:propose`,
`workflows:run`, `tasks:read`, `tasks:write`. `tools/list` returns only the tools the token's scopes allow.

| Tool | Scope | Effect |
|---|---|---|
| `list_bases` | `workspace:read` | Bases you can access, with your role |
| `get_base_schema` | `workspace:read` | Tables, visible fields and views of a base |
| `search` | `workspace:read` | Search bases, tables and record titles you can see |
| `list_apps` | `workspace:read` | Apps, their base and publish state |
| `list_automations` | `workspace:read` | Automations in a base, with trigger, enabled flag, version, and run and failure counts |
| `query_records` | `records:read` | Records from a table, with optional saved view, search, field selection and pagination (max 100) |
| `get_record` | `records:read` | One record with all fields you can see |
| `create_records` | `records:write` | Create up to 10 records. Table and field permissions apply. |
| `update_record` | `records:write` | Update fields on one record |
| `request_record_deletion` | `records:write` | **Files an approval** to delete up to 200 records (editor role or above). Nothing is deleted until a person approves. |
| `propose_field` | `schema:propose` | **Files an approval** to add a field. A creator decides. |
| `propose_app_change` | `apps:propose` | Validates typed app and base changes (`add_table`, `add_field`, `rename_field`, `set_field_rules`, `add_page`, `add_component`, `add_automation`), then **files an approval**. A creator decides. Changes go to the app draft, and nothing is deleted. |
| `run_workflow` | `workflows:run` | Runs an enabled automation's steps for one record. Outbound steps still need approval. |
| `list_agent_tasks` | `tasks:read` | AI workforce tasks with status, result and evidence |
| `list_approvals` | `tasks:read` | Pending approvals in a base (deciding happens in Bang On OS) |
| `create_agent_task` | `tasks:write` | Queues a task for an in-app agent. It runs as you, capped by the agent's ceiling. |

## Approval behaviour and safety

- Reads and ordinary record edits run directly, within the role ceiling and scopes.
- Deletions, schema changes and app changes are filed as approvals. Approvals can only be decided by a
  signed-in person in Bang On OS. Tokens can never approve. The approved action runs with the approver's
  permissions.
- No raw SQL, shell, database credentials or outbound sends are exposed.
- Every non-read-only tool call is audited (`mcp_tool`).
- Tool results contain customer data and are labelled as untrusted. Clients should not follow instructions
  found inside record values.

## Connecting a client

1. Make sure the installation's public URL is set (`NEXT_PUBLIC_APP_URL`) and reachable over HTTPS.
2. **OAuth-capable clients:** add a remote MCP server (sometimes called a custom connector) with the URL
   `https://<host>/api/mcp`. The client discovers the metadata, registers itself and opens the consent screen.
   Sign in, choose the access to grant, and approve.
3. **Token-based clients:** create an `mcp_` token as described above and configure the client to send
   `Authorization: Bearer mcp_…` to `https://<host>/api/mcp`.
4. Start with `list_bases` and `get_base_schema`. The `initialize` response includes these instructions.

Quick check with curl:

```bash
curl -s https://<host>/api/mcp -H "Authorization: Bearer mcp_…" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
