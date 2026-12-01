"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { addKnowledgeAction, cancelAgentTaskAction, createAgentTaskAction, reviewAgentTaskAction, runAgentTasksNowAction, saveAgentProfileAction, saveAgentScheduleAction, setKnowledgeStatusAction, workspaceAssistantAction } from "@/app/workforce-actions";
import { promptDialog } from "@/components/ui/dialogs";

type Agent = { id: string; name: string; emoji: string; base: string; department: string | null; objective: string | null; maxRole: string; handoffTo: string[]; dailyStepBudget: number | null; canManage: boolean };
type Task = { id: string; title: string; status: string; trigger: string; agentName: string; emoji: string; department: string | null; result: string | null; error: string | null; outcome: string | null; mine: boolean; approvals: number; handoffs: number; steps: number; createdAt: string };
type Schedule = { id: string; agentId: string; title: string; every: string; hour: number | null; isEnabled: boolean };
type Knowledge = { id: string; agentId: string | null; kind: string; content: string; status: string; version: number };

const COLUMNS: [string, string][] = [["queued", "Queued"], ["running", "Running"], ["paused", "Paused"], ["done", "Done"], ["failed", "Failed"], ["cancelled", "Cancelled"]];
const inp: React.CSSProperties = { height: 34, border: "1px solid var(--color-border)", borderRadius: 6, background: "var(--color-background-surface)", color: "var(--color-text-primary)", font: "inherit", padding: "0 8px" };

/** Agent Studio: task board, agent profiles, schedules, knowledge and the workspace assistant. */
export function WorkforceView({ agents, tasks, schedules, knowledge, canCreate }: { me: string; agents: Agent[]; tasks: Task[]; schedules: Schedule[]; knowledge: Knowledge[]; canCreate: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<"board" | "agents" | "schedules" | "knowledge" | "assistant">("board");
  const [err, setErr] = useState("");
  const [form, setForm] = useState({ agentId: agents[0]?.id ?? "", title: "", instructions: "" });
  const r = async (p: Promise<{ ok: boolean; error?: string }>) => { const x = await p; if (!x.ok) setErr(x.error ?? "Failed."); else { setErr(""); router.refresh(); } };
  return (
    <div style={{ padding: "28px 32px", maxWidth: 1400 }}>
      <h1 style={{ fontSize: 26, fontWeight: 700 }}>AI workforce</h1>
      <p style={{ color: "var(--color-text-secondary)", margin: "4px 0 14px" }}>Agents work through tasks in the background, as the person who assigned them and never above their permission ceiling. Anything they want to change waits for approval.</p>
      <div role="tablist" style={{ display: "flex", gap: 6, marginBottom: 14 }}>
        {(["board", "agents", "schedules", "knowledge", "assistant"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`p-tbtn ${tab === t ? "on-blue" : ""}`} onClick={() => setTab(t)}>{{ board: "Task board", agents: "Agents & departments", schedules: "Schedules", knowledge: "Knowledge", assistant: "Workspace assistant" }[t]}</button>)}
      </div>
      {err && <p role="alert" style={{ color: "var(--color-text-error)" }}>{err}</p>}

      {tab === "board" && (<>
        {agents.length > 0 ? (
          <form aria-label="Assign a task" className="p-basecard" style={{ gap: 8, flexWrap: "wrap", marginBottom: 14 }} onSubmit={async (e) => { e.preventDefault(); await r(createAgentTaskAction(form)); setForm({ ...form, title: "", instructions: "" }); }}>
            <select aria-label="Agent" style={inp} value={form.agentId} onChange={(e) => setForm({ ...form, agentId: e.target.value })}>{agents.map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name} · {a.base}</option>)}</select>
            <input aria-label="Task title" required placeholder="What should it do?" style={{ ...inp, flex: 2, minWidth: 220 }} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <input aria-label="Instructions" placeholder="Details (optional)" style={{ ...inp, flex: 3, minWidth: 220 }} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
            <button className="p-tbtn on-blue" type="submit">Assign task</button>
            {canCreate && <button className="p-tbtn" type="button" onClick={() => r(runAgentTasksNowAction())}>Run queue now</button>}
          </form>
        ) : <p>No agents yet. Create one from a base&apos;s Agents tab.</p>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
          {COLUMNS.map(([k, label]) => { const list = tasks.filter((t) => t.status === k); return (
            <section key={k} aria-label={label} className="k-col" style={{ background: "var(--color-background-muted)", borderRadius: 8, padding: 8 }}>
              <h2 style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>{label} <span className="chip">{list.length}</span></h2>
              {list.map((t) => (
                <article key={t.id} className="p-basecard" style={{ display: "block", marginBottom: 6, fontSize: 13 }} aria-label={t.title}>
                  <strong>{t.title}</strong>
                  <div style={{ color: "var(--color-text-secondary)", fontSize: 12 }}>{t.emoji} {t.agentName}{t.department ? ` · ${t.department}` : ""} · {t.trigger} · {t.steps} steps</div>
                  {t.result && <p style={{ margin: "6px 0", whiteSpace: "pre-wrap" }}>{t.result.slice(0, 400)}</p>}
                  {t.error && <p style={{ margin: "6px 0", color: "var(--color-text-orange)" }}>{t.error}</p>}
                  {(t.approvals > 0 || t.handoffs > 0) && <div style={{ fontSize: 12 }}>{t.approvals} proposal(s) awaiting approval · {t.handoffs} handoff(s)</div>}
                  <div style={{ display: "flex", gap: 4, marginTop: 4, flexWrap: "wrap" }}>
                    {["queued", "running", "paused"].includes(t.status) && <button className="p-tbtn" onClick={() => r(cancelAgentTaskAction(t.id))}>Cancel</button>}
                    {t.status === "done" && !t.outcome && <>
                      <button className="p-tbtn" onClick={() => r(reviewAgentTaskAction(t.id, true))}>Accept</button>
                      <button className="p-tbtn" onClick={async () => { const c = await promptDialog("What should the agent do differently next time?", "", { multiline: true, confirmLabel: "Reject and teach" }); if (c !== null) await r(reviewAgentTaskAction(t.id, false, c)); }}>Reject…</button>
                    </>}
                    {t.outcome && <span className={`chip ${t.outcome === "accepted" ? "green" : "red"}`}>{t.outcome}</span>}
                  </div>
                </article>
              ))}
            </section>
          ); })}
        </div>
      </>)}

      {tab === "agents" && <div style={{ display: "grid", gap: 10 }}>{agents.map((a) => <AgentProfile key={a.id} a={a} all={agents} onSave={(p) => r(saveAgentProfileAction(a.id, p))} />)}</div>}

      {tab === "schedules" && (<>
        <ul style={{ listStyle: "none", padding: 0 }}>{schedules.map((s) => <li key={s.id} className="p-basecard" style={{ marginBottom: 6, fontSize: 13 }}>{agents.find((a) => a.id === s.agentId)?.name}: <strong>{s.title}</strong> — every {s.every}{s.every !== "hour" ? ` at ${String(s.hour ?? 6).padStart(2, "0")}:00` : ""} {s.isEnabled ? "" : "(off)"}</li>)}</ul>
        {agents.some((a) => a.canManage) && <ScheduleForm agents={agents.filter((a) => a.canManage)} onSave={(x) => r(saveAgentScheduleAction(x))} />}
      </>)}

      {tab === "knowledge" && (<>
        <p style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>Facts and corrections apply immediately. Strategies suggested by editors wait for a creator. Each agent keeps at most 30 active entries; entries that make outcomes worse are retired automatically.</p>
        <KnowledgeForm agents={agents} onSave={(agentId, kind, content) => r(addKnowledgeAction(agentId, kind, content))} />
        <ul style={{ listStyle: "none", padding: 0 }}>{knowledge.map((k) => (
          <li key={k.id} className="p-basecard" style={{ marginBottom: 6, fontSize: 13, display: "flex", gap: 8, alignItems: "center" }}>
            <span className="chip">{k.kind}</span><span style={{ flex: 1 }}>{k.content} <span style={{ color: "var(--color-text-secondary)" }}>· {k.agentId ? agents.find((a) => a.id === k.agentId)?.name : "all agents"} · v{k.version} · {k.status}</span></span>
            {k.status === "proposed" && <button className="p-tbtn" onClick={() => r(setKnowledgeStatusAction(k.id, "active"))}>Approve</button>}
            {k.status === "active" && <button className="p-tbtn" onClick={() => r(setKnowledgeStatusAction(k.id, "retired"))}>Retire</button>}
            {k.status === "retired" && <button className="p-tbtn" onClick={() => r(setKnowledgeStatusAction(k.id, "active"))}>Restore</button>}
          </li>))}</ul>
      </>)}

      {tab === "assistant" && <WorkspaceChat />}
    </div>
  );
}

function AgentProfile({ a, all, onSave }: { a: Agent; all: Agent[]; onSave: (p: { department: string | null; objective: string | null; maxRole: string; handoffTo: string[]; dailyStepBudget: number | null }) => void }) {
  const [p, setP] = useState({ department: a.department ?? "", objective: a.objective ?? "", maxRole: a.maxRole, handoffTo: a.handoffTo, budget: a.dailyStepBudget?.toString() ?? "" });
  return (
    <section className="p-basecard" style={{ display: "block" }} aria-label={`${a.name} profile`}>
      <strong>{a.emoji} {a.name}</strong> <span style={{ color: "var(--color-text-secondary)", fontSize: 12 }}>· {a.base}</span>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, marginTop: 8 }}>
        <label style={{ fontSize: 12 }}>Department<input disabled={!a.canManage} style={{ ...inp, width: "100%" }} value={p.department} onChange={(e) => setP({ ...p, department: e.target.value })} /></label>
        <label style={{ fontSize: 12 }}>Permission ceiling<select disabled={!a.canManage} style={{ ...inp, width: "100%" }} value={p.maxRole} onChange={(e) => setP({ ...p, maxRole: e.target.value })}>{["reader", "commenter", "editor", "creator"].map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
        <label style={{ fontSize: 12 }}>Daily step budget<input disabled={!a.canManage} type="number" min={1} placeholder="Organisation budget" style={{ ...inp, width: "100%" }} value={p.budget} onChange={(e) => setP({ ...p, budget: e.target.value })} /></label>
      </div>
      <label style={{ fontSize: 12, display: "block", marginTop: 8 }}>Objective<input disabled={!a.canManage} style={{ ...inp, width: "100%" }} value={p.objective} onChange={(e) => setP({ ...p, objective: e.target.value })} /></label>
      <fieldset style={{ border: 0, padding: 0, marginTop: 8, fontSize: 12 }}><legend>Can hand work to</legend>
        {all.filter((x) => x.id !== a.id).map((x) => <label key={x.id} style={{ marginRight: 10 }}><input type="checkbox" disabled={!a.canManage} checked={p.handoffTo.includes(x.id)} onChange={() => setP({ ...p, handoffTo: p.handoffTo.includes(x.id) ? p.handoffTo.filter((y) => y !== x.id) : [...p.handoffTo, x.id] })} /> {x.name}</label>)}
      </fieldset>
      {a.canManage && <button className="p-tbtn on-blue" style={{ marginTop: 8 }} onClick={() => onSave({ department: p.department || null, objective: p.objective || null, maxRole: p.maxRole, handoffTo: p.handoffTo, dailyStepBudget: p.budget ? Number(p.budget) : null })}>Save profile</button>}
    </section>
  );
}

function ScheduleForm({ agents, onSave }: { agents: Agent[]; onSave: (x: { agentId: string; title: string; instructions: string; schedule: { every: "hour" | "day" | "week"; hour?: number; weekday?: number } }) => void }) {
  const [f, setF] = useState({ agentId: agents[0].id, title: "", instructions: "", every: "day" as "hour" | "day" | "week", hour: 7, weekday: 1 });
  return (
    <form aria-label="New schedule" className="p-basecard" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); onSave({ agentId: f.agentId, title: f.title, instructions: f.instructions, schedule: { every: f.every, hour: f.hour, weekday: f.weekday } }); }}>
      <select aria-label="Agent" style={inp} value={f.agentId} onChange={(e) => setF({ ...f, agentId: e.target.value })}>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      <input aria-label="Scheduled task title" required placeholder="e.g. Morning pipeline review" style={{ ...inp, flex: 2 }} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      <select aria-label="Frequency" style={inp} value={f.every} onChange={(e) => setF({ ...f, every: e.target.value as "day" })}><option value="hour">Hourly</option><option value="day">Daily</option><option value="week">Weekly</option></select>
      {f.every !== "hour" && <input aria-label="Hour" type="number" min={0} max={23} style={{ ...inp, width: 70 }} value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })} />}
      <button className="p-tbtn on-blue" type="submit">Add schedule</button>
    </form>
  );
}

function KnowledgeForm({ agents, onSave }: { agents: Agent[]; onSave: (agentId: string | null, kind: "fact" | "strategy", content: string) => void }) {
  const [f, setF] = useState({ agentId: "", kind: "fact" as "fact" | "strategy", content: "" });
  return (
    <form aria-label="Add knowledge" className="p-basecard" style={{ gap: 8, flexWrap: "wrap", marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); onSave(f.agentId || null, f.kind, f.content); setF({ ...f, content: "" }); }}>
      <select aria-label="For" style={inp} value={f.agentId} onChange={(e) => setF({ ...f, agentId: e.target.value })}><option value="">All agents</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      <select aria-label="Kind" style={inp} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as "fact" })}><option value="fact">Fact</option><option value="strategy">Strategy</option></select>
      <input aria-label="Knowledge" required style={{ ...inp, flex: 3, minWidth: 260 }} placeholder="e.g. Our financial year starts in April" value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} />
      <button className="p-tbtn on-blue" type="submit">Add</button>
    </form>
  );
}

function WorkspaceChat() {
  const [tid, setTid] = useState<string | null>(null);
  const [log, setLog] = useState<{ who: "you" | "ai"; text: string }[]>([]);
  const [q, setQ] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  return (
    <section aria-label="Workspace assistant" className="p-basecard" style={{ display: "block", maxWidth: 820 }}>
      <p style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>Ask about anything across the bases you can open. It reads with your permissions; to change data, use the base&apos;s own assistant (changes are proposed for approval).</p>
      <div style={{ minHeight: 120, margin: "10px 0" }}>{log.map((m, i) => <p key={i} style={{ whiteSpace: "pre-wrap", margin: "6px 0" }}><strong>{m.who === "you" ? "You" : "Assistant"}:</strong> {m.text}</p>)}</div>
      {err && <p role="alert" style={{ color: "var(--color-text-error)" }}>{err}</p>}
      <form onSubmit={async (e) => { e.preventDefault(); if (!q.trim()) return; setBusy(true); setErr(""); setLog((l) => [...l, { who: "you", text: q }]); const r = await workspaceAssistantAction(tid, q); setBusy(false); setQ(""); if (r.ok) { setTid(r.data.threadId); setLog((l) => [...l, { who: "ai", text: r.data.reply || "(no reply)" }]); } else setErr(r.error); }} style={{ display: "flex", gap: 8 }}>
        <input aria-label="Ask the workspace assistant" style={{ ...inp, flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Which clients have overdue invoices and open deals?" />
        <button className="p-tbtn on-blue" disabled={busy}>{busy ? "Thinking…" : "Ask"}</button>
      </form>
    </section>
  );
}
