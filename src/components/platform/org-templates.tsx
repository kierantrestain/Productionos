"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { importPackageAction, installOrgTemplateAction } from "@/app/apps-actions";

type T = { id: string; key: string; version: number; name: string; description: string | null; versions: number[]; preview: { tables: { name: string; fields: number }[]; pages: string[]; automations: string[]; includesRecords: boolean } };

/** Organisation templates (saved from your own systems) and installing a package file. */
export function OrgTemplates({ templates, canCreate }: { templates: T[]; canCreate: boolean }) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const go = (r: { ok: boolean; error?: string; data?: { appId: string; acceptance: { ok: boolean }[] } }) => {
    if (!r.ok || !r.data) { setMsg(r.error ?? "Couldn't install."); return; }
    const failing = r.data.acceptance.filter((a) => !a.ok).length;
    setMsg(failing ? `Installed with ${failing} acceptance warning(s). Review it in the builder.` : "Installed. Automations start switched off; publish when ready.");
    router.push(`/builder/${r.data.appId}`);
  };
  return (
    <section aria-label="Your organisation's templates" style={{ marginBottom: 28 }}>
      <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 10 }}>Your organisation&apos;s templates</h2>
      {canCreate && (
        <p style={{ fontSize: 13, marginBottom: 10 }}>
          Save any app as a template from its builder (More → Save as organisation template), or install a package file:{" "}
          <button className="p-tbtn" disabled={!!busy} onClick={() => file.current?.click()}>Install from package file…</button>
          <input ref={file} type="file" accept="application/json,.json" hidden aria-label="Package file" onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return; setBusy("file");
            try { go(await importPackageAction(JSON.parse(await f.text()))); } catch { setMsg("That file isn't valid JSON."); } finally { setBusy(""); e.target.value = ""; }
          }} />
        </p>
      )}
      {msg && <p role="status" style={{ fontSize: 13 }}>{msg}</p>}
      {templates.length === 0 ? <p style={{ color: "var(--color-text-secondary)", fontSize: 13 }}>None yet.</p> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
          {templates.map((t) => (
            <article key={t.id} className="p-basecard" style={{ display: "block" }} aria-label={t.name}>
              <div className="t">{t.name} <span className="chip">v{t.version}</span></div>
              {t.description && <div className="s">{t.description}</div>}
              <ul style={{ fontSize: 12, margin: "8px 0", paddingLeft: 16 }}>
                <li>{t.preview.tables.length} tables: {t.preview.tables.map((x) => x.name).join(", ")}</li>
                <li>{t.preview.pages.length} pages · {t.preview.automations.length} automations (installed off)</li>
                <li>{t.preview.includesRecords ? "Includes sample records" : "Structure only — no records or credentials"}</li>
              </ul>
              {canCreate && <button className="p-tbtn on-blue" disabled={!!busy} onClick={async () => { setBusy(t.id); go(await installOrgTemplateAction(t.id)); setBusy(""); }}>{busy === t.id ? "Installing…" : "Install"}</button>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
