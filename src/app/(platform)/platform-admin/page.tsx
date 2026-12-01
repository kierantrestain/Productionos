import { requirePageContext } from "@/server/auth/request";
import { platformOverview, signupMode, verificationEnforced } from "@/server/auth/account";
import { mailStatus } from "@/server/integrations/providers";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform administration" };

/** Installation operator view: aggregate health only — never tenant records. */
export default async function PlatformAdminPage() {
  const ctx = await requirePageContext();
  if (!ctx.isPlatformAdmin) return <div style={{ padding: 32 }}>Platform administrators only.</div>;
  const o = await platformOverview(ctx);
  const mail = mailStatus();
  const rows: [string, string][] = [
    ["Organisations", String(o.orgs)], ["Accounts", String(o.users)], ["Unverified accounts", String(o.unverified)], ["Dead-lettered jobs", String(o.dead_events)],
    ["Registration", signupMode() === "open" ? "Open (self-service)" : "Invitation only"], ["Email delivery", mail.enabled ? `Enabled (${mail.provider})` : `Not configured — ${mail.reason}`],
    ["Email verification enforced", verificationEnforced() ? "Yes" : "No (no mail provider)"],
  ];
  return (
    <div style={{ padding: "28px 32px", maxWidth: 820 }}>
      <h1 style={{ fontSize: 26, fontWeight: 700 }}>Platform administration</h1>
      <p style={{ color: "var(--color-text-secondary)", margin: "4px 0 16px" }}>Installation-wide health. Tenant data is never shown here; organisation owners manage their own members.</p>
      <dl className="p-basecard" style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "8px 24px" }}>
        {rows.map(([k, v]) => <div key={k} style={{ display: "contents" }}><dt style={{ color: "var(--color-text-secondary)" }}>{k}</dt><dd style={{ margin: 0 }}>{v}</dd></div>)}
      </dl>
    </div>
  );
}
