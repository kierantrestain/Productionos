/**
 * Portable app packages (export → import into another organisation, clone), organisation templates with
 * versions, staging releases, diffs and the owner-approval publish policy.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { apps, baseAutomations, baseFields, organisations } from "@/db/schema";
import { createAppFromTemplate } from "@/server/apps/templates";
import { exportPackage, importPackage, cloneApp, saveAsTemplate, listOrgTemplates, installOrgTemplate } from "@/server/apps/packages";
import { bindingProblems } from "@/server/apps/architect";
import { diffApp, requestPublish, saveDraft, resolveRuntime } from "@/server/apps/apps";
import { decideApproval, listApprovals } from "@/server/platform/approvals";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";
import type { AppConfig } from "@/lib/apps/types";

let owner: Ctx; let creator: Ctx; let other: Ctx; let appId: string; let baseId: string;
beforeAll(async () => {
  const org = await makeOrg("Packages");
  owner = await makeUser(org.id, "owner"); creator = await makeUser(org.id, "creator");
  other = await makeUser((await makeOrg("Elsewhere")).id, "owner");
  const r = await createAppFromTemplate(owner, "agency-crm"); appId = r.appId; baseId = r.baseId;
});
afterAll(async () => { await closeDb(); });

describe("portable packages", () => {
  it("export contains structure only — no ids, records or secrets", async () => {
    const pkg = await exportPackage(owner, appId);
    const json = JSON.stringify(pkg);
    expect(pkg.format).toBe("bang-on-os/app-package");
    expect(json).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/); // no internal ids
    expect(pkg.includesRecords).toBe(false);
    expect(pkg.base.tables.every((t) => !(t as { records?: unknown[] }).records)).toBe(true);
    expect(json).not.toMatch(/webhookToken|secret|password/i);
  });

  it("imports into another organisation with rebuilt relations, computed fields, views and automations (off)", async () => {
    const pkg = JSON.parse(JSON.stringify(await exportPackage(owner, appId)));
    const r = await importPackage(other, pkg);
    expect(r.acceptance.every((a) => a.ok)).toBe(true);
    const [app] = await db.select().from(apps).where(eq(apps.id, r.appId));
    expect(app.orgId).toBe(other.orgId);
    expect(app.publishedVersionId).toBeNull(); // installed for review, not published
    expect(await bindingProblems(r.baseId, app.draft as unknown as AppConfig)).toEqual([]);
    const fields = (await db.select().from(baseFields)).filter((f) => f.orgId === other.orgId);
    expect(fields.find((f) => f.name === "Pipeline")?.type).toBe("rollup");
    const autos = await db.select().from(baseAutomations).where(eq(baseAutomations.baseId, r.baseId));
    expect(autos.length).toBeGreaterThan(0);
    expect(autos.every((a) => !a.isEnabled)).toBe(true);
  });

  it("rejects malformed packages and needs creator access", async () => {
    await expect(importPackage(other, { format: "nope" })).rejects.toThrow(/valid Bang On OS package/);
    const reader = await makeUser(other.orgId, "reader");
    await expect(importPackage(reader, await exportPackage(owner, appId))).rejects.toThrow(/owners and creators/);
    await expect(exportPackage(other, appId)).rejects.toThrow(/not found/i);
  });

  it("clones within the organisation", async () => {
    const r = await cloneApp(owner, appId);
    const [app] = await db.select().from(apps).where(eq(apps.id, r.appId));
    expect(app.name).toMatch(/\(copy\)$/);
    expect(r.baseId).not.toBe(baseId);
  });
});

describe("organisation templates", () => {
  it("saves versioned templates from a system and installs them", async () => {
    const v1 = await saveAsTemplate(owner, appId, { name: "Our CRM", description: "House CRM" });
    const v2 = await saveAsTemplate(owner, appId, { name: "Our CRM" });
    expect([v1.version, v2.version]).toEqual([1, 2]);
    const list = await listOrgTemplates(owner);
    const t = list.find((x) => x.key === "our-crm")!;
    expect(t.version).toBe(2); expect(t.versions.sort()).toEqual([1, 2]);
    expect(t.preview.tables.map((x) => x.name)).toContain("Deals");
    expect(t.preview.includesRecords).toBe(false);
    const r = await installOrgTemplate(owner, t.id);
    expect((await db.select().from(apps).where(eq(apps.id, r.appId)))[0].templateKey).toBe("org:our-crm@2");
    expect((await listOrgTemplates(other)).find((x) => x.key === "our-crm")).toBeUndefined(); // org-private
  });
});

describe("release channels", () => {
  it("staging + diff + owner approval before production when the policy is on", async () => {
    await db.update(organisations).set({ settings: sql`${organisations.settings} || '{"apps":{"requirePublishApproval":true}}'::jsonb` }).where(eq(organisations.id, owner.orgId));
    const [app] = await db.select().from(apps).where(eq(apps.id, appId));
    const cfg = app.draft as unknown as AppConfig;
    cfg.pages.push({ id: "p_release", title: "Release notes", slug: "release-notes", kind: "dashboard", components: [{ id: "c_rn", type: "heading", w: 12, props: { title: "What's new" } }] });
    await saveDraft(creator, appId, cfg, app.draftRevision);
    const d = await diffApp(creator, appId, "production", "draft");
    expect(d.pagesAdded).toEqual(["Release notes"]);
    const before = (await db.select().from(apps).where(eq(apps.id, appId)))[0].publishedVersionId;
    const req = await requestPublish(creator, appId, "Add release notes");
    expect(req.published).toBeNull(); expect(req.pending).toBeTruthy();
    expect((await db.select().from(apps).where(eq(apps.id, appId)))[0].publishedVersionId).toBe(before); // not live yet
    const staging = await resolveRuntime(creator, app.slug, "staging");
    expect(staging.config.pages.some((p) => p.title === "Release notes")).toBe(true);
    const appr = (await listApprovals(owner, baseId)).find((a) => a.kind === "app_publish")!;
    await expect(decideApproval(creator, appr.id, true)).rejects.toThrow(/Only workspace owners/);
    await decideApproval(owner, appr.id, true);
    const live = await resolveRuntime(owner, app.slug);
    expect(live.config.pages.some((p) => p.title === "Release notes")).toBe(true);
    const direct = await requestPublish(owner, appId, "owner publishes directly");
    expect(direct.published).toBeTruthy();
  });
});
