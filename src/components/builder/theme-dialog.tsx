"use client";
import { Dialog } from "@/components/ui/modal";
import type { AppConfig } from "@/lib/apps/types";
import type { AppTheme, AppVariable } from "@/lib/apps/expressions";

/** Theme controls and app variables. Changes autosave with the draft (and undo/redo like any edit). */
export function ThemeDialog({ config, onChange, onClose }: { config: AppConfig; onChange: (c: AppConfig) => void; onClose: () => void }) {
  const t: AppTheme = config.theme ?? {};
  const vars: AppVariable[] = config.variables ?? [];
  const setT = (p: Partial<AppTheme>) => onChange({ ...config, theme: { ...t, ...p } });
  const setV = (v: AppVariable[]) => onChange({ ...config, variables: v });
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={520} padding={6} purpose="form">
      <h2 style={{ fontSize: 18, fontWeight: 700 }}>Theme &amp; variables</h2>
      <section aria-label="Theme" style={{ display: "grid", gap: 8, marginTop: 10 }}>
        <label className="bd-field">Accent colour<input type="color" aria-label="Accent colour" value={t.accent ?? "#e5484d"} onChange={(e) => setT({ accent: e.target.value })} /></label>
        <label className="bd-field">Logo URL (https)<input className="bd-input" value={t.logoUrl ?? ""} placeholder="https://…/logo.svg" onChange={(e) => setT({ logoUrl: e.target.value || undefined })} /></label>
        <label className="bd-field">Typography<select className="bd-input" value={t.font ?? "system"} onChange={(e) => setT({ font: e.target.value as AppTheme["font"] })}><option value="system">System</option><option value="rounded">Rounded</option><option value="serif">Serif</option><option value="mono">Monospace</option></select></label>
        <label className="bd-field">Spacing<select className="bd-input" value={t.density ?? "comfortable"} onChange={(e) => setT({ density: e.target.value as AppTheme["density"] })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label>
        <label className="bd-field">Corners<select className="bd-input" value={t.radius ?? "rounded"} onChange={(e) => setT({ radius: e.target.value as AppTheme["radius"] })}><option value="sharp">Sharp</option><option value="rounded">Rounded</option><option value="pill">Extra round</option></select></label>
      </section>
      <section aria-label="App variables" style={{ marginTop: 16 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700 }}>Variables</h3>
        <p className="ap-muted" style={{ fontSize: 12 }}>Buttons can set variables; components can show only when a variable matches; headings and text can use them in {"{{ }}"} expressions, e.g. {"{{ UPPER({$region}) }}"} or {"{{ {Amount} * 1.2 }}"} on detail pages. Values live in the page URL, so they survive refresh.</p>
        {vars.map((v, i) => (
          <div key={i} style={{ display: "flex", gap: 6, marginTop: 6 }}>
            <input aria-label="Variable name" className="bd-input" value={v.name} onChange={(e) => setV(vars.map((x, j) => (j === i ? { ...x, name: e.target.value.replace(/[^A-Za-z0-9_]/g, "") } : x)))} />
            <input aria-label="Default value" className="bd-input" placeholder="Default" value={v.default ?? ""} onChange={(e) => setV(vars.map((x, j) => (j === i ? { ...x, default: e.target.value } : x)))} />
            <button type="button" className="p-tbtn" aria-label={`Remove ${v.name}`} onClick={() => setV(vars.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
        {vars.length < 20 && <button type="button" className="p-tbtn" style={{ marginTop: 6 }} onClick={() => setV([...vars, { name: `var${vars.length + 1}`, default: "" }])}>Add variable</button>}
      </section>
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}><button type="button" className="p-tbtn on-blue" onClick={onClose}>Done</button></div>
    </Dialog>
  );
}
