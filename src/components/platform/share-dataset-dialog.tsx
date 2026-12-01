"use client";
/** Publish a table as an organisation-wide shared dataset: other bases can link to it (one-way) and read the chosen fields. */
import { useState } from "react";
import { Dialog } from "@/components/ui/modal";
import { updateTableAction } from "@/app/platform-actions";
import type { ClientField } from "./types";

export function ShareDatasetDialog({ tableId, tableName, fields, current, onClose, onSaved }: { tableId: string; tableName: string; fields: ClientField[]; current?: { enabled: boolean; fieldIds: string[] }; onClose: () => void; onSaved: () => void }) {
  const publishable = fields.filter((f) => !["link", "lookup", "rollup", "count", "aiText", "button"].includes(f.type) && !f.isPrimary);
  const [on, setOn] = useState(!!current?.enabled); const [ids, setIds] = useState<string[]>(current?.fieldIds ?? []); const [err, setErr] = useState("");
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={520} padding={6} purpose="form">
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Share {tableName} as a dataset</h2>
      <p className="fd-note" style={{ marginBottom: 12 }}>Other bases in your organisation can link to these records (for example a master list of suppliers or products) and look up the fields you publish. People only see them if they can open this base; record access rules still apply. Other bases can&apos;t change this table.</p>
      <label className="fb-check" style={{ marginBottom: 10 }}><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Share this table</label>
      {on && <fieldset style={{ border: "1px solid var(--color-border)", borderRadius: 8, padding: "6px 10px 10px" }}><legend style={{ fontSize: 12, fontWeight: 700 }}>Published fields (the name is always included)</legend>
        <div style={{ display: "grid", gap: 4, maxHeight: 240, overflow: "auto" }}>{publishable.map((f) => <label key={f.id} className="fb-check"><input type="checkbox" checked={ids.includes(f.id)} onChange={(e) => setIds(e.target.checked ? [...ids, f.id] : ids.filter((x) => x !== f.id))} /> {f.name}</label>)}</div>
      </fieldset>}
      {err && <p role="alert" style={{ color: "var(--color-text-error)" }}>{err}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        <button type="button" className="p-tbtn" onClick={onClose}>Cancel</button>
        <button type="button" className="p-tbtn on-blue" onClick={async () => { const r = await updateTableAction(tableId, { permissions: { shared: { enabled: on, fieldIds: ids } } } as never); if (r.ok) onSaved(); else setErr(r.error); }}>Save</button>
      </div>
    </Dialog>
  );
}
