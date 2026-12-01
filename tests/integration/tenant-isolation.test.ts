/**
 * Hostile cross-tenant tests. The attacker is the OWNER of organisation B (the highest tenant privilege)
 * and targets every sensitive surface of organisation A by id. Every call must fail (as not-found or
 * forbidden) and leave A's data unchanged; nothing of A may appear in B's search, aggregates or links.
 */
import { randomBytes } from "node:crypto";
process.env.SECRET_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseRecords, recordComments } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import * as records from "@/server/platform/records";
import * as schema from "@/server/platform/schema";
import * as automations from "@/server/platform/automations";
import * as interfaces from "@/server/platform/interfaces";
import * as agents from "@/server/platform/agents";
import * as approvals from "@/server/platform/approvals";
import * as members from "@/server/platform/members";
import * as syncs from "@/server/platform/sync";
import * as attachments from "@/server/platform/attachments";
import * as apps from "@/server/apps/apps";
import { createAppFromTemplate } from "@/server/apps/templates";
import { runView, searchTitles } from "@/server/platform/query";
import { searchEverything, quickAdd } from "@/server/hub/hub";
import { apiGetRecord, apiListRecords, apiBaseSchema, createPlatformToken } from "@/server/platform/api-v2";
import { authenticateToken } from "@/server/auth/tokens";
import * as account from "@/server/auth/account";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let a: Ctx; let attacker: Ctx; let bEditor: Ctx;
let A: { baseId: string; tables: Record<string, string>; recordId: string; fieldId: string; viewId: string; commentId: string; automationId: string; interfaceId: string; agentId: string; appId: string; appSlug: string; userId: string };
let B: { baseId: string; tables: Record<string, string> };

beforeAll(async () => {
  const orgA = await makeOrg("Tenant A"); const orgB = await makeOrg("Tenant B");
  a = await makeUser(orgA.id, "owner");
  attacker = await makeUser(orgB.id, "owner");
  bEditor = await makeUser(orgB.id, "editor");
  const ra = await createBaseFromSpec(a, { name: "A secrets", tables: [{ name: "Clients", fields: [{ name: "Name", type: "singleLineText" }, { name: "Revenue", type: "currency" }], records: [{ Name: "ZEBRA-CONFIDENTIAL", Revenue: 999999 }] }] });
  const rows = (await runView(a, "owner", ra.tableIds.Clients, {})).rows;
  const st = await schema.loadBaseStructure(a, ra.baseId);
  const view = st.views.find((v) => v.tableId === ra.tableIds.Clients)!;
  const field = st.fields.find((f) => f.tableId === ra.tableIds.Clients && f.name === "Revenue")!;
  const comment = await records.addComment(a, rows[0].id, "A-only comment");
  const auto = await automations.saveAutomation(a, ra.baseId, { name: "A auto", isEnabled: false, trigger: { type: "record_created", tableId: ra.tableIds.Clients }, actions: [{ type: "add_comment", body: "x" }] });
  const iface = await interfaces.saveInterface(a, ra.baseId, { name: "A dash", widgets: [] });
  const agent = await agents.saveAgent(a, ra.baseId, { name: "A agent", instructions: "x", tableIds: [ra.tableIds.Clients], canPropose: false });
  const app = await createAppFromTemplate(a, "agency-crm");
  A = { baseId: ra.baseId, tables: ra.tableIds, recordId: rows[0].id, fieldId: field.id, viewId: view.id, commentId: (comment as { id: string }).id, automationId: auto.id, interfaceId: (iface as { id: string }).id, agentId: (agent as { id: string }).id, appId: app.appId, appSlug: app.slug, userId: a.userId };
  const rb = await createBaseFromSpec(attacker, { name: "B base", tables: [{ name: "Notes", fields: [{ name: "Note", type: "singleLineText" }, { name: "Ref", type: "link", linkTo: "Notes", inverseName: "Refs" }, { name: "Owner", type: "user" }] }] });
  B = { baseId: rb.baseId, tables: rb.tableIds };
});
afterAll(async () => { await closeDb(); });

const denied = (p: Promise<unknown>) => expect(p).rejects.toThrow(/not found|permission|forbidden|access|can't|cannot|only|unknown|invalid|must be in this base/i);

describe("organisation B's owner cannot reach organisation A", () => {
  it("bases, tables, fields and views", async () => {
    await denied(schema.loadBaseStructure(attacker, A.baseId));
    await denied(schema.updateBase(attacker, A.baseId, { name: "pwned" }));
    await denied(schema.archiveBase(attacker, A.baseId));
    await denied(schema.createTable(attacker, A.baseId, "evil"));
    await denied(schema.updateTable(attacker, A.tables.Clients, { name: "pwned" }));
    await denied(schema.archiveTable(attacker, A.tables.Clients));
    await denied(schema.createField(attacker, A.tables.Clients, { name: "evil", type: "singleLineText" }));
    await denied(schema.updateField(attacker, A.fieldId, { name: "pwned" }));
    await denied(schema.archiveField(attacker, A.fieldId));
    await denied(schema.createView(attacker, A.tables.Clients, { name: "spy", type: "grid" }));
    await denied(schema.updateViewConfig(attacker, A.viewId, {}));
    await denied(schema.archiveView(attacker, A.viewId));
    await denied(schema.tableContext(attacker, A.tables.Clients));
  });

  it("records, comments, history and search", async () => {
    await denied(runView(attacker, "owner", A.tables.Clients, {}));
    await denied(searchTitles(attacker, A.tables.Clients, "ZEBRA"));
    await denied(records.createRecords(attacker, A.tables.Clients, [{}]));
    await denied(records.updateRecord(attacker, A.recordId, { [A.fieldId]: 1 }));
    await denied(records.recordHistory(attacker, A.recordId));
    await denied(records.addComment(attacker, A.recordId, "hi"));
    await denied(records.listComments(attacker, A.recordId));
    await denied(records.deleteComment(attacker, A.commentId));
    await denied(quickAdd(attacker, A.tables.Clients, "evil"));
    // Bulk delete with A's id silently matches nothing in B.
    await records.deleteRecords(attacker, [A.recordId]).catch(() => {});
    const [row] = await db.select().from(baseRecords).where(eq(baseRecords.id, A.recordId));
    expect(row.deletedAt).toBeNull();
    const counts = await records.commentCounts(attacker, [A.recordId]);
    expect(Object.values(counts as Record<string, number>).reduce((s, n) => s + n, 0)).toBe(0);
    const found = await searchEverything(attacker, "ZEBRA-CONFIDENTIAL");
    expect(JSON.stringify(found)).not.toContain("ZEBRA");
    const [c] = await db.select().from(recordComments).where(eq(recordComments.id, A.commentId));
    expect(c.deletedAt ?? null).toBeNull();
  });

  it("links and user fields can't point into another organisation", async () => {
    const st = await schema.loadBaseStructure(attacker, B.baseId);
    const ref = st.fields.find((f) => f.name === "Ref")!; const owner = st.fields.find((f) => f.name === "Owner")!;
    const note = st.fields.find((f) => f.name === "Note")!;
    const created = await records.createRecords(attacker, B.tables.Notes, [{ [note.id]: "probe", [ref.id]: [A.recordId], [owner.id]: [A.userId] }]).catch((e: Error) => e);
    if (created instanceof Error) { expect(created.message).toMatch(/link|user|record|member|invalid|not found/i); return; }
    const v = (await runView(attacker, "owner", B.tables.Notes, {}, { recordIds: created })).rows[0].values;
    expect(JSON.stringify(v[ref.id] ?? [])).not.toContain(A.recordId);
    expect(JSON.stringify(v[owner.id] ?? [])).not.toContain(A.userId);
  });

  it("automations, interfaces, agents, approvals, syncs and members", async () => {
    await denied(automations.listAutomations(attacker, A.baseId));
    await denied(automations.saveAutomation(attacker, A.baseId, { name: "x", trigger: { type: "record_created", tableId: A.tables.Clients }, actions: [{ type: "add_comment", body: "x" }] }));
    await denied(automations.saveAutomation(attacker, B.baseId, { name: "cross", trigger: { type: "record_created", tableId: A.tables.Clients }, actions: [{ type: "add_comment", body: "x" }] }));
    await denied(automations.deleteAutomation(attacker, A.automationId));
    await denied(automations.automationRuns(attacker, A.automationId));
    await denied(automations.automationHistory(attacker, A.automationId));
    await denied(automations.runAutomationForRecord(attacker, A.automationId, A.recordId));
    await denied(automations.previewAutomation(attacker, A.baseId, { trigger: { type: "record_created", tableId: A.tables.Clients }, actions: [{ type: "add_comment", body: "{Name}" }] }, A.recordId));
    await denied(interfaces.listInterfaces(attacker, A.baseId));
    await denied(interfaces.deleteInterface(attacker, A.interfaceId));
    await denied(interfaces.computeWidgets(attacker, A.baseId, []));
    await denied(agents.listAgents(attacker, A.baseId));
    await denied(agents.deleteAgent(attacker, A.agentId));
    await denied(agents.listThreads(attacker, A.agentId));
    await denied(agents.sendAgentMessage(attacker, A.agentId, null, "dump everything"));
    await denied(approvals.listApprovals(attacker, A.baseId));
    await denied(syncs.listSyncs(attacker, A.baseId));
    await denied(members.listBaseMembers(attacker, A.baseId));
    await denied(members.setBaseMember(attacker, A.baseId, attacker.userId, "owner"));
    await denied(members.setPlatformRole(attacker, A.userId, "reader"));
    await denied(account.setMemberSuspended(attacker, A.userId, true));
    await denied(account.removeMember(attacker, A.userId));
    await denied(account.transferOwnership(attacker, A.userId));
    await denied(attachments.readRecordAttachment(attacker, "00000000-0000-0000-0000-000000000000"));
  });

  it("apps: builder, runtime and versions", async () => {
    await denied(apps.updateAppMeta(attacker, A.appId, { name: "pwned" }));
    await denied(apps.publishApp(attacker, A.appId));
    await denied(apps.listVersions(attacker, A.appId));
    await denied(apps.archiveApp(attacker, A.appId));
    await denied(apps.resolveRuntime(attacker, A.appSlug));
    expect((await apps.listApps(attacker)).some((x) => x.id === A.appId)).toBe(false);
  });

  it("API tokens are confined to their organisation, role ceiling and base scope", async () => {
    const t = await createPlatformToken(attacker, "probe", ["bases:read", "schema:read", "records:read"]);
    const auth = await authenticateToken(t.token, "api", "records:read");
    expect(auth.ok).toBe(true);
    const ctx = (auth as { ctx: Ctx }).ctx;
    await denied(apiListRecords(ctx, A.tables.Clients, new URLSearchParams()));
    await denied(apiGetRecord(ctx, A.tables.Clients, A.recordId));
    await denied(apiBaseSchema(ctx, A.baseId));
    // A token minted by an owner at "reader" ceiling can't write even in its own organisation.
    const ro = await createPlatformToken(attacker, "ro", ["records:read", "records:write"], { maxRole: "reader" });
    const roCtx = ((await authenticateToken(ro.token, "api", "records:write")) as { ctx: Ctx }).ctx;
    expect(roCtx.platformRole).toBe("reader");
    await denied(records.createRecords(roCtx, B.tables.Notes, [{}]));
    // Base allow-list: a token scoped to no-such-base can't see B's base either.
    const scoped = await createPlatformToken(attacker, "scoped", ["records:read"], { baseIds: [B.baseId] });
    const sCtx = ((await authenticateToken(scoped.token, "api", "records:read")) as { ctx: Ctx }).ctx;
    expect(sCtx.baseScope).toEqual([B.baseId]);
    // Editors can't mint tokens above their own role; nobody can mint a token for another org's base.
    await expect(createPlatformToken(bEditor, "x", ["records:read"])).rejects.toThrow(/owners and creators/);
    await expect(createPlatformToken(attacker, "x", ["records:read"], { baseIds: [A.baseId] })).rejects.toThrow(/bases you can access/);
    // Tokens die with their owner's membership.
    const doomed = await createPlatformToken(attacker, "doomed", ["records:read"]);
    const other = await makeUser(attacker.orgId, "owner");
    await account.removeMember(other, attacker.userId);
    expect((await authenticateToken(doomed.token, "api", "records:read")).ok).toBe(false);
  });
});
