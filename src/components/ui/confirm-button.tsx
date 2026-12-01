"use client";
import { useState } from "react";
import { confirmDialog } from "./dialogs";

/** A button that asks for in-app confirmation before running a consequential action. */
export function ConfirmButton({ label, title, body, confirmLabel, danger, onConfirm }: { label: string; title: string; body?: string; confirmLabel?: string; danger?: boolean; onConfirm: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className="p-tbtn" style={danger ? { color: "var(--color-text-error)" } : undefined} disabled={busy}
      onClick={async () => { if (!(await confirmDialog(title, { message: body, confirmLabel, danger }))) return; setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>
      {busy ? "…" : label}
    </button>
  );
}
