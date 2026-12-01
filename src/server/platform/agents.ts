/**
 * Business AI agents (in-app only). Each agent has a name, role, instructions and a set of tables.
 * It runs the configured AI provider (via the provider-neutral router) with tools that READ records using the chatting user's own permissions, and PROPOSE
 * writes (create / update / comment), which land in the approval queue — nothing is written until a
 * person approves it, and approval executes with the approver's permissions. No email, chat-app or
 * external sends. Transcripts are append-only and replayed unchanged.
 */
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { agentMessages, agentThreads, baseAgents, baseApprovals, baseTables } from "@/db/schema";
import { cellText } from "@/lib/platform/cell-text";
import { coerceValue, isComputed, type FieldDefLite } from "@/lib/platform/fields";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { forbidden, invalid, notFound } from "../errors";
import { atLeast, baseAccess, requireRole } from "./access";
import { fileApproval } from "./approvals";
import { runView } from "./query";
import { __setTestAdapter, complete } from "../ai/router";
import { legacyClientAdapter } from "../ai/legacy-client";
import type { AiBlock, AiMessage, AiTool, ProviderId } from "../ai/types";
import { composioConfigured, isReadTool, listAppTools, myConnections, runAppTool } from "../integrations/composio";

const MAX_STEPS = 8;
const MAX_THREAD_MESSAGES = 120;
/** Stored transcript block (kept in the original on-disk shape so existing conversations replay unchanged). */
type StoredBlock = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };
type Msg = { role: "user" | "assistant"; content: string | StoredBlock[] };
/** Test seam: inject a fake model client (MOCK-ONLY tests). */
export function __setAgentClient(c: unknown) { __setTestAdapter(c ? legacyClientAdapter(c) : null); }

const toNeutral = (m: Msg): AiMessage => ({ role: m.role, content: typeof m.content === "string" ? m.content : m.content.flatMap((b): AiBlock[] =>
  b.type === "text" ? [{ type: "text", text: b.text ?? "" }]
  : b.type === "tool_use" ? [{ type: "tool_use", id: String(b.id), name: String(b.name), input: b.input ?? {} }]
  : b.type === "tool_result" ? [{ type: "tool_result", toolUseId: String(b.tool_use_id), content: typeof b.content === "string" ? b.content : JSON.stringify(b.content), isError: !!b.is_error }]
  : []) });
const toStored = (blocks: AiBlock[]): StoredBlock[] => blocks.map((b) =>
  b.type === "tool_result" ? { type: "tool_result", tool_use_id: b.toolUseId, content: b.content, ...(b.isError ? { is_error: true } : {}) }
  : b.type === "tool_use" ? { type: "tool_use", id: b.id, name: b.name, input: b.input }
  : b.type === "text" ? { type: "text", text: b.text } : { type: b.type });
/** Agent provider preference → router provider ("claude" keeps meaning the Claude API where an owner enabled it). */
const preferFor = (p?: string | null): ProviderId | null => p === "chatgpt" ? "chatgpt" : p === "claude" ? "anthropic_api" : p === "private" ? "private" : null;

// ───────── Agent CRUD ─────────
export async function listAgents(ctx: Ctx, baseId: string) {
  await baseAccess(ctx, baseId);
  return (await db.select().from(baseAgents).where(and(eq(baseAgents.baseId, baseId), eq(baseAgents.orgId, ctx.orgId), isNull(baseAgents.archivedAt))).orderBy(asc(baseAgents.createdAt))).filter((a) => a.role !== ASSISTANT_ROLE);
}

// ───────── The always-available Assistant (one per base) ─────────
export const ASSISTANT_ROLE = "__assistant__";
/**
 * The base's built-in assistant: sees every table of THIS base only, reads with the chatting person's own
 * permissions, and turns every change into a proposal that person applies (or that a creator applies,
 * for structure changes). Created on first use; it never has more access than the person using it.
 */
export async function ensureAssistant(ctx: Ctx, baseId: string) {
  const access = await baseAccess(ctx, baseId);
  if (ctx.platformRole === "portal") throw forbidden("The assistant isn't available in client portals.");
  const [found] = await db.select().from(baseAgents).where(and(eq(baseAgents.baseId, baseId), eq(baseAgents.orgId, ctx.orgId), eq(baseAgents.role, ASSISTANT_ROLE), isNull(baseAgents.archivedAt))).limit(1);
  if (found) return { agent: found, role: access.role };
  const [row] = await db.insert(baseAgents).values({ orgId: ctx.orgId, baseId, name: "Assistant", emoji: "✨", color: "blue", role: ASSISTANT_ROLE, tableIds: [], canPropose: true, createdBy: ctx.userId,
    instructions: "You are the built-in assistant for this base. Answer questions from the records, summarise, find problems (overdue, missing owners, duplicates), and propose precise changes when asked. Prefer one clear proposal per change. Name the records you used." }).returning();
  return { agent: row, role: access.role };
}
export async function saveAgent(ctx: Ctx, baseId: string, input: { id?: string; name: string; emoji?: string; color?: string; role?: string; instructions: string; tableIds: string[]; canPropose: boolean; provider?: string }) {
  requireRole(await baseAccess(ctx, baseId), "creator", "manage agents");
  if (!input.name?.trim()) throw invalid("Name the agent.");
  if ((input.instructions ?? "").length > 8000) throw invalid("Keep instructions under 8,000 characters.");
  const tables = await db.select({ id: baseTables.id }).from(baseTables).where(and(eq(baseTables.baseId, baseId), isNull(baseTables.archivedAt)));
  const tableIds = (input.tableIds ?? []).filter((t) => tables.some((x) => x.id === t));
  const values = { name: input.name.trim().slice(0, 60), emoji: (input.emoji || "🤖").slice(0, 4), color: input.color || "blue", role: input.role?.slice(0, 120) || null, instructions: input.instructions ?? "", tableIds, canPropose: !!input.canPropose, provider: input.provider === "chatgpt" ? "chatgpt" : "claude", updatedAt: new Date() };
  if (input.id) {
    const [row] = await db.update(baseAgents).set(values).where(and(eq(baseAgents.id, input.id), eq(baseAgents.baseId, baseId), eq(baseAgents.orgId, ctx.orgId))).returning();
    if (!row) throw notFound(); await audit(db, ctx, "update_agent", "base_agents", row.id, { meta: { name: row.name } }); return row;
  }
  const [row] = await db.insert(baseAgents).values({ ...values, orgId: ctx.orgId, baseId, createdBy: ctx.userId }).returning();
  await audit(db, ctx, "create_agent", "base_agents", row.id, { meta: { name: row.name } });
  return row;
}
export async function deleteAgent(ctx: Ctx, id: string) {
  const [a] = await db.select().from(baseAgents).where(and(eq(baseAgents.id, id), eq(baseAgents.orgId, ctx.orgId))).limit(1);
  if (!a) throw notFound();
  requireRole(await baseAccess(ctx, a.baseId), "creator", "manage agents");
  await db.update(baseAgents).set({ archivedAt: new Date() }).where(eq(baseAgents.id, id));
  await audit(db, ctx, "delete_agent", "base_agents", id, { meta: { name: a.name } });
}

async function agentContext(ctx: Ctx, agentId: string) {
  const [agent] = await db.select().from(baseAgents).where(and(eq(baseAgents.id, agentId), eq(baseAgents.orgId, ctx.orgId), isNull(baseAgents.archivedAt))).limit(1);
  if (!agent) throw notFound("Agent not found.");
  const { role } = await baseAccess(ctx, agent.baseId);
  const all = await db.select().from(baseTables).where(and(eq(baseTables.baseId, agent.baseId), isNull(baseTables.archivedAt)));
  const tables = agent.tableIds.length ? all.filter((t) => agent.tableIds.includes(t.id)) : all;
  return { agent, role, tables };
}

// ───────── Threads ─────────
export async function listThreads(ctx: Ctx, agentId: string) {
  await agentContext(ctx, agentId);
  return db.select().from(agentThreads).where(and(eq(agentThreads.agentId, agentId), eq(agentThreads.userId, ctx.userId))).orderBy(desc(agentThreads.updatedAt)).limit(50);
}
export type ChatItem = { id: string; kind: "user" | "assistant" | "activity"; text: string };
export async function getThread(ctx: Ctx, threadId: string) {
  const [t] = await db.select().from(agentThreads).where(and(eq(agentThreads.id, threadId), eq(agentThreads.orgId, ctx.orgId))).limit(1);
  if (!t || t.userId !== ctx.userId) throw notFound("Conversation not found.");
  const { agent } = await agentContext(ctx, t.agentId);
  const msgs = await db.select().from(agentMessages).where(eq(agentMessages.threadId, threadId)).orderBy(asc(agentMessages.createdAt));
  const items: ChatItem[] = [];
  for (const m of msgs) {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content as { type: string; text?: string; name?: string; input?: Record<string, unknown> }[]);
    for (const [i, b] of blocks.entries()) {
      if (m.role === "user" && b.type === "text") items.push({ id: `${m.id}:${i}`, kind: "user", text: b.text ?? "" });
      else if (m.role === "assistant" && b.type === "text" && b.text?.trim()) items.push({ id: `${m.id}:${i}`, kind: "assistant", text: b.text });
      else if (m.role === "assistant" && b.type === "tool_use") items.push({ id: `${m.id}:${i}`, kind: "activity", text: describeTool(b.name ?? "", b.input ?? {}) });
    }
  }
  const proposals = await db.select().from(baseApprovals).where(and(eq(baseApprovals.threadId, threadId), eq(baseApprovals.orgId, ctx.orgId))).orderBy(asc(baseApprovals.createdAt));
  return { thread: t, agent, items, proposals: proposals.map((p) => ({ id: p.id, kind: p.kind, summary: p.summary, status: p.status, result: p.result })) };
}
function describeTool(name: string, input: Record<string, unknown>) {
  if (name === "search_records") return `Searched ${input.table}${input.query ? ` for “${input.query}”` : ""}`;
  if (name === "get_record") return `Opened a record in ${input.table}`;
  if (name === "list_tables") return "Looked at the base structure";
  if (name === "list_connected_apps") return "Checked your connected apps";
  if (name === "list_app_actions") return `Looked up what it can do in ${input.app}`;
  if (name === "use_app") return isReadTool(String(input.action ?? "")) ? `Read from ${String(input.action).split("_")[0].toLowerCase()} (${input.action})` : `Proposed app action ${input.action} — waiting for your approval`;
  if (name === "propose_add_field") return `Proposed a new field “${input.name}” — waiting for approval`;
  if (name === "propose_add_table") return `Proposed a new table “${input.name}” — waiting for approval`;
  if (name.startsWith("propose_")) return `Proposed: ${name.replace("propose_", "").replace("_", " ")} — waiting for your approval`;
  return name;
}

// ───────── Tools ─────────
const pairs = { type: "array", items: { type: "object", properties: { field: { type: "string" }, value: { type: "string" } }, required: ["field", "value"], additionalProperties: false } };
function toolDefs(canPropose: boolean, apps = false): AiTool[] {
  const t = (name: string, description: string, properties: Record<string, unknown>, required: string[]): AiTool =>
    ({ name, description, inputSchema: { type: "object", properties, required, additionalProperties: false } });
  const read = [
    t("list_tables", "List the tables you can use, with their fields, field types and select options.", {}, []),
    t("search_records", "Find records in a table. Returns up to `limit` rows (max 25) with ids and field values as text. Use an empty query to list.", { table: { type: "string" }, query: { type: "string" }, limit: { type: "integer" } }, ["table", "query", "limit"]),
    t("get_record", "Get every visible field of one record.", { table: { type: "string" }, record_id: { type: "string" } }, ["table", "record_id"]),
  ];
  const appTools = apps ? [
    t("list_connected_apps", "List the outside apps (Gmail, Slack, HubSpot…) the person you're talking with has connected.", {}, []),
    t("list_app_actions", "List the actions available for one connected app (by its slug from list_connected_apps). Read actions run immediately; others need the person's approval.", { app: { type: "string" } }, ["app"]),
    t("use_app", "Run an app action with the person's own connected account. `arguments` is a JSON object as a string, matching the action's parameters. Read-only actions (list/get/search/fetch) run now; anything that sends, creates, changes or deletes is filed for the person's approval instead.", { action: { type: "string" }, arguments: { type: "string" }, reason: { type: "string" } }, ["action", "arguments", "reason"]),
  ] : [];
  if (!canPropose) return [...read, ...appTools];
  return [...read, ...appTools,
    t("propose_create_record", "Propose creating a record. It is NOT created until the user approves. Values are field name → text.", { table: { type: "string" }, values: pairs, reason: { type: "string" } }, ["table", "values", "reason"]),
    t("propose_update_record", "Propose changing fields on a record. It is NOT changed until the user approves.", { table: { type: "string" }, record_id: { type: "string" }, values: pairs, reason: { type: "string" } }, ["table", "record_id", "values", "reason"]),
    t("propose_comment", "Propose adding a comment to a record. It is NOT posted until the user approves.", { record_id: { type: "string" }, body: { type: "string" } }, ["record_id", "body"]),
    t("propose_add_field", "Propose adding a field (column) to a table. Types: singleLineText, longText, number, currency, percent, checkbox, singleSelect, multipleSelects, date, dateTime, email, url, phone, rating. `choices` only for selects (comma separated). Needs creator access to apply.", { table: { type: "string" }, name: { type: "string" }, type: { type: "string" }, choices: { type: "string" }, reason: { type: "string" } }, ["table", "name", "type", "choices", "reason"]),
    t("propose_add_table", "Propose adding a new table to this base with simple fields (name:type pairs, comma separated, e.g. \"Name:singleLineText, Due:date\"). Needs creator access to apply.", { name: { type: "string" }, fields: { type: "string" }, reason: { type: "string" } }, ["name", "fields", "reason"]),
  ];
}

type ToolCtx = { ctx: Ctx; role: string; agent: typeof baseAgents.$inferSelect; tables: (typeof baseTables.$inferSelect)[]; threadId: string };
async function runTool(tc: ToolCtx, name: string, input: Record<string, unknown>): Promise<string> {
  const table = (n: unknown) => { const t = tc.tables.find((x) => x.name.toLowerCase() === String(n ?? "").toLowerCase() || x.id === n); if (!t) throw invalid(`No table “${n}” is available to you. Call list_tables.`); return t; };
  const fieldsFor = async (tableId: string) => (await runView(tc.ctx, tc.role, tableId, {}, { recordIds: [] })).fields;
  const toValues = (fields: FieldDefLite[], pairsIn: unknown) => {
    const out: Record<string, unknown> = {}; const errors: string[] = [];
    for (const { field, value } of (pairsIn as { field: string; value: string }[]) ?? []) {
      const f = fields.find((x) => x.name.toLowerCase() === String(field).toLowerCase());
      if (!f) { errors.push(`unknown field “${field}”`); continue; }
      if (isComputed(f.type) || ["link", "user", "attachment", "button"].includes(f.type)) { errors.push(`“${f.name}” can't be set directly`); continue; }
      const v = f.type === "multipleSelects" ? value.split(",").map((s) => s.trim()).filter(Boolean) : value === "" ? null : value;
      try { coerceValue(f, v); out[f.id] = v; } catch (e) { errors.push((e as Error).message); }
    }
    if (errors.length) throw invalid(`Not proposed: ${errors.join("; ")}`);
    if (!Object.keys(out).length) throw invalid("No values to propose.");
    return out;
  };
  if (name === "list_tables") {
    const out = [];
    for (const t of tc.tables) { const fs = await fieldsFor(t.id); out.push(`# ${t.name}\n${fs.map((f) => `- ${f.name} (${f.type}${f.options.choices?.length ? `: ${f.options.choices.map((c) => c.name).join(" | ")}` : ""})`).join("\n")}`); }
    return out.join("\n\n");
  }
  if (name === "search_records" || name === "get_record") {
    const t = table(input.table);
    const v = await runView(tc.ctx, tc.role, t.id, {}, name === "get_record" ? { recordIds: [String(input.record_id)] } : { search: String(input.query ?? "") });
    const limit = name === "get_record" ? 1 : Math.min(Math.max(Number(input.limit) || 10, 1), 25);
    if (!v.rows.length) return name === "get_record" ? "Record not found (or not visible to this user)." : "No matching records.";
    return `${v.rows.length} match(es)${v.rows.length > limit ? `, showing ${limit}` : ""}:\n` + v.rows.slice(0, limit).map((r) => `- id ${r.id}: ${v.fields.map((f) => `${f.name}: ${cellText(f, r.values[f.id]) || "—"}`).join("; ")}`).join("\n");
  }
  if (name === "list_connected_apps") {
    const cs = (await myConnections(tc.ctx)).filter((c) => c.status === "ACTIVE");
    return cs.length ? `Connected apps: ${[...new Set(cs.map((c) => c.toolkit))].join(", ")}` : "The person hasn't connected any apps yet. They can connect them in Settings → Connected apps.";
  }
  if (name === "list_app_actions") {
    const tools = await listAppTools(String(input.app ?? ""));
    return tools.slice(0, 60).map((x) => `- ${x.slug}${x.readOnly ? " (read)" : " (needs approval)"}: ${x.description.slice(0, 160)}`).join("\n") || "No actions found for that app.";
  }
  if (name === "use_app") {
    const action = String(input.action ?? ""); let args: Record<string, unknown> = {};
    try { args = input.arguments ? JSON.parse(String(input.arguments)) : {}; } catch { throw invalid("`arguments` must be a JSON object string."); }
    if (isReadTool(action)) { const data = await runAppTool(tc.ctx, action, args); return JSON.stringify(data).slice(0, 12_000); }
    if (!tc.agent.canPropose) return "This agent is read-only, so it can't ask to run app actions that send or change things. Explain what you would do instead.";
    const a = await fileApproval({ orgId: tc.ctx.orgId, baseId: tc.agent.baseId, source: "agent", sourceId: tc.agent.id, threadId: tc.threadId, requestedBy: tc.ctx.userId, kind: "app_action", payload: { action, arguments: args }, summary: `${action}: ${String(input.reason ?? "").slice(0, 200)} — runs with your connected account` });
    return `Proposal ${a.id} filed. Only the person you're talking with can approve it, because it uses their own connected account.`;
  }
  if (!tc.agent.canPropose) throw forbidden("This agent is read-only.");
  if (!atLeast(tc.role, "editor")) return "The user has read/comment access only, so changes can't be proposed on their behalf. Explain what you would change instead.";
  const base = { orgId: tc.ctx.orgId, baseId: tc.agent.baseId, source: "agent" as const, sourceId: tc.agent.id, threadId: tc.threadId, requestedBy: tc.ctx.userId };
  if (name === "propose_create_record") {
    const t = table(input.table); const fs = await fieldsFor(t.id); const values = toValues(fs, input.values);
    const a = await fileApproval({ ...base, kind: "create_record", payload: { tableId: t.id, values }, summary: `Create in ${t.name}: ${Object.entries(values).map(([k, v]) => `${fs.find((f) => f.id === k)?.name} = ${String(v)}`).join(", ").slice(0, 300)} — ${String(input.reason ?? "")}` });
    return `Proposal ${a.id} filed. Tell the user it is waiting for their approval.`;
  }
  if (name === "propose_update_record") {
    const t = table(input.table); const fs = await fieldsFor(t.id);
    const exists = await runView(tc.ctx, tc.role, t.id, {}, { recordIds: [String(input.record_id)] });
    if (!exists.rows.length) throw invalid("That record doesn't exist in this table.");
    const values = toValues(fs, input.values);
    const title = cellText(fs[0], exists.rows[0].values[fs[0].id]);
    const a = await fileApproval({ ...base, kind: "update_record", payload: { recordId: String(input.record_id), values }, summary: `Update “${title}” in ${t.name}: ${Object.entries(values).map(([k, v]) => `${fs.find((f) => f.id === k)?.name} → ${String(v)}`).join(", ").slice(0, 300)} — ${String(input.reason ?? "")}` });
    return `Proposal ${a.id} filed. Tell the user it is waiting for their approval.`;
  }
  if (name === "propose_add_field" || name === "propose_add_table") {
    if (!atLeast(tc.role, "creator")) return "Changing the base's structure needs creator access, which this person doesn't have. Suggest they ask a creator.";
    const OK_T = ["singleLineText", "longText", "number", "currency", "percent", "checkbox", "singleSelect", "multipleSelects", "date", "dateTime", "email", "url", "phone", "rating"];
    if (name === "propose_add_field") {
      const t = table(input.table); const type = String(input.type);
      if (!OK_T.includes(type)) throw invalid(`Unsupported field type “${type}”.`);
      const choices = String(input.choices ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 50);
      const fname = String(input.name ?? "").trim().slice(0, 120); if (!fname) throw invalid("Name the field.");
      const a = await fileApproval({ orgId: tc.ctx.orgId, baseId: tc.agent.baseId, source: "agent", sourceId: tc.agent.id, threadId: tc.threadId, requestedBy: tc.ctx.userId, kind: "create_field", payload: { tableId: t.id, name: fname, type, choices }, summary: `Add field “${fname}” (${type}${choices.length ? `: ${choices.join(", ")}` : ""}) to ${t.name}` });
      return `Proposal ${a.id} filed — waiting for approval.`;
    }
    const tname = String(input.name ?? "").trim().slice(0, 120); if (!tname) throw invalid("Name the table.");
    const fields = String(input.fields ?? "").split(",").map((x) => { const [n, ty] = x.split(":").map((y) => y.trim()); return { name: n, type: OK_T.includes(ty) ? ty : "singleLineText" }; }).filter((f) => f.name).slice(0, 30);
    if (fields[0]?.type !== "singleLineText") fields.unshift({ name: "Name", type: "singleLineText" }); // primary field is text
    const a = await fileApproval({ orgId: tc.ctx.orgId, baseId: tc.agent.baseId, source: "agent", sourceId: tc.agent.id, threadId: tc.threadId, requestedBy: tc.ctx.userId, kind: "create_table", payload: { name: tname, fields }, summary: `Add table “${tname}” with ${fields.map((f) => `${f.name} (${f.type})`).join(", ") || "a Name field"}` });
    return `Proposal ${a.id} filed — waiting for approval.`;
  }
  if (name === "propose_comment") {
    const body = String(input.body ?? "").trim(); if (!body) throw invalid("Empty comment.");
    let found = false;
    for (const t of tc.tables) if ((await runView(tc.ctx, tc.role, t.id, {}, { recordIds: [String(input.record_id)] })).rows.length) { found = true; break; }
    if (!found) throw invalid("That record isn't in a table you can use.");
    const a = await fileApproval({ ...base, kind: "add_comment", payload: { recordId: String(input.record_id), body }, summary: `Comment: “${body.slice(0, 200)}”` });
    return `Proposal ${a.id} filed. Tell the user it is waiting for their approval.`;
  }
  throw invalid(`Unknown tool ${name}`);
}

function systemPrompt(agent: typeof baseAgents.$inferSelect, tables: { name: string }[], user: Ctx, apps = false) {
  return [
    agent.role === ASSISTANT_ROLE ? `You are the Bang On OS assistant for this base. You only know about and can act on this base. You are talking with ${user.name}.` : `You are “${agent.name}”${agent.role ? `, ${agent.role}` : ""}, an AI teammate inside the user's business workspace. You are talking with ${user.name}.`,
    agent.instructions ? `Your instructions from the workspace:\n${agent.instructions}` : "",
    `Tables you can use: ${tables.map((t) => t.name).join(", ")}.`,
    "Ground every statement in records you have looked up with your tools; name the records you used. Never invent figures, names, dates, prices or terms — if data is missing, say so.",
    agent.canPropose ? "You cannot change data directly. To change anything, call a propose_ tool; the user approves or rejects it. Propose only what the user asked for or clearly agreed to." : "You are read-only: explain what should change rather than proposing changes.",
    apps ? "You can read from the person's connected apps. Anything that sends, creates, changes or deletes in an outside app is only a proposal the person must approve. Never move money, sign contracts or message people without that approval." : "You only work inside this app: you can't send emails or messages, contact people, move money, sign or send contracts.",
    "Be concise and practical. Use short lists for multiple items.",
  ].filter(Boolean).join("\n\n");
}

/** Send a user message and run the agent loop. Returns the thread id. */
export type LoopHooks = {
  provider?: string;
  /** Extra tools (e.g. handoffs for background tasks) and their handler; return null if not handled. */
  extraTools?: AiTool[]; extraRunTool?: (name: string, input: Record<string, unknown>) => Promise<string | null>;
  /** Checked before every model call: true stops the loop (cancellation). */
  shouldStop?: () => Promise<boolean>;
  /** Appended to the system prompt (persistent knowledge, task brief). */
  systemSuffix?: string;
  maxSteps?: number;
  /** Called after each completed model step (checkpointing). */
  onStep?: (step: number) => Promise<void>;
  /** Background tasks write to their own thread owned by the delegating person. */
  allowThreadOf?: string;
};
export async function sendAgentMessage(ctx: Ctx, agentId: string, threadId: string | null, text: string, opts: LoopHooks = {}) {
  const { agent, role, tables } = await agentContext(ctx, agentId);
  const body = text.trim();
  if (!body || body.length > 8000) throw invalid("Messages must be 1–8,000 characters.");
  let tid = threadId;
  if (tid) {
    const [t] = await db.select().from(agentThreads).where(and(eq(agentThreads.id, tid), eq(agentThreads.agentId, agentId))).limit(1);
    if (!t || t.userId !== ctx.userId) throw notFound("Conversation not found.");
  } else {
    const [t] = await db.insert(agentThreads).values({ orgId: ctx.orgId, agentId, userId: ctx.userId, title: body.slice(0, 80) }).returning();
    tid = t.id;
  }
  const history = await db.select().from(agentMessages).where(eq(agentMessages.threadId, tid)).orderBy(asc(agentMessages.createdAt));
  if (history.length >= MAX_THREAD_MESSAGES) throw invalid("This conversation is full — start a new one.");
  const messages: Msg[] = history.map((m) => ({ role: m.role, content: m.content }) as Msg);
  const save = async (m: Msg) => { messages.push(m); await db.insert(agentMessages).values({ orgId: ctx.orgId, threadId: tid!, role: m.role, content: m.content as unknown }); };
  await save({ role: "user", content: [{ type: "text", text: body }] });
  const apps = composioConfigured();
  const tools = [...toolDefs(agent.canPropose, apps), ...(opts.extraTools ?? [])];
  const tc: ToolCtx = { ctx, role, agent, tables, threadId: tid };
  const system = systemPrompt(agent, tables, ctx, apps) + (opts.systemSuffix ? `\n\n${opts.systemSuffix}` : "");
  let stopped = false;
  for (let step = 0; step < (opts.maxSteps ?? MAX_STEPS); step++) {
    if (opts.shouldStop && await opts.shouldStop()) { stopped = true; break; }
    const res = await complete(ctx, { purpose: agent.role === ASSISTANT_ROLE ? "assistant" : "agent", maxTokens: 16000, system, tools, messages: messages.map(toNeutral) }, { prefer: preferFor(opts.provider ?? agent.provider) });
    await save({ role: "assistant", content: toStored(res.content.length ? res.content : [{ type: "text", text: "(No reply.)" }]) });
    await opts.onStep?.(step); // every model call counts toward budgets and extends the task lease
    if (res.stopReason === "refusal") break;
    if (res.stopReason === "pause") continue;
    const uses = res.content.filter((b): b is Extract<AiBlock, { type: "tool_use" }> => b.type === "tool_use");
    if (res.stopReason !== "tool_use" || !uses.length) break;
    const results: AiBlock[] = [];
    for (const u of uses) {
      try {
        const input = (u.input ?? {}) as Record<string, unknown>;
        const extra = opts.extraRunTool ? await opts.extraRunTool(u.name, input) : null;
        results.push({ type: "tool_result", toolUseId: u.id, content: extra ?? await runTool(tc, u.name, input) });
      } catch (e) { results.push({ type: "tool_result", toolUseId: u.id, content: String((e as Error).message ?? e).slice(0, 1000), isError: true }); }
    }
    await save({ role: "user", content: toStored(results) });
  }
  await db.update(agentThreads).set({ updatedAt: new Date() }).where(eq(agentThreads.id, tid));
  const last = [...messages].reverse().find((m) => m.role === "assistant");
  const reply = typeof last?.content === "string" ? last.content : (last?.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim();
  return { threadId: tid, stopped, reply };
}


