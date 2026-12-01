import { requirePageContext } from "@/server/auth/request";
import { TEMPLATES } from "@/server/platform/templates";
import { TemplateGrid } from "@/components/platform/home";
import { OrgTemplates } from "@/components/platform/org-templates";
import { AppTemplateGrid } from "@/components/apps/apps-home";
import { APP_TEMPLATES } from "@/server/apps/templates";
import { listOrgTemplates } from "@/server/apps/packages";

export const metadata = { title: "Templates" };
export default async function TemplatesPage() {
  const ctx = await requirePageContext();
  const cats = [...new Set(TEMPLATES.map((t) => t.category))];
  const canCreate = ["owner", "creator"].includes(ctx.platformRole);
  const orgTemplates = await listOrgTemplates(ctx);
  return (
    <div style={{ padding: "28px 32px", maxWidth: 1280 }}>
      <h1 style={{ fontSize: 26, fontWeight: 700 }}>Templates</h1>
      <p style={{ color: "var(--color-text-secondary)", margin: "4px 0 20px" }}>Complete, linked systems — tables, relationships, rollups, formulas and views — with clearly-labelled example rows you can delete. {["owner", "creator"].includes(ctx.platformRole) ? "Pick one to create a base." : "Ask an owner or creator to create bases."}</p>
      <section aria-label="Complete business systems" style={{ marginBottom: 28 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Complete business systems</h2>
        <p style={{ color: "var(--color-text-secondary)", fontSize: 13, marginBottom: 10 }}>Each installs linked tables, an app with dashboards, forms, detail pages and reports, role-based pages and automations, with fictional sample data marked “(demo)”. No AI needed.</p>
        {canCreate ? <AppTemplateGrid templates={Object.entries(APP_TEMPLATES).map(([key, x]) => ({ key, name: x.name, description: x.description, icon: x.icon, color: x.color }))} /> : <p style={{ fontSize: 13 }}>Ask an owner or creator to install a system.</p>}
      </section>
      <OrgTemplates templates={orgTemplates} canCreate={canCreate} />
      {cats.map((c) => (
        <section key={c} style={{ marginBottom: 28 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 10 }}>{c}</h2>
          <TemplateGrid templates={TEMPLATES.filter((t) => t.category === c)} />
        </section>
      ))}
    </div>
  );
}
