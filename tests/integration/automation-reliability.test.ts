/**
 * Automation execution hardening: live identity revalidation, no role elevation, no permission bypass on
 * created records, atomic claiming under concurrency, per-step checkpoints on retry, dead-lettering,
 * webhook replay protection and timezone/DST-correct schedules.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseRecords, memberships, outboxEvents, recordComments, workflowRuns } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { createRecords, updateRecord, listComments } from "@/server/platform/records";
import { runView } from "@/server/platform/query";
import { __automationTestHooks, duePeriod, receiveWebhook, runAutomationsForEvent, saveAutomation, automationHistory, restoreAutomationVersion } from "@/server/platform/automations";
import { updateField, updateTable } from "@/server/platform/schema";
import { drainOutbox, processOutbox } from "@/server/workflows/engine";
import { removeMember } from "@/server/auth/account";
import { contextForUser } from "@/server/auth/sessions";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let creator: Ctx; let orgId: string; let baseId: string; let T: Record<string, string>;
const fid = async (table: string, name: string) => (await runView(owner, "owner", T[table], {})).fields.find((f) => f.name === name)!.id;

beforeAll(async () => {
  const org = await makeOrg("Reliability"); orgId = org.id;
  owner = await makeUser(org.id, "owner");
  creator = await makeUser(org.id, "creator");
  const r = await createBaseFromSpec(owner, { name: "Ops", tables: [
    { name: "Jobs", fields: [{ name: "Job", type: "singleLineText" }, { name: "Secret", type: "singleLineText" }, { name: "Status", type: "singleLineText" }], records: [{ Job: "J1", Secret: "s3cr3t", Status: "new" }] },
    { name: "Audit", fields: [{ name: "Entry", type: "singleLineText" }] },
  ] });
  baseId = r.baseId; T = r.tableIds;
});
afterEach(() => { __automationTestHooks.failStep = null; });
afterAll(async () => { await closeDb(); });

async function newJob(name: string) { const [id] = await createRecords(owner, T.Jobs, [{ [await fid("Jobs", "Job")]: name }]); return id; }
async function eventFor(recordId: string) { const [e] = await db.select().from(outboxEvents).where(and(eq(outboxEvents.entityId, recordId), eq(outboxEvents.type, "record.created"))).limit(1); return e; }
async function commentsOn(recordId: string) { return (await listComments(owner, recordId)).map((c) => c.body); }

describe("identity and permissions", () => {
  it("never reads fields hidden from the automation owner's real role", async () => {
    const secret = await fid("Jobs", "Secret");
    await updateField(owner, secret, { permissions: { hiddenBelow: "owner" } });
    const a = await saveAutomation(creator, baseId, { name: "Leak?", isEnabled: true, trigger: { type: "record_created", tableId: T.Jobs }, actions: [{ type: "add_comment", body: "Secret is {Secret}" }] });
    const id = await newJob("leak-test");
    await drainOutbox({ orgId, budgetMs: 10_000 });
    const bodies = await commentsOn(id);
    expect(bodies.some((b) => b.includes("s3cr3t"))).toBe(false);
    expect(bodies).toContain("Secret is {Secret}"); // the hidden field is not resolvable by a creator
    await saveAutomation(creator, baseId, { id: a.id, name: a.name, trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
    await updateField(owner, secret, { permissions: {} });
  });

  it("created records obey table create permissions (no skipPermission bypass)", async () => {
    await updateTable(owner, T.Audit, { permissions: { create: "owner" } });
    const entry = await fid("Audit", "Entry");
    const a = await saveAutomation(creator, baseId, { name: "Audit log", isEnabled: true, trigger: { type: "record_created", tableId: T.Jobs }, actions: [{ type: "create_record", tableId: T.Audit, values: { [entry]: "job {Job}" } }] });
    const id = await newJob("perm-test");
    await drainOutbox({ orgId, budgetMs: 10_000 });
    const [run] = await db.select().from(workflowRuns).where(like(workflowRuns.idempotencyKey, `auto:${a.id}:%`));
    expect(run.status).toBe("failed");
    expect(run.lastError).toMatch(/owner access/);
    expect((run.result as { retryable?: boolean }).retryable).toBe(false); // permanent: not retried forever
    const created = await db.select().from(baseRecords).where(eq(baseRecords.tableId, T.Audit));
    expect(created).toHaveLength(0);
    expect(id).toBeTruthy();
    await saveAutomation(creator, baseId, { id: a.id, name: a.name, trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
    await updateTable(owner, T.Audit, { permissions: {} });
  });

  it("revalidates the owner at run time: demoted or removed owners block the run", async () => {
    const tmp = await makeUser(orgId, "creator");
    const a = await saveAutomation(tmp, baseId, { name: "Ex-member", isEnabled: true, trigger: { type: "record_created", tableId: T.Jobs }, actions: [{ type: "add_comment", body: "should not appear" }] });
    await db.update(memberships).set({ platformRole: "editor" }).where(and(eq(memberships.userId, tmp.userId), eq(memberships.orgId, orgId)));
    const id1 = await newJob("demoted");
    await drainOutbox({ orgId, budgetMs: 10_000 });
    expect(await commentsOn(id1)).not.toContain("should not appear");
    await removeMember(owner, tmp.userId);
    const id2 = await newJob("removed");
    await drainOutbox({ orgId, budgetMs: 10_000 });
    expect(await commentsOn(id2)).not.toContain("should not appear");
    const runs = await db.select().from(workflowRuns).where(like(workflowRuns.idempotencyKey, `auto:${a.id}:%`));
    expect(runs.every((r) => r.status === "blocked")).toBe(true);
    expect(runs.length).toBeGreaterThanOrEqual(2);
  });

  it("saving someone else's automation makes the saver its run identity (no borrowing an owner's rights)", async () => {
    const a = await saveAutomation(owner, baseId, { name: "Owner's", isEnabled: false, trigger: { type: "record_created", tableId: T.Jobs }, actions: [{ type: "add_comment", body: "x" }] });
    const edited = await saveAutomation(creator, baseId, { id: a.id, name: "Owner's (edited)", trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
    expect(edited.createdBy).toBe(creator.userId);
    const history = await automationHistory(owner, a.id);
    expect(history.map((h) => h.version)).toEqual([2, 1]);
    const restored = await restoreAutomationVersion(owner, a.id, 1);
    expect(restored.version).toBe(3);
    expect(restored.name).toBe("Owner's");
    expect(restored.isEnabled).toBe(false);
  });
});

describe("exactly-once execution", () => {
  it("concurrent workers run an event's automation once", async () => {
    const a = await saveAutomation(owner, baseId, { name: "Once", isEnabled: true, trigger: { type: "record_created", tableId: T.Jobs }, actions: [{ type: "add_comment", body: "ran once" }] });
    const id = await newJob("concurrency");
    const e = await eventFor(id);
    await Promise.allSettled(Array.from({ length: 6 }, () => runAutomationsForEvent(e)));
    expect((await commentsOn(id)).filter((b) => b === "ran once")).toHaveLength(1);
    await saveAutomation(owner, baseId, { id: a.id, name: a.name, trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
  });

  it("a transient failure retries from its checkpoint without repeating completed steps", async () => {
    const entry = await fid("Audit", "Entry");
    const a = await saveAutomation(owner, baseId, { name: "Two steps", isEnabled: true, trigger: { type: "record_created", tableId: T.Jobs },
      actions: [{ type: "create_record", tableId: T.Audit, values: { [entry]: "checkpoint {Job}" } }, { type: "add_comment", body: "second step done" }] });
    let fails = 1;
    __automationTestHooks.failStep = (k) => k === "1" && fails-- > 0;
    const id = await newJob("checkpoint");
    const e = await eventFor(id);
    await expect(runAutomationsForEvent(e)).rejects.toThrow(/will be retried/);
    const [run1] = await db.select().from(workflowRuns).where(eq(workflowRuns.idempotencyKey, `auto:${a.id}:${e.id}`));
    expect(run1.status).toBe("failed");
    expect((run1.result as { checkpoint: string[] }).checkpoint).toEqual(["0"]);
    await runAutomationsForEvent(e); // retry
    const audit = (await runView(owner, "owner", T.Audit, {})).rows.filter((r) => r.values[entry] === "checkpoint checkpoint");
    expect(audit).toHaveLength(1); // step 0 not repeated
    expect(await commentsOn(id)).toContain("second step done");
    const [run2] = await db.select().from(workflowRuns).where(eq(workflowRuns.idempotencyKey, `auto:${a.id}:${e.id}`));
    expect(run2.status).toBe("succeeded");
    expect(run2.attempts).toBe(2);
    await saveAutomation(owner, baseId, { id: a.id, name: a.name, trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
  });

  it("persistent failures back off and dead-letter instead of looking healthy", async () => {
    const a = await saveAutomation(owner, baseId, { name: "Always fails", isEnabled: true, trigger: { type: "record_created", tableId: T.Jobs }, actions: [{ type: "add_comment", body: "never" }] });
    __automationTestHooks.failStep = () => true;
    const id = await newJob("dead-letter");
    const e = await eventFor(id);
    for (let i = 0; i < 8; i++) {
      await db.update(outboxEvents).set({ nextAttemptAt: new Date(0) }).where(eq(outboxEvents.id, e.id));
      await processOutbox({ orgId, limit: 500 });
    }
    const [after] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, e.id));
    expect(after.status).toBe("dead");
    expect(after.lastError).toMatch(/will be retried|simulated/);
    await saveAutomation(owner, baseId, { id: a.id, name: a.name, trigger: a.trigger as never, actions: a.actions as never, isEnabled: false });
  });

  it("webhook deliveries with the same Idempotency-Key create one record", async () => {
    const a = await saveAutomation(owner, baseId, { name: "Hook", isEnabled: true, trigger: { type: "webhook", tableId: T.Jobs }, actions: [{ type: "add_comment", body: "hooked" }] });
    const r1 = await receiveWebhook(a.webhookToken!, { Job: "From hook" }, "delivery-123456");
    const r2 = await receiveWebhook(a.webhookToken!, { Job: "From hook" }, "delivery-123456");
    expect(r2.status).toBe("duplicate");
    expect(r2.recordId).toBe(r1.recordId);
    const job = await fid("Jobs", "Job");
    expect((await runView(owner, "owner", T.Jobs, {})).rows.filter((r) => r.values[job] === "From hook")).toHaveLength(1);
    const comments = await db.select().from(recordComments).where(eq(recordComments.recordId, r1.recordId));
    expect(comments.filter((c) => c.body === "hooked")).toHaveLength(1);
  });
});

describe("schedules in local time", () => {
  it("daily schedules use the local hour, across daylight-saving changes, once per local date", () => {
    const ny = "America/New_York";
    expect(duePeriod({ every: "day", hour: 9 }, new Date("2031-01-15T13:30:00Z"), ny)).toBeNull(); // 08:30 EST
    expect(duePeriod({ every: "day", hour: 9 }, new Date("2031-01-15T14:05:00Z"), ny)).toBe("2031-01-15"); // 09:05 EST
    expect(duePeriod({ every: "day", hour: 9 }, new Date("2031-07-15T13:05:00Z"), ny)).toBe("2031-07-15"); // 09:05 EDT
    // London spring-forward (30 Mar 2031): 01:00 local doesn't exist; the 01:00 schedule still runs that day.
    expect(duePeriod({ every: "day", hour: 1 }, new Date("2031-03-30T01:10:00Z"), "Europe/London")).toBe("2031-03-30"); // 02:10 BST
    // London fall-back (26 Oct 2031): 01:00 happens twice; both map to the same period (runs once).
    const first = duePeriod({ every: "day", hour: 1 }, new Date("2031-10-26T00:10:00Z"), "Europe/London");
    const second = duePeriod({ every: "day", hour: 1 }, new Date("2031-10-26T01:10:00Z"), "Europe/London");
    expect(first).toBe("2031-10-26"); expect(second).toBe(first);
    // Weekly: Monday 07:00 Tokyo is Sunday 22:00 UTC.
    expect(duePeriod({ every: "week", weekday: 1, hour: 7 }, new Date("2031-06-01T22:30:00Z"), "Asia/Tokyo")).toBe("2031-06-02-w");
  });
});

it("updates by the owner after removal of a member still work (sanity)", async () => {
  const id = await newJob("sanity");
  await updateRecord(owner, id, { [await fid("Jobs", "Status")]: "done" });
  expect(await contextForUser(owner.userId, orgId)).toBeTruthy();
});
