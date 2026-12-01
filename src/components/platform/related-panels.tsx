"use client";
/** Related records for one record: every relationship as a panel, with clickable records and contextual creation. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Link2, Plus } from "lucide-react";
import { createRelatedAction, relatedRecordsAction } from "@/app/relations-actions";

type Panel = { fieldId: string; fieldName: string; tableId: string; tableName: string; primaryFieldId: string | null; single: boolean; canCreate: boolean; columns: string[]; records: { id: string; title: string; cells: string[] }[] };

export function RelatedPanels({ baseId, tableId, recordId, version, onChanged }: { baseId: string; tableId: string; recordId: string; version?: unknown; onChanged?: () => void }) {
  const [panels, setPanels] = useState<Panel[] | null>(null);
  const [adding, setAdding] = useState<string | null>(null); const [title, setTitle] = useState(""); const [err, setErr] = useState("");
  const load = useCallback(async () => { const r = await relatedRecordsAction(tableId, recordId); if (r.ok) setPanels(r.data as Panel[]); else setErr(r.error); }, [tableId, recordId]);
  useEffect(() => { load(); }, [load, version]);
  if (!panels?.length) return null;
  return (
    <section aria-label="Related records" className="rp-wrap">
      <h3 className="rp-h"><Link2 size={14} />Related records</h3>
      {panels.map((p) => (
        <div key={p.fieldId} className="rp-panel">
          <div className="rp-head"><strong>{p.fieldName}</strong><span>{p.tableName} · {p.records.length}{p.single ? " (one)" : ""}</span>
            {p.canCreate && !(p.single && p.records.length) && p.primaryFieldId && <button type="button" className="p-tbtn" onClick={() => { setAdding(p.fieldId); setTitle(""); setErr(""); }}><Plus size={13} />New {p.tableName.replace(/s$/, "").toLowerCase()}</button>}
          </div>
          {adding === p.fieldId && (
            <form className="rp-add" onSubmit={async (e) => {
              e.preventDefault(); if (!title.trim()) return;
              const r = await createRelatedAction(p.fieldId, recordId, { [p.primaryFieldId!]: title.trim() });
              if (!r.ok) { setErr(r.error); return; }
              setAdding(null); load(); onChanged?.();
            }}>
              <input autoFocus className="ui-input" aria-label={`Name of the new ${p.tableName} record`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`New ${p.tableName.replace(/s$/, "").toLowerCase()} — linked to this record`} />
              <button type="submit" className="p-tbtn on-blue">Create</button><button type="button" className="p-tbtn" onClick={() => setAdding(null)}>Cancel</button>
            </form>
          )}
          {p.records.length ? (
            <table className="rp-table"><thead><tr><th>{p.tableName.replace(/s$/, "")}</th>{p.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{p.records.map((r) => <tr key={r.id}><td><Link href={`/base/${baseId}/${p.tableId}?record=${r.id}`}>{r.title}</Link></td>{r.cells.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody></table>
          ) : <p className="rp-empty">No linked {p.tableName.toLowerCase()} yet.</p>}
        </div>
      ))}
      {err && <p role="alert" style={{ color: "var(--color-text-error)", fontSize: 13 }}>{err}</p>}
    </section>
  );
}
