"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@/components/ui/modal";
import { Sparkles, AlertTriangle } from "lucide-react";
import { BlueprintEditor } from "./blueprint-editor";
import { aiStatusAction } from "@/app/platform-actions";
import { applyPlanAction, blankPlanAction, planSystemAction, reviewPlanAction } from "@/app/apps-actions";
import type { Plan } from "@/server/apps/ai-plan";

const IDEAS = [
  "A creative agency OS: clients, contacts, deals with stages and value, projects, tasks and invoices, with a sales dashboard",
  "An events agency OS: events, venues, supplier bookings, staffing and budgets with a director's dashboard",
  "A coaching business: programmes, clients, sessions, payments and renewals with a client success dashboard",
  "An events company: events, venues, suppliers, run-of-show and budget vs actuals",
];

/** Describe → AI plans the whole system → edit the blueprint (data, relationships, forms, pages, automations, permissions) or ask for a revision → approve → built. A blank blueprint works without AI. */
export function AiBuilderDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const router = useRouter();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [text, setText] = useState(""); const [change, setChange] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null); const [problems, setProblems] = useState<string[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => { if (isOpen && configured === null) aiStatusAction().then((s) => setConfigured(s.configured)); }, [isOpen, configured]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const edit = (p: Plan) => {
    setPlan(p); if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => { const r = await reviewPlanAction(p); if (r.ok) setProblems(r.data); }, 350);
  };
  const close = () => { setPlan(null); setErr(""); setChange(""); onClose(); };
  const run = async (prev?: Plan, ch?: string) => {
    setErr("");
    const r = await planSystemAction(text, prev, ch);
    if (!r.ok) { setErr(r.error); return; }
    setPlan(r.data.plan); setProblems(r.data.problems); setChange("");
  };
  return (
    <Dialog isOpen={isOpen} onOpenChange={(o) => !o && close()} width={860} padding={6} purpose="form">
      <div style={{ display: "block", flex: "none" }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6, display: "flex", gap: 8, alignItems: "center" }}><Sparkles size={18} /> Design a system</h2>
        {configured === false ? (
          <p style={{ color: "var(--color-text-secondary)" }}>AI isn&apos;t connected for this workspace yet. An owner can connect a provider in Settings → AI Connections. You can still design the system yourself with a blank blueprint, or start from a template.</p>
        ) : null}
        {!plan ? (configured === false ? null : (
          <>
            <p style={{ color: "var(--color-text-secondary)", marginBottom: 12 }}>Describe the business system. AI drafts a blueprint: tables, relationships, forms, app pages, automations and permissions. You edit it directly or ask for changes; nothing is created until you approve. Automations are created switched off.</p>
            <textarea className="p-textarea" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. A post-production tracker for a documentary series…" aria-label="Describe your system" />
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>{IDEAS.map((i) => <button key={i} type="button" className="p-idea" onClick={() => setText(i)}>{i}</button>)}</div>
          </>
        )) : (
          <>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}><input className="p-textarea" style={{ fontWeight: 700, maxWidth: 320 }} aria-label="System name" value={plan.name} onChange={(e) => edit({ ...plan, name: e.target.value })} />{plan.summary && <span className="ap-muted" style={{ fontSize: 12 }}>{plan.summary}</span>}</div>
            {problems.length > 0 && <div role="alert" style={{ display: "flex", gap: 8, color: "var(--color-text-orange)", fontSize: 13, marginBottom: 10 }}><AlertTriangle size={16} /> {problems.length} issue(s) to fix before building: {problems.slice(0, 3).join(" ")}</div>}
            <BlueprintEditor plan={plan} onChange={edit} />
            {configured !== false && text.trim().length >= 8 && <label style={{ display: "grid", gap: 4, marginTop: 12 }}><span style={{ fontSize: 12, fontWeight: 600 }}>Ask for changes</span>
              <textarea className="p-textarea" rows={2} value={change} onChange={(e) => setChange(e.target.value)} placeholder="e.g. Add a Suppliers table linked to Projects, and a page for overdue invoices" /></label>}
          </>
        )}
        {err && <p role="alert" style={{ color: "var(--color-text-error)", marginTop: 12 }}>{err}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
          {plan && <Button label="Start over" onClick={() => setPlan(null)} />}
          <Button label="Cancel" onClick={close} />
          {configured !== false && !plan && <Button label="Plan it" variant="primary" isDisabled={text.trim().length < 8} clickAction={() => run()} />}
          {!plan && <Button label="Blank blueprint" clickAction={async () => { const r = await blankPlanAction(); if (r.ok) { setPlan(r.data); setProblems([]); } else setErr(r.error); }} />}
          {plan && configured !== false && <Button label="Revise" isDisabled={!change.trim() || text.trim().length < 8} clickAction={() => run(plan, change)} />}
          {plan && <Button label="Approve & build" variant="primary" isDisabled={problems.length > 0} clickAction={async () => { const r = await applyPlanAction(plan); if (!r.ok) { setErr(r.error); return; } close(); router.push(`/a/${r.data.slug}`); }} />}
        </div>
      </div>
    </Dialog>
  );
}
