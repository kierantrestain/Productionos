"use client";
/** Find likely duplicates by chosen fields and merge them safely (links move, merged records go to the recycle bin). */
import { useState } from "react";
import { Dialog } from "@/components/ui/modal";
import { findDuplicatesAction, mergeRecordsAction } from "@/app/relations-actions";
import type { ClientField } from "./types";

type Group = { key: string; records: { id: string; title: string }[] };
export function DuplicatesDialog({ tableId, tableName, fields, onClose, onMerged }: { tableId: string; tableName: string; fields: ClientField[]; onClose: () => void; onMerged: () => void }) {
  const candidates = fields.filter((f) => ["singleLineText", "email", "phone", "url", "number", "autonumber"].includes(f.type) || f.isPrimary);
  const [sel, setSel] = useState<string[]>(candidates.filter((f) => f.isPrimary).map((f) => f.id).slice(0, 1));
  const [groups, setGroups] = useState<Group[] | null>(null); const [keep, setKeep] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const scan = async () => { setBusy(true); setMsg(""); const r = await findDuplicatesAction(tableId, sel); setBusy(false); if (r.ok) { setGroups(r.data); setKeep({}); } else setMsg(r.error); };
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={620} padding={6} purpose="form">
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Find duplicates in {tableName}</h2>
      <p className="fd-note" style={{ marginBottom: 10 }}>Records match when the chosen fields are the same, ignoring case and extra spaces. Merging keeps one record, fills its empty fields from the others, moves all their links to it, and puts the others in the recycle bin.</p>
      <fieldset style={{ border: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 10 }}><legend className="fd-note">Compare</legend>
        {candidates.map((f) => <label key={f.id} className="fb-check"><input type="checkbox" checked={sel.includes(f.id)} disabled={!sel.includes(f.id) && sel.length >= 3} onChange={(e) => setSel(e.target.checked ? [...sel, f.id] : sel.filter((x) => x !== f.id))} /> {f.name}</label>)}
      </fieldset>
      <button type="button" className="p-tbtn on-blue" disabled={!sel.length || busy} onClick={scan}>{busy ? "Searching…" : "Find duplicates"}</button>
      {msg && <p role="status" style={{ marginTop: 10 }}>{msg}</p>}
      {groups && (groups.length ? <div style={{ maxHeight: 380, overflow: "auto", marginTop: 12, display: "grid", gap: 10 }}>{groups.map((g, gi) => (
        <fieldset key={gi} style={{ border: "1px solid var(--color-border)", borderRadius: 8, padding: "6px 10px 10px" }}>
          <legend style={{ fontSize: 12, fontWeight: 700 }}>{g.key} · {g.records.length} records</legend>
          {g.records.map((r) => <label key={r.id} className="fb-check" style={{ display: "flex", gap: 8 }}><input type="radio" name={`keep-${gi}`} checked={(keep[gi] ?? g.records[0].id) === r.id} onChange={() => setKeep({ ...keep, [gi]: r.id })} />Keep “{r.title}” <small className="fd-note">{r.id.slice(0, 8)}</small></label>)}
          <button type="button" className="p-tbtn" style={{ marginTop: 6 }} onClick={async () => {
            const k = keep[gi] ?? g.records[0].id;
            const r = await mergeRecordsAction(tableId, k, g.records.map((x) => x.id).filter((x) => x !== k));
            if (!r.ok) { setMsg(r.error); return; }
            setMsg(`Merged ${r.data.merged} record${r.data.merged === 1 ? "" : "s"}. Restore from the recycle bin if needed.`);
            setGroups((gs) => gs?.filter((_, j) => j !== gi) ?? null); onMerged();
          }}>Merge into the kept record</button>
        </fieldset>))}</div> : <p style={{ marginTop: 12 }}>No duplicates found.</p>)}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}><button type="button" className="p-tbtn" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}
