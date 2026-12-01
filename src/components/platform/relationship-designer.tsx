"use client";
/**
 * Visual relationship designer: tables and their fields as cards, links drawn with cardinality, lookups/rollups
 * and automations as dependencies. Drag cards to arrange (kept per browser); create tables, relationships and
 * junction tables directly from the diagram.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/ui/modal";
import { GitBranch, Lightbulb, Link2, Plus, Table2, Zap } from "lucide-react";
import { adviseBaseAction, applySuggestionAction, createJunctionAction, createRelationshipAction } from "@/app/relations-actions";
import type { Suggestion } from "@/server/apps/advisor";
import { createTableAction } from "@/app/platform-actions";
import type { relationshipGraph } from "@/server/platform/relations";

type Graph = Awaited<ReturnType<typeof relationshipGraph>>;
type Pos = Record<string, { x: number; y: number }>;
const W = 220, HEAD = 34, ROW = 20, MAXF = 8;
const CARD_LABEL: Record<string, [string, string]> = { one_to_one: ["1", "1"], one_to_many: ["1", "∞"], many_to_one: ["∞", "1"], many_to_many: ["∞", "∞"] };
const CARD_TEXT: Record<string, string> = { one_to_one: "one-to-one", one_to_many: "one-to-many", many_to_one: "many-to-one", many_to_many: "many-to-many" };

export function RelationshipDesigner({ baseId, graph, canEdit }: { baseId: string; graph: Graph; canEdit: boolean }) {
  const router = useRouter();
  const key = `bo-rel-pos-${baseId}`;
  const height = (t: Graph["tables"][number]) => HEAD + Math.min(t.fields.length, MAXF) * ROW + (t.fields.length > MAXF ? ROW : 0) + 8;
  const defaults = useMemo<Pos>(() => Object.fromEntries(graph.tables.map((t, i) => [t.id, { x: 32 + (i % 3) * (W + 180), y: 32 + Math.floor(i / 3) * 300 }])), [graph.tables]);
  const [pos, setPos] = useState<Pos>(defaults);
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem(key) ?? "{}"); setPos({ ...defaults, ...s }); } catch { setPos(defaults); } }, [key, defaults]);
  const save = (p: Pos) => { setPos(p); try { localStorage.setItem(key, JSON.stringify(p)); } catch { /* private mode */ } };
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [advice, setAdvice] = useState<Suggestion[] | null>(null); const [adviceMsg, setAdviceMsg] = useState("");
  const [dlg, setDlg] = useState<null | { kind: "link"; from?: string; to?: string } | { kind: "table" } | { kind: "junction" }>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const maxX = Math.max(900, ...graph.tables.map((t) => (pos[t.id]?.x ?? 0) + W + 40));
  const maxY = Math.max(500, ...graph.tables.map((t) => (pos[t.id]?.y ?? 0) + height(t) + 40));
  const edge = (a: string, b: string) => {
    const A = pos[a], B = pos[b]; const ta = graph.tables.find((t) => t.id === a)!, tb = graph.tables.find((t) => t.id === b)!;
    if (!A || !B) return null;
    const ac = { x: A.x + W / 2, y: A.y + height(ta) / 2 }, bc = { x: B.x + W / 2, y: B.y + height(tb) / 2 };
    const clip = (c: { x: number; y: number }, o: { x: number; y: number }, h: number) => { const dx = o.x - c.x, dy = o.y - c.y; const s = Math.min(Math.abs((W / 2) / (dx || 1e-6)), Math.abs((h / 2) / (dy || 1e-6))); return { x: c.x + dx * s, y: c.y + dy * s }; };
    return { p: clip(ac, bc, height(ta)), q: clip(bc, ac, height(tb)) };
  };
  const pointer = (e: React.PointerEvent) => { const r = svgRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const related = (id: string) => new Set(graph.links.filter((l) => l.from === id || l.to === id).flatMap((l) => [l.from, l.to]));
  const hi = focus ? related(focus) : null;

  return (
    <div className="rd-wrap">
      <div className="p-toolbar" style={{ gap: 8 }}>
        <strong style={{ padding: "0 6px" }}>Relationships</strong>
        <span className="fd-note">{graph.tables.length} tables · {graph.links.length} relationships · {graph.deps.length} lookups/rollups</span>
        <span style={{ flex: 1 }} />
        {canEdit && <>
          <button type="button" className="p-tbtn" onClick={() => setDlg({ kind: "table" })}><Table2 size={14} />New table</button>
          <button type="button" className="p-tbtn on-blue" onClick={() => setDlg({ kind: "link", from: focus ?? undefined })}><Link2 size={14} />Connect tables</button>
          <button type="button" className="p-tbtn" onClick={() => setDlg({ kind: "junction" })}><GitBranch size={14} />Junction table</button>
        </>}
        <button type="button" className="p-tbtn" onClick={() => save(defaults)}>Tidy layout</button>
        <button type="button" className={`p-tbtn ${advice ? "on-blue" : ""}`} onClick={async () => { if (advice) { setAdvice(null); return; } const r = await adviseBaseAction(baseId); setAdvice(r.ok ? r.data : []); }}><Lightbulb size={14} />Suggestions</button>
      </div>
      <div className="rd-canvas" role="region" aria-label="Relationship diagram">
        <svg ref={svgRef} width={maxX} height={maxY}
          onPointerMove={(e) => { const d = drag.current; if (!d) return; const p = pointer(e); setPos((s) => ({ ...s, [d.id]: { x: Math.max(0, p.x - d.dx), y: Math.max(0, p.y - d.dy) } })); }}
          onPointerUp={() => { if (drag.current) { drag.current = null; save(pos); } }}>
          <defs><marker id="rd-dot" markerWidth="6" markerHeight="6" refX="3" refY="3"><circle cx="3" cy="3" r="2.5" fill="var(--color-text-secondary)" /></marker></defs>
          {graph.links.map((l) => {
            if (l.self) { const P = pos[l.from]; if (!P) return null; const x = P.x + W, y = P.y + 18; return <g key={l.id}><path d={`M ${x} ${y} c 40 0 40 40 0 40`} fill="none" stroke="var(--color-accent)" strokeWidth={1.6} /><text x={x + 36} y={y + 24} fontSize="11" fill="var(--color-text-secondary)">{l.name} ({CARD_TEXT[l.cardinality]})</text></g>; }
            const e = edge(l.from, l.to); if (!e) return null;
            const dim = hi && !(hi.has(l.from) && hi.has(l.to) && (l.from === focus || l.to === focus));
            const [ca, cb] = CARD_LABEL[l.cardinality];
            const mid = { x: (e.p.x + e.q.x) / 2, y: (e.p.y + e.q.y) / 2 };
            return (
              <g key={l.id} opacity={dim ? 0.18 : 1}>
                <line x1={e.p.x} y1={e.p.y} x2={e.q.x} y2={e.q.y} stroke="var(--color-accent)" strokeWidth={1.6} markerStart="url(#rd-dot)" markerEnd="url(#rd-dot)" />
                <text x={e.p.x + (e.q.x - e.p.x) * 0.1} y={e.p.y + (e.q.y - e.p.y) * 0.1 - 6} fontSize="13" fontWeight="700" fill="var(--color-text-primary)">{ca}</text>
                <text x={e.q.x - (e.q.x - e.p.x) * 0.1} y={e.q.y - (e.q.y - e.p.y) * 0.1 - 6} fontSize="13" fontWeight="700" fill="var(--color-text-primary)">{cb}</text>
                <text x={mid.x} y={mid.y - 6} textAnchor="middle" fontSize="11" fill="var(--color-text-secondary)"><title>{`${l.name} ↔ ${l.inverseName ?? ""} (${CARD_TEXT[l.cardinality]})`}</title>{l.name} · {CARD_TEXT[l.cardinality]}</text>
              </g>
            );
          })}
          {graph.tables.map((t) => {
            const P = pos[t.id] ?? { x: 0, y: 0 }; const h = height(t);
            const deps = graph.deps.filter((d) => d.tableId === t.id).length; const autos = graph.automations.filter((a) => a.tableId === t.id).length;
            const dim = hi && !hi.has(t.id) && focus !== t.id;
            return (
              <g key={t.id} transform={`translate(${P.x} ${P.y})`} opacity={dim ? 0.35 : 1} className="rd-table"
                onPointerDown={(e) => { const p = pointer(e); drag.current = { id: t.id, dx: p.x - P.x, dy: p.y - P.y }; (e.target as Element).setPointerCapture?.(e.pointerId); }}
                onClick={() => setFocus(focus === t.id ? null : t.id)}>
                <rect width={W} height={h} rx={10} fill="var(--color-background-card)" stroke={focus === t.id ? "var(--color-accent)" : "var(--color-border)"} strokeWidth={focus === t.id ? 2 : 1} />
                <rect width={W} height={HEAD} rx={10} fill="rgba(127,127,127,.1)" />
                <text x={12} y={22} fontSize="14" fontWeight="700" fill="var(--color-text-primary)">{t.name}</text>
                <text x={W - 10} y={22} textAnchor="end" fontSize="11" fill="var(--color-text-secondary)">{t.records} rec</text>
                {t.fields.slice(0, MAXF).map((f, i) => (
                  <text key={f.id} x={12} y={HEAD + 14 + i * ROW} fontSize="12" fill={f.type === "link" ? "var(--color-accent)" : f.computed ? "var(--color-text-secondary)" : "var(--color-text-primary)"}>
                    {f.id === t.primaryFieldId ? "★ " : f.type === "link" ? "↔ " : f.computed ? "ƒ " : "· "}{f.name.length > 26 ? `${f.name.slice(0, 25)}…` : f.name}
                  </text>))}
                {t.fields.length > MAXF && <text x={12} y={HEAD + 14 + MAXF * ROW} fontSize="11" fill="var(--color-text-secondary)">+{t.fields.length - MAXF} more</text>}
                {(deps > 0 || autos > 0) && <text x={W - 10} y={h - 8} textAnchor="end" fontSize="10" fill="var(--color-text-secondary)">{deps ? `${deps} derived` : ""}{deps && autos ? " · " : ""}{autos ? `${autos} automation${autos === 1 ? "" : "s"}` : ""}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      {focus && (() => { const t = graph.tables.find((x) => x.id === focus)!; const ls = graph.links.filter((l) => l.from === focus || l.to === focus); return (
        <aside className="rd-side" aria-label={`${t.name} details`}>
          <h3>{t.name}</h3>
          <p className="fd-note">{t.records} records · {t.fields.length} fields</p>
          <Link className="p-tbtn" href={`/base/${baseId}/${t.id}`}><Table2 size={13} />Open table</Link>
          <h4>Relationships</h4>
          {ls.length ? <ul>{ls.map((l) => { const other = graph.tables.find((x) => x.id === (l.from === focus ? l.to : l.from)); return <li key={l.id}><strong>{l.from === focus ? l.name : l.inverseName}</strong> → {other?.name} <span className="chip gray">{CARD_TEXT[l.from === focus ? l.cardinality : ({ one_to_many: "many_to_one", many_to_one: "one_to_many" } as Record<string, string>)[l.cardinality] ?? l.cardinality]}</span></li>; })}</ul> : <p className="fd-note">Not connected yet.</p>}
          <h4>Depends on this table</h4>
          <ul>{graph.deps.filter((d) => graph.tables.find((x) => x.id === d.tableId)?.fields.some((f) => f.id === d.via && f.linkedTableId === focus)).map((d) => { const tt = graph.tables.find((x) => x.id === d.tableId)!; return <li key={d.fieldId}>{tt.name} → {tt.fields.find((f) => f.id === d.fieldId)?.name}{d.conditional ? " (filtered)" : ""}</li>; })}</ul>
          {graph.automations.some((a) => a.tableId === focus) && <><h4><Zap size={13} /> Automations</h4><ul>{graph.automations.filter((a) => a.tableId === focus).map((a) => <li key={a.id}>{a.name}</li>)}</ul></>}
          {canEdit && <button type="button" className="p-tbtn on-blue" onClick={() => setDlg({ kind: "link", from: focus })}><Plus size={13} />Connect {t.name} to…</button>}
        </aside>); })()}
      {advice && (
        <aside className="rd-side" aria-label="Suggestions" style={{ left: 12, right: "auto", width: 380 }}>
          <h3>Suggestions</h3>
          {!advice.length && <p className="fd-note">Nothing to improve right now.</p>}
          {adviceMsg && <p role="status" className="fd-note">{adviceMsg}</p>}
          <ul>{advice.map((s) => (
            <li key={s.id} style={{ borderTop: "1px solid var(--color-border)", paddingTop: 6 }}>
              <span className={`chip ${s.severity === "high" ? "red" : s.severity === "medium" ? "yellow" : "gray"}`}>{s.severity}</span> <strong>{s.title}</strong>
              <div className="fd-note">{s.detail}</div>
              {s.evidence.length > 0 && <div className="fd-note">e.g. {s.evidence.join(", ")}</div>}
              {s.fix && canEdit && <button type="button" className="p-tbtn" style={{ marginTop: 4 }} onClick={async () => { const r = await applySuggestionAction(baseId, s.id); setAdviceMsg(r.ok ? r.data.message : r.error); const n = await adviseBaseAction(baseId); if (n.ok) setAdvice(n.data); router.refresh(); }}>Fix it</button>}
            </li>))}</ul>
        </aside>
      )}
      {dlg?.kind === "link" && <ConnectDialog graph={graph} from={dlg.from} onClose={() => setDlg(null)} onDone={() => { setDlg(null); router.refresh(); }} />}
      {dlg?.kind === "junction" && <JunctionDialog graph={graph} onClose={() => setDlg(null)} onDone={() => { setDlg(null); router.refresh(); }} />}
      {dlg?.kind === "table" && <TableDialog baseId={baseId} onClose={() => setDlg(null)} onDone={() => { setDlg(null); router.refresh(); }} />}
    </div>
  );
}

const lbl: React.CSSProperties = { display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "var(--color-text-secondary)", marginBottom: 10 };
function ConnectDialog({ graph, from, onClose, onDone }: { graph: Graph; from?: string; onClose: () => void; onDone: () => void }) {
  const [a, setA] = useState(from ?? graph.tables[0]?.id ?? ""); const [b, setB] = useState(graph.tables.find((t) => t.id !== (from ?? graph.tables[0]?.id))?.id ?? "");
  const ta = graph.tables.find((t) => t.id === a), tb = graph.tables.find((t) => t.id === b);
  const [card, setCard] = useState<"one_to_many" | "many_to_one" | "many_to_many" | "one_to_one">("one_to_many");
  const [name, setName] = useState(""); const [inv, setInv] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const sing = (s?: string) => (s ?? "").replace(/s$/, "");
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={520} padding={6} purpose="form">
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 12 }}>Connect tables</h2>
      <div style={{ display: "flex", gap: 8 }}>
        <label style={{ ...lbl, flex: 1 }}>From<select className="ui-input" value={a} onChange={(e) => setA(e.target.value)}>{graph.tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label style={{ ...lbl, flex: 1 }}>To<select className="ui-input" value={b} onChange={(e) => setB(e.target.value)}>{graph.tables.map((t) => <option key={t.id} value={t.id}>{t.name}{t.id === a ? " (itself)" : ""}</option>)}</select></label>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: "0 0 10px" }}><legend style={{ ...lbl, marginBottom: 6 }}>How they relate</legend>
        {([["one_to_many", `Each ${sing(ta?.name)} has many ${tb?.name}; each ${sing(tb?.name)} belongs to one ${sing(ta?.name)}`], ["many_to_one", `Many ${ta?.name} share one ${sing(tb?.name)}`], ["many_to_many", `Many ${ta?.name} ↔ many ${tb?.name}`], ["one_to_one", `Each ${sing(ta?.name)} has exactly one ${sing(tb?.name)}`]] as const).map(([v, l]) => (
          <label key={v} className="fb-check" style={{ display: "flex", gap: 8, marginBottom: 4 }}><input type="radio" name="card" checked={card === v} onChange={() => setCard(v)} />{l}</label>))}
      </fieldset>
      <div style={{ display: "flex", gap: 8 }}>
        <label style={{ ...lbl, flex: 1 }}>Field in {ta?.name}<input className="ui-input" value={name} placeholder={card === "many_to_one" || card === "one_to_one" ? sing(tb?.name) : tb?.name} onChange={(e) => setName(e.target.value)} /></label>
        <label style={{ ...lbl, flex: 1 }}>Field in {tb?.name}<input className="ui-input" value={inv} placeholder={card === "one_to_many" || card === "one_to_one" ? sing(ta?.name) : ta?.name} onChange={(e) => setInv(e.target.value)} /></label>
      </div>
      {err && <p role="alert" style={{ color: "var(--color-text-error)" }}>{err}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="p-tbtn" onClick={onClose}>Cancel</button>
        <button type="button" className="p-tbtn on-blue" disabled={busy || !a || !b} onClick={async () => {
          setBusy(true); setErr("");
          const r = await createRelationshipAction({ fromTableId: a, toTableId: b, cardinality: card, name: name.trim() || (card === "many_to_one" || card === "one_to_one" ? sing(tb?.name) : tb?.name ?? "Link"), inverseName: inv.trim() || (card === "one_to_many" || card === "one_to_one" ? sing(ta?.name) : ta?.name) });
          setBusy(false); if (r.ok) onDone(); else setErr(r.error);
        }}>Create relationship</button>
      </div>
    </Dialog>
  );
}

function JunctionDialog({ graph, onClose, onDone }: { graph: Graph; onClose: () => void; onDone: () => void }) {
  const [a, setA] = useState(graph.tables[0]?.id ?? ""); const [b, setB] = useState(graph.tables[1]?.id ?? "");
  const [name, setName] = useState(""); const [attrs, setAttrs] = useState(""); const [err, setErr] = useState("");
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={500} padding={6} purpose="form">
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Junction table</h2>
      <p className="fd-note" style={{ marginBottom: 12 }}>For many-to-many relationships that need their own details — e.g. Enrolments (with a grade) between Students and Courses.</p>
      <div style={{ display: "flex", gap: 8 }}>
        <label style={{ ...lbl, flex: 1 }}>Between<select className="ui-input" value={a} onChange={(e) => setA(e.target.value)}>{graph.tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label style={{ ...lbl, flex: 1 }}>and<select className="ui-input" value={b} onChange={(e) => setB(e.target.value)}>{graph.tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      </div>
      <label style={lbl}>Table name<input className="ui-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Enrolments" /></label>
      <label style={lbl}>Details on each connection (comma-separated, optional)<input className="ui-input" value={attrs} onChange={(e) => setAttrs(e.target.value)} placeholder="e.g. Role, Start date" /></label>
      {err && <p role="alert" style={{ color: "var(--color-text-error)" }}>{err}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="p-tbtn" onClick={onClose}>Cancel</button>
        <button type="button" className="p-tbtn on-blue" disabled={!name.trim() || !a || !b || a === b} onClick={async () => {
          const r = await createJunctionAction({ aTableId: a, bTableId: b, name: name.trim(), attributes: attrs.split(",").map((s) => s.trim()).filter(Boolean).map((n) => ({ name: n, type: /date/i.test(n) ? "date" : "singleLineText" })) });
          if (r.ok) onDone(); else setErr(r.error);
        }}>Create junction table</button>
      </div>
    </Dialog>
  );
}

function TableDialog({ baseId, onClose, onDone }: { baseId: string; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(""); const [err, setErr] = useState("");
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={420} padding={6} purpose="form">
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 12 }}>New table</h2>
      <label style={lbl}>Name<input autoFocus className="ui-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Suppliers" /></label>
      {err && <p role="alert" style={{ color: "var(--color-text-error)" }}>{err}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" className="p-tbtn" onClick={onClose}>Cancel</button>
        <button type="button" className="p-tbtn on-blue" disabled={!name.trim()} onClick={async () => { const r = await createTableAction(baseId, name.trim()); if (r.ok) onDone(); else setErr(r.error); }}>Create table</button>
      </div>
    </Dialog>
  );
}
