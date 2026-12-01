"use client";
/** Form template gallery: save the current form as a template, browse templates, preview compatibility with this table, install. */
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@/components/ui/modal";
import * as A from "@/app/form-designer-actions";

type T = Extract<Awaited<ReturnType<typeof A.formTemplatesAction>>, { ok: true }>["data"][number];
type P = Extract<Awaited<ReturnType<typeof A.previewFormTemplateAction>>, { ok: true }>["data"];
const ACCESS: Record<string, string> = { public: "Anyone with the link", authenticated: "Anyone signed in", organisation: "Organisation members", invite: "Invitation links" };

export function FormTemplatesDialog({ viewId, viewName, tableId, baseId, onClose }: { viewId: string; viewName: string; tableId: string; baseId: string; onClose: () => void }) {
  const router = useRouter();
  const [list, setList] = useState<T[] | null>(null); const [sel, setSel] = useState<string>(""); const [pv, setPv] = useState<P | null>(null);
  const [name, setName] = useState(viewName); const [desc, setDesc] = useState(""); const [msg, setMsg] = useState("");
  const load = () => A.formTemplatesAction().then((r) => (r.ok ? setList(r.data) : setMsg(r.error)));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPv(null); if (sel) A.previewFormTemplateAction(sel, tableId).then((r) => (r.ok ? setPv(r.data) : setMsg(r.error))); }, [sel, tableId]);
  const chosen = list?.find((t) => t.id === sel);
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={820} padding={6} purpose="form">
      <div style={{ display: "block", flex: "none" }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 10 }}>Form templates</h2>
        <section className="p-basecard" style={{ display: "block", padding: 12, marginBottom: 12 }} aria-label="Save as template">
          <div className="t">Save this form as a template</div>
          <p className="ap-muted" style={{ fontSize: 12, margin: "4px 0 8px" }}>Saves questions, layout, logic and settings by field name. Never saves responses, people lists, passwords, notification recipients or published choice lists.</p>
          <div style={{ display: "flex", gap: 6 }}>
            <input className="p-textarea" aria-label="Template name" value={name} onChange={(e) => setName(e.target.value)} />
            <input className="p-textarea" aria-label="Template description" placeholder="Description (optional)" value={desc} onChange={(e) => setDesc(e.target.value)} />
            <Button label="Save template" isDisabled={!name.trim()} clickAction={async () => { const r = await A.saveFormTemplateAction(viewId, { name, description: desc }); setMsg(r.ok ? `Saved “${name}” (version ${r.data.version}).` : r.error); load(); }} />
          </div>
        </section>
        <div style={{ display: "grid", gridTemplateColumns: "260px 1fr", gap: 12, minHeight: 260 }}>
          <ul aria-label="Template gallery" style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: 340, overflow: "auto" }}>
            {list === null && <li className="ap-muted">Loading…</li>}
            {list?.map((t) => <li key={t.id}><button type="button" className="p-viewitem" aria-pressed={sel === t.id} style={{ width: "100%", textAlign: "left", display: "block", padding: 8, fontWeight: sel === t.id ? 700 : 400 }} onClick={() => setSel(t.id)}>
              {t.name} <span className="ap-muted" style={{ fontSize: 11 }}>{t.builtin ? "Starter" : `Saved · v${t.version}`}</span>
              <div className="ap-muted" style={{ fontSize: 12, fontWeight: 400 }}>{t.description || `${t.preview.questions.length} questions`}</div></button></li>)}
          </ul>
          <section aria-label="Template preview" className="p-basecard" style={{ display: "block", padding: 12 }}>
            {!chosen ? <p className="ap-muted">Choose a template to preview it against this table.</p> : <>
              <div className="t">{chosen.preview.title || chosen.name}</div>
              <p className="ap-muted" style={{ fontSize: 12 }}>{ACCESS[chosen.preview.access] ?? chosen.preview.access} · {chosen.preview.questions.length} questions{chosen.preview.blocks ? ` · ${chosen.preview.blocks} layout blocks` : ""}</p>
              <ol style={{ fontSize: 13, paddingLeft: 18 }}>{chosen.preview.questions.map((q, i) => <li key={i}>{q.label} <span className="ap-muted">({q.field} · {q.type})</span></li>)}</ol>
              {pv && <div role="status" style={{ fontSize: 13, marginTop: 8 }}>
                {pv.compatible ? <p><strong>{pv.installable} of {pv.total}</strong> questions match fields in “{pv.table}”.</p> : <p style={{ color: "var(--color-text-error)" }}>“{pv.table}” has none of the fields this template needs.</p>}
                {pv.missing.length > 0 && <p className="ap-muted">Not installed (no field with that name and a compatible type): {pv.missing.join(", ")}.</p>}
              </div>}
            </>}
          </section>
        </div>
        {msg && <p role="status" style={{ marginTop: 10 }}>{msg}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
          <Button label="Close" onClick={onClose} />
          <Button label="Install as new form" variant="primary" isDisabled={!pv?.compatible} clickAction={async () => {
            const r = await A.installFormTemplateAction(sel, tableId, chosen?.name);
            if (!r.ok) { setMsg(r.error); return; }
            onClose(); router.push(`/base/${baseId}/${tableId}/${r.data.viewId}`); router.refresh();
          }} />
        </div>
      </div>
    </Dialog>
  );
}
