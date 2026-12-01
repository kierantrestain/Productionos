"use client";
/**
 * The one form renderer: share links, the in-app form view and designer preview, apps and portals.
 * Logic, validation and required checks mirror the server (which re-checks everything).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Plus, Search, Trash2, X } from "lucide-react";
import type { ClientField } from "@/components/platform/types";
import { cleanAnswers, isBlock, missingRequired, pagesOf, safeRedirect, validationErrors, visibleItems, type FormItem } from "@/lib/platform/form-logic";
import { renderTemplate } from "@/lib/apps/expressions";

export type Choice = { ref: string; label: string; details?: string[] };
type SubField = { fieldId: string; required?: boolean; label?: string; f: ClientField };
export type RenderItem = FormItem & { f?: ClientField; lineFields?: SubField[]; createFields?: SubField[]; people?: Choice[] };
export type RenderForm = {
  title: string; description?: string; submitLabel?: string; successMessage?: string; color: string;
  branding?: { accent?: string; logoUrl?: string; coverUrl?: string } | null;
  closed?: boolean; redirectUrl?: string; allowAnother?: boolean; updating?: boolean;
  locked?: string[]; initial?: Record<string, unknown>; respondent?: { name: string } | null;
  items: RenderItem[];
};
export type FormApi = {
  choices: (questionId: string, lineFieldId: string | undefined, q: string, answers: Record<string, unknown>) => Promise<{ needsSearch: boolean; choices: Choice[] } | { error: string }>;
  upload?: (fieldId: string, file: File) => Promise<{ id: string; filename: string; size: number; type: string } | { error: string }>;
  submit: (input: { answers: Record<string, unknown>; submissionKey: string }) => Promise<string | null>;
};

const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9_-]/g, "");
const inp: React.CSSProperties = { width: "100%", minHeight: 40, border: "1px solid var(--color-border)", borderRadius: 8, background: "var(--color-background-surface)", color: "var(--color-text-primary)", font: "inherit", padding: "8px 12px", boxSizing: "border-box" };

export function FormRenderer({ form, api, onTitle, onDescription, embed }: { form: RenderForm; api: FormApi; onTitle?: (t: string) => void; onDescription?: (d: string) => void; embed?: boolean }) {
  const [vals, setVals] = useState<Record<string, unknown>>(form.initial ?? {});
  const [err, setErr] = useState(""); const [done, setDone] = useState(false); const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const key = useRef(newKey());
  useEffect(() => { setVals(form.initial ?? {}); }, [form.initial]);
  const items = form.items;
  const shown = visibleItems(items, vals);
  const pages = (pagesOf(items) as RenderItem[][]).map((pg) => pg.filter((it) => shown.has(it.fieldId))).filter((pg) => pg.length);
  const cur = Math.min(page, Math.max(0, pages.length - 1));
  const last = cur >= pages.length - 1;
  const locked = new Set(form.locked ?? []);
  const label = (it: RenderItem) => it.label || it.f?.name || "";
  const accent = form.branding?.accent && /^#[0-9a-f]{6}$/i.test(form.branding.accent) ? form.branding.accent : undefined;

  if (done) return (
    <div style={{ padding: 40, textAlign: "center" }} role="status">
      <div className="fb-done" aria-hidden><Check size={26} /></div>
      <h2 style={{ fontSize: 22, fontWeight: 700, margin: "12px 0 8px" }}>{form.updating ? "Saved" : "Thank you"}</h2>
      <p style={{ whiteSpace: "pre-wrap" }}>{form.successMessage || (form.updating ? "Your changes have been saved." : "Your response has been recorded.")}</p>
      {form.allowAnother && <button type="button" className="p-tbtn" style={{ marginTop: 16 }} onClick={() => { setVals(form.initial ?? {}); setPage(0); setDone(false); key.current = newKey(); }}>Submit another response</button>}
    </div>
  );

  const check = (pg: FormItem[]) => {
    const m = missingRequired(pg, vals, shown);
    const bad = validationErrors(pg, vals, shown);
    const fe: Record<string, string> = {};
    for (const x of m) fe[x.fieldId] = "This question is required.";
    for (const b of bad) fe[b.fieldId] ??= b.message;
    // Line items: required columns.
    for (const it of pg as RenderItem[]) if (it.lineItems && shown.has(it.fieldId)) {
      const rows = (vals[it.fieldId] as Record<string, unknown>[] | undefined) ?? [];
      if (it.lineItems.min && rows.length < it.lineItems.min) fe[it.fieldId] ??= `Add at least ${it.lineItems.min}.`;
      rows.forEach((r, i) => { for (const c of it.lineFields ?? []) if (c.required && (r[c.fieldId] === undefined || r[c.fieldId] === "" || (Array.isArray(r[c.fieldId]) && !(r[c.fieldId] as unknown[]).length))) fe[it.fieldId] ??= `Row ${i + 1}: ${c.label || c.f.name} is required.`; });
    }
    setFieldErr(fe);
    const first = Object.keys(fe)[0];
    if (first) { setErr("Please fix the highlighted questions."); document.getElementById(`ff-${first}`)?.focus(); return false; }
    setErr(""); return true;
  };

  const brandStyle = accent ? ({ ["--color-accent" as string]: accent } as React.CSSProperties) : undefined;
  return (
    <form style={{ padding: embed ? 20 : 28, ...brandStyle }} noValidate aria-label={form.title} onSubmit={async (e) => {
      e.preventDefault();
      if (!last) { if (check(pages[cur] ?? [])) { setPage(cur + 1); window.scrollTo?.({ top: 0 }); } return; }
      if (!check(items)) return;
      setBusy(true);
      const r = await api.submit({ answers: cleanAnswers(items, vals), submissionKey: key.current });
      setBusy(false);
      if (r) { setErr(r); return; }
      const go = safeRedirect(form.redirectUrl); if (go) { window.location.href = go; return; }
      setDone(true);
    }}>
      {form.branding?.coverUrl && /^https:\/\//.test(form.branding.coverUrl) && <img src={form.branding.coverUrl} alt="" style={{ width: "calc(100% + 56px)", margin: "-28px -28px 20px", maxHeight: 180, objectFit: "cover", display: "block" }} />}
      {form.branding?.logoUrl && /^https:\/\//.test(form.branding.logoUrl) && <img src={form.branding.logoUrl} alt="" style={{ height: 36, marginBottom: 12 }} />}
      {onTitle ? <input aria-label="Form title" defaultValue={form.title} onBlur={(e) => e.target.value !== form.title && onTitle(e.target.value)} style={{ fontSize: 24, fontWeight: 700, border: 0, background: "transparent", color: "inherit", width: "100%", marginBottom: 6 }} />
        : <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 6 }}>{form.title}</h1>}
      {onDescription ? <textarea aria-label="Form description" className="p-textarea" rows={2} defaultValue={form.description ?? ""} placeholder="Add a description" onBlur={(e) => e.target.value !== (form.description ?? "") && onDescription(e.target.value)} style={{ marginBottom: 16 }} />
        : form.description && cur === 0 ? <p style={{ color: "var(--color-text-secondary)", marginBottom: 16, whiteSpace: "pre-wrap" }}>{form.description}</p> : null}
      {form.respondent && <p style={{ fontSize: 13, color: "var(--color-text-secondary)", marginBottom: 12 }}>Answering as {form.respondent.name}</p>}
      {form.updating && <p className="fb-closed" role="status" style={{ marginBottom: 12 }}>You&apos;re updating an existing record.</p>}
      {pages.length > 1 && <div className="fb-progress" role="progressbar" aria-valuemin={1} aria-valuemax={pages.length} aria-valuenow={cur + 1} aria-label={`Page ${cur + 1} of ${pages.length}`}><span style={{ width: `${((cur + 1) / pages.length) * 100}%` }} /><small>Page {cur + 1} of {pages.length}</small></div>}
      <div className="fr-grid">
        {(pages[cur] ?? []).map((it) => isBlock(it) ? <BlockView key={it.fieldId} it={it} vals={vals} items={items} /> : (
          <div key={it.fieldId} className={`fr-q ${it.width === "half" ? "half" : ""}`} data-invalid={fieldErr[it.fieldId] ? "true" : undefined}>
            <label htmlFor={`ff-${it.fieldId}`} id={`fl-${it.fieldId}`} style={{ display: "flex", gap: 6, fontWeight: 600, fontSize: 15, marginBottom: 4 }}>{label(it)}{it.required && <span style={{ color: "var(--color-text-red)" }} aria-label="required">*</span>}{locked.has(it.fieldId) && <span className="chip gray" style={{ fontWeight: 500 }}>Pre-filled</span>}</label>
            {(it.help || it.f?.description) && <div id={`fh-${it.fieldId}`} style={{ fontSize: 13, color: "var(--color-text-secondary)", marginBottom: 6 }}>{it.help || it.f?.description}</div>}
            <Question it={it} value={vals[it.fieldId]} vals={vals} api={api} locked={locked.has(it.fieldId)} onChange={(v) => { setVals((s) => ({ ...s, [it.fieldId]: v })); if (fieldErr[it.fieldId]) setFieldErr((x) => { const n = { ...x }; delete n[it.fieldId]; return n; }); }} />
            {fieldErr[it.fieldId] && <p role="alert" style={{ color: "var(--color-text-error)", fontSize: 13, margin: "4px 0 0" }}>{fieldErr[it.fieldId]}</p>}
          </div>
        ))}
      </div>
      {!pages.length && <p style={{ color: "var(--color-text-secondary)" }}>This form has no questions yet.</p>}
      {err && <p role="alert" style={{ color: "var(--color-text-error)", margin: "0 0 12px" }}>{err}</p>}
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        {cur > 0 && <button type="button" className="p-tbtn" style={{ height: 40, padding: "0 16px" }} onClick={() => { setErr(""); setPage(cur - 1); }}><ChevronLeft size={15} />Back</button>}
        <button type="submit" disabled={busy || !pages.length} className="fr-submit">{busy ? "Submitting…" : last ? form.submitLabel || (form.updating ? "Save changes" : "Submit") : <>Next <ChevronRight size={15} style={{ verticalAlign: -3 }} /></>}</button>
      </div>
    </form>
  );
}

function BlockView({ it, vals, items }: { it: RenderItem; vals: Record<string, unknown>; items: RenderItem[] }) {
  const b = it.block!;
  if (b.type === "divider") return <hr className="fr-wide" style={{ border: 0, borderTop: "1px solid var(--color-border)", margin: "8px 0 16px" }} />;
  if (b.type === "image") return b.url && /^https:\/\//.test(b.url) ? <img className="fr-wide" src={b.url} alt={b.alt ?? ""} style={{ maxWidth: "100%", borderRadius: 8, margin: "4px 0 16px" }} /> : null;
  if (b.type === "heading" || b.type === "section") return <h2 className="fr-wide" style={{ fontSize: 18, fontWeight: 700, margin: "8px 0 10px" }}>{b.text}</h2>;
  if (b.type === "calc") {
    const fields = items.filter((x) => x.f).map((x) => ({ id: x.fieldId, name: x.label || x.f!.name }));
    const values = Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, typeof v === "string" && v !== "" && !isNaN(Number(v)) ? Number(v) : v]));
    return <p className="fr-wide fr-calc" aria-live="polite">{renderTemplate(b.text, { fields, values, vars: {} })}</p>;
  }
  return <p className="fr-wide" style={{ whiteSpace: "pre-wrap", color: "var(--color-text-secondary)", margin: "0 0 16px" }}>{b.text}</p>;
}

function Question({ it, value, vals, api, locked, onChange }: { it: RenderItem; value: unknown; vals: Record<string, unknown>; api: FormApi; locked: boolean; onChange: (v: unknown) => void }) {
  const f = it.f!; const id = `ff-${it.fieldId}`; const ph = it.placeholder ? { placeholder: it.placeholder } : {};
  const desc = { "aria-describedby": it.help || f.description ? `fh-${it.fieldId}` : undefined };
  if (locked) {
    const shown = Array.isArray(value) ? value.map((x) => (x as Choice).label ?? String(x)).join(", ") : String(value ?? "");
    return <div id={id} tabIndex={0} style={{ ...inp, background: "var(--color-background-neutral, transparent)" }}>{shown || "—"}</div>;
  }
  if (it.lineItems) return <LineItems it={it} value={value} vals={vals} api={api} onChange={onChange} />;
  if (f.type === "link") return <LinkPicker id={id} questionId={it.fieldId} multiple={!!it.link?.multiple} allowCreate={!!it.link?.allowCreate} createFields={it.createFields ?? []} value={value} vals={vals} api={api} onChange={onChange} />;
  if (f.type === "user") return <PeoplePicker id={id} people={it.people ?? []} multiple={!!it.link?.multiple} value={value} onChange={onChange} />;
  if (f.type === "attachment") return it.signature ? <SignaturePad id={id} fieldId={it.fieldId} value={value} api={api} onChange={onChange} /> : <FileQuestion id={id} fieldId={it.fieldId} value={value} api={api} onChange={onChange} />;
  return <PlainInput id={id} f={f} value={value} onChange={onChange} ph={ph} desc={desc} />;
}

export function PlainInput({ id, f, value, onChange, ph = {}, desc = {} }: { id: string; f: ClientField; value: unknown; onChange: (v: unknown) => void; ph?: object; desc?: object }) {
  const p = { id, style: inp, ...ph, ...desc };
  switch (f.type) {
    case "longText": return <textarea rows={4} {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "checkbox": return <input id={id} type="checkbox" {...desc} checked={!!value} onChange={(e) => onChange(e.target.checked)} />;
    case "singleSelect": return <select {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value || null)}><option value="">Choose…</option>{f.options.choices?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>;
    case "multipleSelects": { const cur = (value as string[]) ?? []; return <div id={id} role="group" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{f.options.choices?.map((c) => <label key={c.id} className={`chip ${c.color}`} style={{ cursor: "pointer" }}><input type="checkbox" checked={cur.includes(c.id)} onChange={() => onChange(cur.includes(c.id) ? cur.filter((x) => x !== c.id) : [...cur, c.id])} /> {c.name}</label>)}</div>; }
    case "date": return <input type={f.options.includeTime ? "datetime-local" : "date"} {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "dateTime": return <input type="datetime-local" {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "rating": { const max = f.options.max ?? 5; return <span id={id} role="radiogroup" className="stars" style={{ fontSize: 22, cursor: "pointer" }}>{Array.from({ length: max }, (_, i) => <span key={i} role="radio" aria-checked={Number(value ?? 0) === i + 1} aria-label={`${i + 1} stars`} tabIndex={0} className={i < Number(value ?? 0) ? "" : "off"} onClick={() => onChange(i + 1)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onChange(i + 1); } }}>★</span>)}</span>; }
    case "number": case "currency": case "percent": case "duration": return <input inputMode="decimal" {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "email": return <input type="email" autoComplete="email" {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "url": return <input type="url" {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "phone": return <input type="tel" autoComplete="tel" {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    default: return <input {...p} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
  }
}

type Picked = Choice | { create: Record<string, unknown>; label: string };
const pickedLabel = (p: Picked) => p.label;

function LinkPicker({ id, questionId, lineFieldId, multiple, allowCreate, createFields, value, vals, api, onChange }: { id: string; questionId: string; lineFieldId?: string; multiple: boolean; allowCreate: boolean; createFields: SubField[]; value: unknown; vals: Record<string, unknown>; api: FormApi; onChange: (v: unknown) => void }) {
  const picked = (Array.isArray(value) ? value : []) as Picked[];
  const [q, setQ] = useState(""); const [open, setOpen] = useState(false); const [res, setRes] = useState<{ needsSearch: boolean; choices: Choice[] } | null>(null);
  const [msg, setMsg] = useState(""); const [active, setActive] = useState(0); const [creating, setCreating] = useState<Record<string, unknown> | null>(null);
  const depKey = useMemo(() => JSON.stringify(vals), [vals]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(async () => {
      const r = await api.choices(questionId, lineFieldId, q, vals);
      if ("error" in r) { setMsg(r.error); setRes(null); } else { setMsg(""); setRes(r); setActive(0); }
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, open, depKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (c: Picked) => { onChange(multiple ? [...picked.filter((x) => !("ref" in x && "ref" in c && x.ref === c.ref)), c] : [c]); setQ(""); if (!multiple) setOpen(false); };
  const listId = `${id}-list`;
  const choices = (res?.choices ?? []).filter((c) => !picked.some((p) => "ref" in p && p.ref === c.ref));
  return (
    <div className="fr-link">
      {picked.length > 0 && <ul className="fr-chips" aria-label="Selected">{picked.map((p, i) => <li key={i} className="chip blue">{pickedLabel(p)}{"create" in p && <small> (new)</small>}<button type="button" aria-label={`Remove ${pickedLabel(p)}`} onClick={() => onChange(picked.filter((_, j) => j !== i))}><X size={12} /></button></li>)}</ul>}
      {(multiple || !picked.length) && !creating && (
        <div style={{ position: "relative" }}>
          <Search size={14} style={{ position: "absolute", left: 10, top: 13, color: "var(--color-text-secondary)" }} aria-hidden />
          <input id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={open && choices[active] ? `${listId}-${active}` : undefined}
            style={{ ...inp, paddingLeft: 30 }} placeholder="Search…" value={q} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
            onChange={(e) => { setQ(e.target.value); setOpen(true); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, Math.max(0, choices.length - 1))); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
              else if (e.key === "Enter" && open && choices[active]) { e.preventDefault(); add(choices[active]); }
              else if (e.key === "Escape") setOpen(false);
            }} />
          {open && (
            <ul id={listId} role="listbox" className="fr-options">
              {msg && <li className="fr-hint">{msg}</li>}
              {res?.needsSearch && !q && <li className="fr-hint">Type at least 2 characters to search.</li>}
              {res && !res.needsSearch && !choices.length && <li className="fr-hint">No matches.</li>}
              {choices.map((c, i) => <li key={c.ref} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); add(c); }}><strong>{c.label}</strong>{c.details?.length ? <small>{c.details.join(" · ")}</small> : null}</li>)}
              {allowCreate && <li role="option" aria-selected={false} className="fr-create" onMouseDown={(e) => { e.preventDefault(); setCreating(createFields[0] && q ? { [createFields[0].fieldId]: q } : {}); setOpen(false); }}><Plus size={13} /> Create a new one{q ? ` “${q}”` : ""}</li>}
            </ul>
          )}
        </div>
      )}
      {creating && (
        <fieldset className="fr-nested">
          <legend>New record</legend>
          {createFields.map((c) => <label key={c.fieldId} className="fr-sub">{c.label || c.f.name}<PlainInput id={`${id}-new-${c.fieldId}`} f={c.f} value={creating[c.fieldId]} onChange={(v) => setCreating({ ...creating, [c.fieldId]: v })} /></label>)}
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button type="button" className="p-tbtn on-blue" onClick={() => { const first = createFields[0]; const lbl = String((first && creating[first.fieldId]) || "New record"); add({ create: creating, label: lbl }); setCreating(null); }}>Add</button>
            <button type="button" className="p-tbtn" onClick={() => setCreating(null)}>Cancel</button>
          </div>
        </fieldset>
      )}
    </div>
  );
}

function PeoplePicker({ id, people, multiple, value, onChange }: { id: string; people: Choice[]; multiple: boolean; value: unknown; onChange: (v: unknown) => void }) {
  const picked = (Array.isArray(value) ? value : []) as Choice[];
  if (!multiple) return <select id={id} style={inp} value={picked[0]?.ref ?? ""} onChange={(e) => { const p = people.find((x) => x.ref === e.target.value); onChange(p ? [p] : []); }}><option value="">Choose a person…</option>{people.map((p) => <option key={p.ref} value={p.ref}>{p.label}</option>)}</select>;
  return <div id={id} role="group" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{people.map((p) => { const on = picked.some((x) => x.ref === p.ref); return <label key={p.ref} className={`chip ${on ? "blue" : "gray"}`} style={{ cursor: "pointer" }}><input type="checkbox" checked={on} onChange={() => onChange(on ? picked.filter((x) => x.ref !== p.ref) : [...picked, p])} /> {p.label}</label>; })}</div>;
}

function LineItems({ it, value, vals, api, onChange }: { it: RenderItem; value: unknown; vals: Record<string, unknown>; api: FormApi; onChange: (v: unknown) => void }) {
  const rows = (Array.isArray(value) ? value : []) as Record<string, unknown>[];
  const cols = it.lineFields ?? [];
  const max = Math.min(it.lineItems?.max ?? 100, 100);
  const set = (i: number, k: string, v: unknown) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div id={`ff-${it.fieldId}`} tabIndex={-1} className="fr-lines">
      {rows.map((r, i) => (
        <fieldset key={i} className="fr-line">
          <legend>{(it.label || it.f?.name) ?? "Item"} {i + 1}</legend>
          <div className="fr-line-grid">
            {cols.map((c) => <label key={c.fieldId} className="fr-sub">{c.label || c.f.name}{c.required && <span style={{ color: "var(--color-text-red)" }} aria-label="required"> *</span>}
              {c.f.type === "link" ? <LinkPicker id={`ff-${it.fieldId}-${i}-${c.fieldId}`} questionId={it.fieldId} lineFieldId={c.fieldId} multiple={false} allowCreate={false} createFields={[]} value={r[c.fieldId]} vals={vals} api={api} onChange={(v) => set(i, c.fieldId, v)} />
                : <PlainInput id={`ff-${it.fieldId}-${i}-${c.fieldId}`} f={c.f} value={r[c.fieldId]} onChange={(v) => set(i, c.fieldId, v)} />}
            </label>)}
          </div>
          <button type="button" className="p-tbtn" aria-label={`Remove row ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 size={13} /> Remove</button>
        </fieldset>
      ))}
      {rows.length < max && <button type="button" className="p-tbtn" onClick={() => onChange([...rows, {}])}><Plus size={13} /> {it.lineItems?.addLabel || "Add a row"}</button>}
    </div>
  );
}

type UploadedFile = { id: string; filename: string; size: number; type: string };
function FileQuestion({ id, fieldId, value, api, onChange }: { id: string; fieldId: string; value: unknown; api: FormApi; onChange: (v: unknown) => void }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const files = (value as UploadedFile[] | undefined) ?? [];
  if (!api.upload) return <p style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>People answering through the shared link can upload files here (up to 10 MB each).</p>;
  return (
    <div>
      <input id={id} type="file" multiple disabled={busy || files.length >= 10} onChange={async (e) => {
        const list = [...(e.target.files ?? [])].slice(0, 10 - files.length); e.target.value = ""; setErr(""); setBusy(true);
        const added: UploadedFile[] = [];
        for (const file of list) { const r = await api.upload!(fieldId, file); if ("error" in r) { setErr(`${file.name}: ${r.error}`); break; } added.push(r); }
        setBusy(false); if (added.length) onChange([...files, ...added]);
      }} />
      {busy && <span role="status" style={{ fontSize: 12, marginLeft: 8 }}>Uploading…</span>}
      {err && <p role="alert" style={{ color: "var(--color-text-error)", fontSize: 12, margin: "4px 0 0" }}>{err}</p>}
      {files.length > 0 && <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0", display: "grid", gap: 4 }}>{files.map((x) => <li key={x.id} style={{ display: "flex", gap: 8, fontSize: 13, alignItems: "center" }}><Check size={14} color="#15803d" />{x.filename}<span style={{ color: "var(--color-text-secondary)" }}>{Math.max(1, Math.round(x.size / 1024))} KB</span><button type="button" className="p-tbtn" aria-label={`Remove ${x.filename}`} onClick={() => onChange(files.filter((y) => y.id !== x.id))}>Remove</button></li>)}</ul>}
    </div>
  );
}

function SignaturePad({ id, fieldId, value, api, onChange }: { id: string; fieldId: string; value: unknown; api: FormApi; onChange: (v: unknown) => void }) {
  const ref = useRef<HTMLCanvasElement>(null); const drawing = useRef(false); const [dirty, setDirty] = useState(false); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const files = (value as UploadedFile[] | undefined) ?? [];
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [(e.clientX - r.left) * (ref.current!.width / r.width), (e.clientY - r.top) * (ref.current!.height / r.height)]; };
  if (files.length) return <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}><Check size={14} color="#15803d" />Signature captured<button type="button" className="p-tbtn" onClick={() => onChange([])}>Sign again</button></div>;
  if (!api.upload) return <p style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>Respondents draw their signature here.</p>;
  return (
    <div>
      <canvas id={id} ref={ref} width={600} height={160} role="img" aria-label="Signature pad: draw your signature with a mouse, pen or finger" tabIndex={0}
        style={{ width: "100%", height: 160, border: "1px dashed var(--color-border)", borderRadius: 8, background: "#fff", touchAction: "none" }}
        onPointerDown={(e) => { drawing.current = true; const c = ref.current!.getContext("2d")!; c.lineWidth = 2.5; c.lineCap = "round"; c.strokeStyle = "#111"; const [x, y] = pos(e); c.beginPath(); c.moveTo(x, y); }}
        onPointerMove={(e) => { if (!drawing.current) return; const c = ref.current!.getContext("2d")!; const [x, y] = pos(e); c.lineTo(x, y); c.stroke(); setDirty(true); }}
        onPointerUp={() => { drawing.current = false; }} onPointerLeave={() => { drawing.current = false; }} />
      <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
        <button type="button" className="p-tbtn on-blue" disabled={!dirty || busy} onClick={async () => {
          setBusy(true); setErr("");
          const blob = await new Promise<Blob | null>((res) => ref.current!.toBlob(res, "image/png"));
          if (!blob) { setBusy(false); setErr("Couldn't capture the signature."); return; }
          const r = await api.upload!(fieldId, new File([blob], "signature.png", { type: "image/png" }));
          setBusy(false);
          if ("error" in r) setErr(r.error); else onChange([r]);
        }}>{busy ? "Saving…" : "Use this signature"}</button>
        <button type="button" className="p-tbtn" onClick={() => { ref.current!.getContext("2d")!.clearRect(0, 0, 600, 160); setDirty(false); }}>Clear</button>
      </div>
      {err && <p role="alert" style={{ color: "var(--color-text-error)", fontSize: 12 }}>{err}</p>}
    </div>
  );
}
