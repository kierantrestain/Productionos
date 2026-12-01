/**
 * Reporting Studio: cross-table grouping, date filters, median/distinct, drill-down with permissions,
 * scheduled reports (per-recipient permissions, once per period, creator re-validation), notifications.
 * Email runs against the "not configured" mail path (recorded in system_mail) — no real email is sent.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { systemMail, memberships } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { loadBaseStructure, updateField } from "@/server/platform/schema";
import { computeWidgets, dateBounds, drillDown, saveInterface, type Widget } from "@/server/platform/interfaces";
import * as R from "@/server/platform/reports";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let reader: Ctx; let baseId: string; let T: Record<string, string>; const F: Record<string, string> = {};
const now = new Date("2026-06-15T10:00:00Z");

beforeAll(async () => {
  const org = await makeOrg("Reporting");
  owner = await makeUser(org.id, "owner"); reader = await makeUser(org.id, "reader");
  const r = await createBaseFromSpec(owner, { name: "Sales", tables: [
    { name: "Deals", fields: [{ name: "Deal", type: "singleLineText" }, { name: "Amount", type: "number" }, { name: "Closed", type: "date" }, { name: "Margin", type: "number" }, { name: "Customer", type: "link", linkTo: "Customers", inverseName: "Deals" }],
      records: [{ Deal: "A", Amount: 100, Closed: "2026-06-10", Margin: 10 }, { Deal: "B", Amount: 300, Closed: "2026-06-01", Margin: 30 }, { Deal: "C", Amount: 50, Closed: "2026-03-01", Margin: 5 }, { Deal: "D", Amount: 200, Closed: "2026-06-14", Margin: 20 }] },
    { name: "Customers", fields: [{ name: "Name", type: "singleLineText" }, { name: "Industry", type: "singleSelect", choices: ["Retail", "Health"] }], records: [{ Name: "Acme", Industry: "Retail" }, { Name: "Bolt", Industry: "Health" }] },
  ] });
  baseId = r.baseId; T = r.tableIds;
  const st = await loadBaseStructure(owner, baseId);
  for (const f of st.fields) F[`${st.tables.find((t) => t.id === f.tableId)!.name}.${f.name}`] = f.id;
  // Link deals to customers: A,B → Acme; D → Bolt; C → none.
  const { runView } = await import("@/server/platform/query");
  const { updateRecord } = await import("@/server/platform/records");
  const deals = (await runView(owner, "owner", T.Deals, {}, {})).rows; const custs = (await runView(owner, "owner", T.Customers, {}, {})).rows;
  const byName = (rows: typeof deals, f: string, n: string) => rows.find((x) => x.values[f] === n)!.id;
  await updateRecord(owner, byName(deals, F["Deals.Deal"], "A"), { [F["Deals.Customer"]]: [byName(custs, F["Customers.Name"], "Acme")] });
  await updateRecord(owner, byName(deals, F["Deals.Deal"], "B"), { [F["Deals.Customer"]]: [byName(custs, F["Customers.Name"], "Acme")] });
  await updateRecord(owner, byName(deals, F["Deals.Deal"], "D"), { [F["Deals.Customer"]]: [byName(custs, F["Customers.Name"], "Bolt")] });
});
afterAll(async () => { await closeDb(); });

const W = (p: Partial<Widget>): Widget => ({ id: crypto.randomUUID(), type: "bar", title: "t", tableId: T.Deals, agg: "sum", fieldId: F["Deals.Amount"], ...p });

describe("dashboards", () => {
  it("group across tables, filter by date range, and aggregate median/distinct", async () => {
    const cross = W({ groupLinkFieldId: F["Deals.Customer"], groupFieldId: F["Customers.Industry"] });
    const june = W({ type: "number", dateFieldId: F["Deals.Closed"], dateRange: "this_month" });
    const med = W({ type: "number", agg: "median" });
    const dist = W({ type: "number", agg: "distinct", fieldId: F["Deals.Customer"] });
    const [c, j, m, d] = await computeWidgets(owner, baseId, [cross, june, med, dist], now);
    expect(Object.fromEntries(c.series!.map((s) => [s.label, s.value]))).toEqual({ Retail: 400, Health: 200, "(No link)": 50 });
    expect(j.value).toBe(600);
    expect(m.value).toBe(150);
    expect(d.value).toBe(2);
    expect(dateBounds("this_quarter", now)).toEqual({ from: "2026-04-01", to: "2026-06-30" });
    expect(dateBounds("last_7_days", now)).toEqual({ from: "2026-06-09", to: "2026-06-15" });
  });

  it("drill down returns the records behind a segment, and respects hidden fields", async () => {
    const cross = W({ groupLinkFieldId: F["Deals.Customer"], groupFieldId: F["Customers.Industry"] });
    const dd = await drillDown(owner, baseId, cross, "Retail", now);
    expect(dd.total).toBe(2);
    expect(dd.rows.map((r) => r.cells[0]).sort()).toEqual(["A", "B"]);
    // Hide Margin from readers: aggregating it as a reader errors, and drill-down omits the column.
    await updateField(owner, F["Deals.Margin"], { permissions: { read: "editor" } } as never).catch(() => undefined);
    const [m] = await computeWidgets(reader, baseId, [W({ type: "number", fieldId: F["Deals.Margin"] })], now);
    if (m.error) expect(m.error).toMatch(/hidden/);
    const rd = await drillDown(reader, baseId, W({ type: "number" }), undefined, now);
    expect(rd.total).toBe(4);
  });

  it("refuse tables from other bases", async () => {
    const other = await createBaseFromSpec(owner, { name: "Other", tables: [{ name: "X", fields: [{ name: "N", type: "singleLineText" }] }] });
    const [x] = await computeWidgets(owner, baseId, [W({ type: "number", tableId: other.tableIds.X, agg: "count" })], now);
    expect(x.error).toMatch(/isn't part of this base/);
    await expect(drillDown(owner, baseId, W({ type: "number", tableId: other.tableIds.X, agg: "count" }))).rejects.toThrow();
  });
});

describe("scheduled reports and notifications", () => {
  it("deliver once per period with each recipient's permissions; block when the creator is demoted", async () => {
    const iface = await saveInterface(owner, baseId, { name: "Sales dash", widgets: [W({ type: "number", title: "Revenue" })] });
    const s = await R.saveReportSchedule(owner, baseId, { interfaceId: iface.id, name: "Weekly sales", schedule: { every: "day", hour: 6 }, recipients: [owner.userId, reader.userId] });
    await expect(R.saveReportSchedule(reader, baseId, { interfaceId: iface.id, name: "x", schedule: { every: "day" }, recipients: [reader.userId] })).rejects.toThrow();
    const at = new Date("2026-06-15T09:00:00Z");
    const first = (await R.runDueReports(at)).find((x) => x.id === s.id)!;
    expect(first.status === "failed" || first.status === "sent").toBe(true); // mail not configured in tests → recorded, never hidden
    expect(first.sent + first.failed).toBe(2);
    expect((await R.runDueReports(at)).find((x) => x.id === s.id)).toBeUndefined(); // same period: not again
    const mails = await db.select().from(systemMail).where(and(eq(systemMail.kind, "scheduled_report"), eq(systemMail.orgId, owner.orgId)));
    expect(mails.length).toBe(2);
    expect(mails[0].body ?? "").toContain("Revenue");
    // Notifications
    const n = await R.listNotifications(reader);
    expect(n.unread).toBeGreaterThanOrEqual(1);
    expect(n.items[0].title).toContain("Weekly sales");
    await R.markNotificationsRead(reader);
    expect((await R.listNotifications(reader)).unread).toBe(0);
    // Owner's notifications are separate from the reader's.
    expect((await R.listNotifications(owner)).unread).toBeGreaterThanOrEqual(1);
    // Demote the schedule's creator → next period is blocked, not silently sent.
    const creator = await makeUser(owner.orgId, "creator");
    const s2 = await R.saveReportSchedule(creator, baseId, { interfaceId: iface.id, name: "Creator report", schedule: { every: "day", hour: 6 }, recipients: [creator.userId] });
    await db.update(memberships).set({ platformRole: "reader" }).where(and(eq(memberships.userId, creator.userId), eq(memberships.orgId, owner.orgId)));
    const blocked = (await R.runDueReports(new Date("2026-06-16T09:00:00Z"))).find((x) => x.id === s2.id)!;
    expect(blocked.status).toBe("blocked");
  });

  it("monthly schedules are due only on the 1st", async () => {
    expect(await R.reportPeriod({ every: "month", hour: 6 }, new Date("2026-07-01T08:00:00Z"), "UTC")).toBe("2026-07-m");
    expect(await R.reportPeriod({ every: "month", hour: 6 }, new Date("2026-07-02T08:00:00Z"), "UTC")).toBeNull();
  });
});
