"use client";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/modal";
import { architectApplyAction, architectInspectAction, architectProposeAction, architectRepairAction, architectRollbackAction, architectRunsAction } from "@/app/apps-actions";
import type { PatchOp } from "@/server/apps/architect";

type Check = { name: string; ok: boolean; detail?: string };
type Proposal = { summary: string; questions: string[]; ops: PatchOp[]; problems: string[]; preview: { impact: string[]; destructive: boolean; appliesToDraft: boolean } };
type Run = { id: string; kind: string; status: string; request: string | null; error: string | null; acceptance: Check[] | null; createdAt: string | Date };

/**
 * AI System Architect inside the builder: describe a change → review the typed patch, its impact and
 * any questions → apply (schema + draft only, recoverable) → acceptance results → roll back from history.
 */
export function ArchitectPanel({ appId, onClose, onChanged }: { appId: string; onClose: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<"change" | "inspect" | "history">("change");
  const [req, setReq] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [inspect, setInspect] = useState<{ problems: { severity: string; where: string; message: string }[]; repairs: unknown[] } | null>(null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const loadRuns = async () => { const r = await architectRunsAction(appId); if (r.ok) setRuns(r.data as Run[]); };
  useEffect(() => { if (tab === "history") void loadRuns(); if (tab === "inspect" && !inspect) void (async () => { const r = await architectInspectAction(appId); if (r.ok) setInspect(r.data); else setErr(r.error); })(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const Checks = ({ list }: { list: Check[] }) => <ul className="ar-checks" style={{ listStyle: "none", padding: 0, fontSize: 13 }}>{list.map((c, i) => <li key={i} style={{ color: c.ok ? undefined : "var(--color-text-error)" }}>{c.ok ? "✓" : "✗"} {c.name}{c.detail ? ` — ${c.detail}` : ""}</li>)}</ul>;
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={640} padding={6} purpose="form">
      <h2 style={{ fontSize: 18, fontWeight: 700 }}>AI System Architect</h2>
      <div role="tablist" style={{ display: "flex", gap: 6, margin: "10px 0" }}>
        {(["change", "inspect", "history"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`p-tbtn ${tab === t ? "on-blue" : ""}`} onClick={() => { setTab(t); setErr(""); }}>{t === "change" ? "Describe a change" : t === "inspect" ? "Inspect & repair" : "History"}</button>)}
      </div>
      {err && <p role="alert" style={{ color: "var(--color-text-error)" }}>{err}</p>}
      {tab === "change" && (<>
        <p style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>Changes are small, typed steps on this system. Nothing is deleted; app changes go to the draft (publish when ready); new automations start switched off.</p>
        <textarea aria-label="Describe the change" className="bd-input" rows={3} style={{ width: "100%" }} value={req} onChange={(e) => setReq(e.target.value)} placeholder="e.g. Track deal probability and add a forecast page with a pipeline KPI" />
        <button className="p-tbtn on-blue" disabled={busy || req.trim().length < 4} onClick={async () => { setBusy(true); setErr(""); setChecks(null); const r = await architectProposeAction(appId, req); setBusy(false); if (r.ok) setProposal(r.data as Proposal); else setErr(r.error); }}>{busy ? "Thinking…" : "Propose change"}</button>
        {proposal && (
          <section aria-label="Proposed change" style={{ marginTop: 12 }}>
            <p><strong>{proposal.summary}</strong></p>
            {proposal.questions.length > 0 && <div className="notice warn"><strong>Worth confirming:</strong><ul>{proposal.questions.map((q, i) => <li key={i}>{q}</li>)}</ul></div>}
            <ol style={{ fontSize: 13 }}>{proposal.preview.impact.map((x, i) => <li key={i}>{x}</li>)}</ol>
            {proposal.problems.length > 0 && <div className="notice bad">{proposal.problems.map((p, i) => <div key={i}>{p}</div>)}</div>}
            <button className="p-tbtn on-blue" disabled={busy || proposal.problems.length > 0} onClick={async () => { setBusy(true); const r = await architectApplyAction(appId, proposal.ops, req); setBusy(false); if (r.ok) { setChecks(r.data.acceptance); setProposal(null); onChanged(); } else setErr(r.error); }}>Apply change</button>
          </section>
        )}
        {checks && <section aria-label="Acceptance checks"><h3 style={{ fontSize: 14 }}>Applied. Acceptance checks</h3><Checks list={checks} /></section>}
      </>)}
      {tab === "inspect" && (inspect ? (<>
        {inspect.problems.length ? <ul style={{ fontSize: 13 }}>{inspect.problems.map((p, i) => <li key={i} style={{ color: p.severity === "error" ? "var(--color-text-error)" : undefined }}>{p.where} {p.message}</li>)}</ul> : <p>No problems found.</p>}
        {inspect.repairs.length > 0 && <button className="p-tbtn on-blue" disabled={busy} onClick={async () => { setBusy(true); const r = await architectRepairAction(appId); setBusy(false); if (r.ok) { setChecks(r.data.acceptance); setInspect(null); setTab("change"); onChanged(); } else setErr(r.error); }}>Repair {inspect.repairs.length} broken binding(s)</button>}
      </>) : <p>Inspecting…</p>)}
      {tab === "history" && (runs ? (runs.length ? <ul style={{ listStyle: "none", padding: 0, fontSize: 13 }}>{runs.map((r) => (
        <li key={r.id} style={{ borderTop: "1px solid var(--color-border)", padding: "6px 0" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}><span style={{ flex: 1 }}>{new Date(r.createdAt).toLocaleString("en-GB")} · {r.kind} · <strong>{r.status}</strong>{r.request ? ` — ${r.request}` : ""}</span>
            {r.status === "succeeded" && r.kind === "patch" && <button className="p-tbtn" onClick={async () => { const x = await architectRollbackAction(r.id); if (!x.ok) setErr(x.error); await loadRuns(); onChanged(); }}>Roll back</button>}</div>
          {r.error && <div style={{ color: "var(--color-text-error)" }}>{r.error}</div>}
        </li>))}</ul> : <p>No changes yet.</p>) : <p>Loading…</p>)}
    </Dialog>
  );
}
