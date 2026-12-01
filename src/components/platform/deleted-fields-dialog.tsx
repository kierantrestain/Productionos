"use client";
/** Restore deleted fields (values were never removed from records). */
import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/modal";
import { deletedFieldsAction, restoreFieldAction } from "@/app/relations-actions";

export function DeletedFieldsDialog({ tableId, onClose, onRestored }: { tableId: string; onClose: () => void; onRestored: () => void }) {
  const [rows, setRows] = useState<{ id: string; name: string; type: string; deletedAt: string }[] | null>(null); const [msg, setMsg] = useState("");
  const load = () => deletedFieldsAction(tableId).then((r) => (r.ok ? setRows(r.data) : setMsg(r.error)));
  useEffect(() => { load(); }, [tableId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={480} padding={6} purpose="form">
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 10 }}>Deleted fields</h2>
      {rows && !rows.length && <p className="fd-note">No deleted fields.</p>}
      <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 6 }}>{rows?.map((r) => <li key={r.id} style={{ display: "flex", gap: 8, alignItems: "center" }}><span style={{ flex: 1 }}><strong>{r.name}</strong> <small className="fd-note">{r.type} · {new Date(r.deletedAt).toLocaleString("en-GB")}</small></span><button type="button" className="p-tbtn" onClick={async () => { const x = await restoreFieldAction(r.id); setMsg(x.ok ? `Restored “${r.name}”.` : x.error); if (x.ok) { load(); onRestored(); } }}>Restore</button></li>)}</ul>
      {msg && <p role="status">{msg}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}><button type="button" className="p-tbtn" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}
