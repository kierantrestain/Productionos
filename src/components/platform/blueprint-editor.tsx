"use client";
/**
 * Editable system blueprint (AI System Architect): review and change the planned tables and fields,
 * relationships (with a diagram), forms, app pages, automations and permissions before anything is built.
 * Every edit is re-validated on the server (reviewPlanAction); building stays disabled while problems remain.
 */
import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { Plan } from "@/server/apps/ai-plan";

type Table = Plan["tables"][number]; type Field = Table["fields"][number];
const TYPES = ["singleLineText", "longText", "number", "currency", "percent", "rating", "checkbox", "singleSelect", "multipleSelects", "date", "dateTime", "duration", "email", "url", "phone", "link", "rollup", "count", "formula"] as const;
const TYPE_LABEL: Record<string, string> = { singleLineText: "Text", longText: "Long text", number: "Number", currency: "Currency", percent: "Percent", rating: "Rating", checkbox: "Checkbox", singleSelect: "Single select", multipleSelects: "Multiple select", date: "Date", dateTime: "Date & time", duration: "Duration", email: "Email", url: "URL", phone: "Phone", link: "Link to table", rollup: "Rollup", count: "Count", formula: "Formula" };
const COMPUTED = ["formula", "rollup", "count", "lookup"];
const ROLES = ["editor", "creator", "owner"] as const;
const newField = (name: string, type = "singleLineText"): Field => ({ name, type: type as Field["type"], choices: [], linkTo: "", via: "", target: "", fn: "", formula: "" });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const uniq = (base: string, taken: string[]) => { let n = base, i = 2; while (taken.some((t) => same(t, n))) n = `${base} ${i++}`; return n; };
const TABS = ["Data", "Relationships", "Forms", "Pages", "Automations", "Permissions"] as const;

export function BlueprintEditor({ plan, onChange }: { plan: Plan; onChange: (p: Plan) => void }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Data");
  const set = (fn: (p: Plan) => void) => { const next = structuredClone(plan) as Plan; next.forms ??= []; next.permissions ??= []; fn(next); onChange(next); };
  const tableNames = plan.tables.map((t) => t.name);
  const counts: Record<string, number> = { Data: plan.tables.length, Relationships: plan.tables.flatMap((t) => t.fields.filter((f) => f.type === "link")).length, Forms: plan.forms?.length ?? 0, Pages: plan.pages.length, Automations: plan.automations.length, Permissions: plan.permissions?.length ?? 0 };

  // Renames go by position, so a temporarily duplicated name never changes the wrong table; references are
  // only rewritten when neither the old nor the new name is shared with another table.
  const renameTable = (ti: number, name: string) => set((p) => {
    const t = p.tables[ti]; const old = t.name; t.name = name;
    if (p.tables.some((x, i) => i !== ti && (same(x.name, old) || same(x.name, name)))) return;
    for (const x of p.tables) for (const f of x.fields) if (same(f.linkTo, old)) f.linkTo = name;
    for (const pg of p.pages) { if (same(pg.table, old)) pg.table = name; for (const c of pg.components) if (same(c.table, old)) c.table = name; }
    for (const f of p.forms) if (same(f.table, old)) f.table = name;
    for (const a of p.automations) { if (same(a.table, old)) a.table = name; if (same(a.createIn, old)) a.createIn = name; }
    for (const pm of p.permissions) if (same(pm.table, old)) pm.table = name;
  });
  const renameField = (ti: number, fi: number, name: string) => set((p) => {
    const t = p.tables[ti]; const table = t.name; const old = t.fields[fi].name; t.fields[fi].name = name;
    if (t.fields.some((x, i) => i !== fi && (same(x.name, old) || same(x.name, name)))) return;
    const fix = (v: string) => (same(v, old) ? name : v);
    for (const f of t.fields) { f.via = fix(f.via); f.formula = f.formula.replaceAll(`{${old}}`, `{${name}}`); }
    for (const pg of p.pages) for (const c of pg.components) if (same(c.table, table) || (c.type === "record" && same(pg.table, table))) { c.field = fix(c.field); c.groupBy = fix(c.groupBy); c.fields = c.fields.map(fix); c.filter.forEach((x) => (x.field = fix(x.field))); }
    for (const f of p.forms) if (same(f.table, table)) f.fields = f.fields.map(fix);
    for (const a of p.automations) if (same(a.table, table)) a.watchField = fix(a.watchField);
  });
  const removeTable = (name: string) => set((p) => {
    p.tables = p.tables.filter((t) => t.name !== name);
    for (const t of p.tables) t.fields = t.fields.filter((f) => !(f.type === "link" && same(f.linkTo, name)));
    p.pages = p.pages.filter((pg) => !(pg.kind === "detail" && same(pg.table, name)));
    for (const pg of p.pages) pg.components = pg.components.filter((c) => !same(c.table, name));
    p.forms = p.forms.filter((f) => !same(f.table, name)); p.permissions = p.permissions.filter((x) => !same(x.table, name));
    p.automations = p.automations.filter((a) => !same(a.table, name) && !same(a.createIn, name));
  });

  return (
    <div className="bp">
      <div role="tablist" aria-label="Blueprint sections" style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 10 }}>
        {TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} className="p-tbtn" data-active={tab === t || undefined} style={tab === t ? { fontWeight: 700, background: "var(--color-background-secondary)" } : undefined} onClick={() => setTab(t)}>{t} · {counts[t]}</button>)}
      </div>
      <div style={{ maxHeight: 400, overflow: "auto", paddingRight: 4 }}>
        {tab === "Data" && <>
          {plan.tables.map((t, ti) => (
            <section key={ti} className="p-basecard" style={{ display: "block", padding: 12, marginBottom: 10 }} aria-label={`Table ${t.name}`}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input className="p-textarea" style={{ fontWeight: 700, flex: 1 }} aria-label="Table name" value={t.name} onChange={(e) => renameTable(ti, e.target.value)} />
                <button type="button" className="p-tbtn" aria-label={`Remove table ${t.name}`} disabled={plan.tables.length < 2} onClick={() => removeTable(t.name)}><Trash2 size={14} /></button>
              </div>
              <table style={{ width: "100%", fontSize: 12, marginTop: 6, borderCollapse: "collapse" }}><tbody>
                {t.fields.map((f, fi) => (
                  <tr key={fi}>
                    <td style={{ padding: 2, width: "32%" }}><input className="p-textarea" aria-label={`Field name in ${t.name}`} value={f.name} onChange={(e) => renameField(ti, fi, e.target.value)} /></td>
                    <td style={{ padding: 2, width: "22%" }}><select className="p-textarea" aria-label={`Type of ${f.name}`} value={f.type} onChange={(e) => set((p) => { const x = p.tables[ti].fields[fi]; x.type = e.target.value as Field["type"]; if (x.type === "link" && !x.linkTo) x.linkTo = p.tables.find((o) => o.name !== t.name)?.name ?? t.name; })}>
                      {TYPES.filter((ty) => fi > 0 || (!COMPUTED.includes(ty) && ty !== "link")).map((ty) => <option key={ty} value={ty}>{TYPE_LABEL[ty]}</option>)}</select></td>
                    <td style={{ padding: 2 }}>
                      {f.type === "link" && <select className="p-textarea" aria-label={`${f.name} links to`} value={f.linkTo} onChange={(e) => set((p) => { p.tables[ti].fields[fi].linkTo = e.target.value; })}>{tableNames.map((n) => <option key={n}>{n}</option>)}</select>}
                      {(f.type === "singleSelect" || f.type === "multipleSelects") && <input className="p-textarea" aria-label={`Options for ${f.name}`} placeholder="Options, comma separated" value={f.choices.join(", ")} onChange={(e) => set((p) => { p.tables[ti].fields[fi].choices = e.target.value.split(",").map((s) => s.trim()).filter(Boolean); })} />}
                      {f.type === "formula" && <input className="p-textarea" aria-label={`Formula for ${f.name}`} placeholder="e.g. {Qty} * {Price}" value={f.formula} onChange={(e) => set((p) => { p.tables[ti].fields[fi].formula = e.target.value; })} />}
                      {(f.type === "rollup" || f.type === "count") && <span style={{ display: "flex", gap: 4 }}>
                        <select className="p-textarea" aria-label={`${f.name} via link`} value={f.via} onChange={(e) => set((p) => { p.tables[ti].fields[fi].via = e.target.value; })}><option value="">Via link…</option>{t.fields.filter((x) => x.type === "link").map((x) => <option key={x.name}>{x.name}</option>)}</select>
                        {f.type === "rollup" && <><input className="p-textarea" aria-label={`${f.name} target field`} placeholder="Field" value={f.target} onChange={(e) => set((p) => { p.tables[ti].fields[fi].target = e.target.value; })} />
                          <select className="p-textarea" aria-label={`${f.name} function`} value={f.fn || "sum"} onChange={(e) => set((p) => { p.tables[ti].fields[fi].fn = e.target.value; })}>{["sum", "avg", "min", "max", "count"].map((x) => <option key={x}>{x}</option>)}</select></>}
                      </span>}
                    </td>
                    <td style={{ width: 28 }}>{fi > 0 && <button type="button" className="p-tbtn" aria-label={`Remove field ${f.name}`} onClick={() => set((p) => { p.tables[ti].fields.splice(fi, 1); })}><Trash2 size={13} /></button>}</td>
                  </tr>))}
              </tbody></table>
              <button type="button" className="p-tbtn" onClick={() => set((p) => { p.tables[ti].fields.push(newField(uniq("New field", t.fields.map((x) => x.name)))); })}><Plus size={13} /> Add field</button>
              {t.sampleRows.length > 0 && <span className="ap-muted" style={{ fontSize: 12, marginLeft: 8 }}>{t.sampleRows.length} fictional example rows</span>}
            </section>))}
          <button type="button" className="p-tbtn" onClick={() => set((p) => { const name = uniq("New table", tableNames); p.tables.push({ name, description: "", sampleRows: [], fields: [newField("Name")] }); p.permissions.push({ table: name, create: "editor", edit: "editor", delete: "creator", records: "all" }); })}><Plus size={13} /> Add table</button>
        </>}

        {tab === "Relationships" && <Relationships plan={plan} onAdd={(from, to, name) => set((p) => { const t = p.tables.find((x) => x.name === from)!; t.fields.push({ ...newField(uniq(name || to, t.fields.map((x) => x.name)), "link"), linkTo: to }); })}
          onRemove={(table, field) => set((p) => { const t = p.tables.find((x) => x.name === table)!; t.fields = t.fields.filter((f) => f.name !== field); })} />}

        {tab === "Forms" && <>
          {(plan.forms ?? []).map((f, i) => {
            const t = plan.tables.find((x) => same(x.name, f.table));
            return (
              <section key={i} className="p-basecard" style={{ display: "block", padding: 12, marginBottom: 10 }} aria-label={`Form ${f.name}`}>
                <div style={{ display: "flex", gap: 6 }}>
                  <input className="p-textarea" style={{ flex: 2 }} aria-label="Form name" value={f.name} onChange={(e) => set((p) => { p.forms[i].name = e.target.value; })} />
                  <select className="p-textarea" style={{ flex: 1 }} aria-label="Form table" value={f.table} onChange={(e) => set((p) => { p.forms[i].table = e.target.value; p.forms[i].fields = [p.tables.find((x) => x.name === e.target.value)!.fields[0].name]; })}>{tableNames.map((n) => <option key={n}>{n}</option>)}</select>
                  <select className="p-textarea" style={{ flex: 1 }} aria-label="Who can submit" value={f.access} onChange={(e) => set((p) => { p.forms[i].access = e.target.value as typeof f.access; })}>
                    <option value="organisation">Organisation members</option><option value="authenticated">Anyone signed in</option><option value="public">Anyone with the link</option></select>
                  <button type="button" className="p-tbtn" aria-label={`Remove form ${f.name}`} onClick={() => set((p) => { p.forms.splice(i, 1); })}><Trash2 size={14} /></button>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", marginTop: 8, fontSize: 12 }}>
                  {t?.fields.filter((x) => !COMPUTED.includes(x.type)).map((x) => <label key={x.name} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                    <input type="checkbox" checked={f.fields.some((n) => same(n, x.name))} onChange={(e) => set((p) => { const ff = p.forms[i]; ff.fields = e.target.checked ? [...ff.fields, x.name] : ff.fields.filter((n) => !same(n, x.name)); })} />{x.name}</label>)}
                </div>
                {f.access === "public" && <p className="ap-muted" style={{ fontSize: 12, marginTop: 6 }}>Public respondents only submit answers; link questions offer only the records you publish for that question.</p>}
              </section>);
          })}
          {!plan.forms?.length && <p className="ap-muted" style={{ fontSize: 12 }}>No forms planned.</p>}
          <button type="button" className="p-tbtn" onClick={() => set((p) => { const t = p.tables[0]; p.forms.push({ name: uniq(`New ${t.name.toLowerCase()}`, p.forms.map((x) => x.name)), table: t.name, fields: t.fields.filter((x) => !COMPUTED.includes(x.type)).map((x) => x.name), access: "organisation" }); })}><Plus size={13} /> Add form</button>
        </>}

        {tab === "Pages" && <>
          {plan.pages.map((pg, i) => (
            <section key={i} className="p-basecard" style={{ display: "block", padding: 12, marginBottom: 10 }} aria-label={`Page ${pg.title}`}>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input className="p-textarea" style={{ flex: 1, fontWeight: 700 }} aria-label="Page title" value={pg.title} onChange={(e) => set((p) => { p.pages[i].title = e.target.value; })} />
                <span className="ap-muted" style={{ fontSize: 12 }}>{pg.kind === "detail" ? `Record page for ${pg.table}` : "Page"}</span>
                <button type="button" className="p-tbtn" aria-label={`Remove page ${pg.title}`} disabled={plan.pages.length < 2} onClick={() => set((p) => { const key = p.pages[i].key; p.pages.splice(i, 1); for (const x of p.pages) for (const c of x.components) { if (c.opensPage === key) c.opensPage = ""; if (c.buttonPage === key) { c.buttonPage = ""; c.buttonAction = "none"; } } })}><Trash2 size={14} /></button>
              </div>
              <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none", fontSize: 12 }}>
                {pg.components.map((c, ci) => <li key={ci} style={{ display: "flex", gap: 6, alignItems: "center", padding: "2px 0" }}>
                  <span className="ap-muted" style={{ width: 70 }}>{c.type}</span>
                  <input className="p-textarea" style={{ flex: 1 }} aria-label={`Title of ${c.type} block`} value={c.title} onChange={(e) => set((p) => { p.pages[i].components[ci].title = e.target.value; })} />
                  <span className="ap-muted">{c.table}</span>
                  <button type="button" className="p-tbtn" aria-label={`Remove ${c.title || c.type} block`} onClick={() => set((p) => { p.pages[i].components.splice(ci, 1); })}><Trash2 size={13} /></button>
                </li>)}
              </ul>
            </section>))}
          <AddListPage tables={tableNames} onAdd={(table) => set((p) => { const t = p.tables.find((x) => x.name === table)!; p.pages.push({ key: uniq(`list-${table.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, p.pages.map((x) => x.key)), title: table, heading: "", icon: "list", kind: "dashboard", table: "", components: [{ type: "table", width: 12, title: table, table, aggregation: "count", field: "", groupBy: "", target: 0, chart: "bar", format: "number", fields: t.fields.slice(0, 6).filter((x) => x.type !== "link").map((x) => x.name), filter: [], relatedVia: "", opensPage: "", text: "", buttonAction: "none", buttonPage: "", buttonSet: [] }] }); })} />
        </>}

        {tab === "Automations" && <>
          <p className="ap-muted" style={{ fontSize: 12, marginBottom: 8 }}>Automations are created switched off; turn them on after checking them in the Automations studio.</p>
          {plan.automations.map((a, i) => (
            <section key={i} className="p-basecard" style={{ display: "block", padding: 12, marginBottom: 10 }} aria-label={`Automation ${a.name}`}>
              <div style={{ display: "flex", gap: 6 }}>
                <input className="p-textarea" style={{ flex: 2 }} aria-label="Automation name" value={a.name} onChange={(e) => set((p) => { p.automations[i].name = e.target.value; })} />
                <select className="p-textarea" style={{ flex: 1 }} aria-label="Trigger table" value={a.table} onChange={(e) => set((p) => { p.automations[i].table = e.target.value; p.automations[i].watchField = ""; p.automations[i].filter = []; })}>{tableNames.map((n) => <option key={n}>{n}</option>)}</select>
                <select className="p-textarea" style={{ flex: 1 }} aria-label="Trigger" value={a.when} onChange={(e) => set((p) => { p.automations[i].when = e.target.value as typeof a.when; })}><option value="record_created">When created</option><option value="record_updated">When updated</option></select>
                <button type="button" className="p-tbtn" aria-label={`Remove automation ${a.name}`} onClick={() => set((p) => { p.automations.splice(i, 1); })}><Trash2 size={14} /></button>
              </div>
              <p className="ap-muted" style={{ fontSize: 12, marginTop: 6 }}>Then: {a.action === "create_record" ? `create a ${a.createIn} record${a.linkVia ? ` linked via ${a.linkVia}` : ""}` : `comment “${a.comment}”`}</p>
            </section>))}
          {!plan.automations.length && <p className="ap-muted" style={{ fontSize: 12 }}>None planned.</p>}
        </>}

        {tab === "Permissions" && <table style={{ width: "100%", fontSize: 12 }} aria-label="Table permissions">
          <thead><tr style={{ textAlign: "left" }}><th>Table</th><th>Create</th><th>Edit</th><th>Delete</th><th>Below creator, people see</th></tr></thead>
          <tbody>{plan.tables.map((t) => {
            const pm = plan.permissions?.find((x) => same(x.table, t.name)) ?? { table: t.name, create: "editor", edit: "editor", delete: "creator", records: "all" } as const;
            const upd = (k: "create" | "edit" | "delete" | "records", v: string) => set((p) => { let x = p.permissions.find((y) => same(y.table, t.name)); if (!x) { x = { ...pm }; p.permissions.push(x); } (x as Record<string, string>)[k] = v; });
            return <tr key={t.name}><td><strong>{t.name}</strong></td>
              {(["create", "edit", "delete"] as const).map((k) => <td key={k}><select className="p-textarea" aria-label={`${t.name}: minimum role to ${k}`} value={pm[k]} onChange={(e) => upd(k, e.target.value)}>{ROLES.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}s and above</option>)}</select></td>)}
              <td><select className="p-textarea" aria-label={`${t.name}: record visibility`} value={pm.records} onChange={(e) => upd("records", e.target.value)}><option value="all">All records</option><option value="own">Only records they created</option></select></td></tr>;
          })}</tbody></table>}
      </div>
    </div>
  );
}

function AddListPage({ tables, onAdd }: { tables: string[]; onAdd: (t: string) => void }) {
  const [t, setT] = useState(tables[0] ?? "");
  return <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
    <select className="p-textarea" style={{ width: 200 }} aria-label="Table for new list page" value={t} onChange={(e) => setT(e.target.value)}>{tables.map((n) => <option key={n}>{n}</option>)}</select>
    <button type="button" className="p-tbtn" disabled={!t} onClick={() => onAdd(t)}><Plus size={13} /> Add list page</button></div>;
}

/** Diagram of planned tables and their links, plus add/remove relationship. */
function Relationships({ plan, onAdd, onRemove }: { plan: Plan; onAdd: (from: string, to: string, name: string) => void; onRemove: (table: string, field: string) => void }) {
  const names = plan.tables.map((t) => t.name);
  const [from, setFrom] = useState(names[0] ?? ""); const [to, setTo] = useState(names[1] ?? names[0] ?? ""); const [name, setName] = useState("");
  const links = plan.tables.flatMap((t) => t.fields.filter((f) => f.type === "link").map((f) => ({ from: t.name, to: f.linkTo, field: f.name })));
  const W = 640, H = Math.max(220, 120 + Math.ceil(names.length / 3) * 90);
  const pos = useMemo(() => new Map(names.map((n, i) => { const a = (2 * Math.PI * i) / Math.max(1, names.length) - Math.PI / 2; return [n, { x: W / 2 + Math.cos(a) * (W / 2 - 90), y: H / 2 + Math.sin(a) * (H / 2 - 40) }]; })), [names.join("|"), H]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Relationship diagram: ${links.map((l) => `${l.from} to ${l.to}`).join(", ") || "no relationships"}`} style={{ background: "var(--color-background-secondary)", borderRadius: 8 }}>
      {links.map((l, i) => { const a = pos.get(l.from), b = pos.get(l.to); if (!a || !b) return null; const self = l.from === l.to;
        return <g key={i}>{self ? <path d={`M${a.x + 40} ${a.y - 10} q 40 -40 0 -40`} fill="none" stroke="var(--color-border-primary, #888)" /> : <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--color-border-primary, #888)" strokeWidth={1.5} />}
          <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 4} fontSize={10} textAnchor="middle" fill="currentColor">{l.field}</text></g>; })}
      {names.map((n) => { const p = pos.get(n)!; return <g key={n}><rect x={p.x - 70} y={p.y - 16} width={140} height={32} rx={6} fill="var(--color-background-primary, #fff)" stroke="var(--color-border-primary, #888)" /><text x={p.x} y={p.y + 4} fontSize={12} fontWeight={700} textAnchor="middle" fill="currentColor">{n.length > 20 ? n.slice(0, 19) + "…" : n}</text></g>; })}
    </svg>
    <ul style={{ fontSize: 12, padding: 0, listStyle: "none", margin: "8px 0" }}>
      {links.map((l, i) => <li key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>{l.from}.<strong>{l.field}</strong> → {l.to} <span className="ap-muted">(reverse link created in {l.to})</span>
        <button type="button" className="p-tbtn" aria-label={`Remove relationship ${l.from}.${l.field}`} onClick={() => onRemove(l.from, l.field)}><Trash2 size={13} /></button></li>)}
    </ul>
    <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
      <select className="p-textarea" aria-label="Relationship from" value={from} onChange={(e) => setFrom(e.target.value)}>{names.map((n) => <option key={n}>{n}</option>)}</select>→
      <select className="p-textarea" aria-label="Relationship to" value={to} onChange={(e) => setTo(e.target.value)}>{names.map((n) => <option key={n}>{n}</option>)}</select>
      <input className="p-textarea" aria-label="Link field name" placeholder={`Field name (default ${to})`} value={name} onChange={(e) => setName(e.target.value)} />
      <button type="button" className="p-tbtn" disabled={!from || !to} onClick={() => { onAdd(from, to, name.trim()); setName(""); }}><Plus size={13} /> Add relationship</button>
    </div>
  </>;
}
