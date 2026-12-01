"use client";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/modal";
import { deleteRecordsAction, listDeletedRecordsAction } from "@/app/platform-actions";

/** Deleted records of the current table, newest first, with restore. */
export function RecycleBin({ tableId, tableName, onClose, onRestored }: { tableId: string; tableName: string; onClose: () => void; onRestored: () => void }) {
  const [rows, setRows] = useState<{ id: string; title: string; deletedAt: string }[] | null>(null);
  const [err, setErr] = useState("");
  const load = async () => { const r = await listDeletedRecordsAction(tableId); if (r.ok) setRows(r.data); else setErr(r.error); };
  useEffect(() => { void load(); }, [tableId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={520} padding={6} purpose="info">
      <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Recycle bin — {tableName}</h2>
      <p style={{ color: "var(--color-text-secondary)", fontSize: 13, marginBottom: 12 }}>Deleted records stay here until restored. Restoring also restores their links.</p>
      {err && <p role="alert" style={{ color: "var(--color-text-error)" }}>{err}</p>}
      {rows === null ? <p>Loading…</p> : rows.length === 0 ? <p style={{ color: "var(--color-text-secondary)" }}>Nothing has been deleted.</p> : (
        <ul style={{ listStyle: "none", padding: 0, maxHeight: 360, overflow: "auto" }}>{rows.map((r) => (
          <li key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "6px 0", borderTop: "1px solid var(--color-border)", fontSize: 14 }}>
            <span style={{ flex: 1 }}>{r.title}<span style={{ display: "block", fontSize: 12, color: "var(--color-text-secondary)" }}>Deleted {new Date(r.deletedAt).toLocaleString("en-GB")}</span></span>
            <button className="p-tbtn" onClick={async () => { const x = await deleteRecordsAction([r.id], true); if (!x.ok) setErr(x.error); else { await load(); onRestored(); } }}>Restore</button>
          </li>))}</ul>
      )}
    </Dialog>
  );
}
