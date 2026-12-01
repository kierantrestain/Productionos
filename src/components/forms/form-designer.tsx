"use client";
/**
 * Forms Studio designer: library (questions + layout blocks) → canvas (drag to reorder) → inspector
 * (question, logic, relational settings) with live preview, settings, sharing and responses.
 * Edits save to the draft; respondents see the published version until "Publish".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { AlignLeft, Calculator, Copy, Eye, LayoutTemplate, GripVertical, Heading, Image as ImageIcon, Link2, Minus, PanelTop, Plus, Rows3, Send, Trash2, Users } from "lucide-react";
import type { ViewConfig } from "@/db/schema";
import type { ClientField } from "@/components/platform/types";
import { formClosed, isBlock, isCondGroup, type CondOp, type FormCond, type FormCondGroup, type FormCondLeaf, type FormItem } from "@/lib/platform/form-logic";
import { FormRenderer, type FormApi, type RenderForm } from "./form-renderer";
import { FormTemplatesDialog } from "./form-templates-dialog";
import * as A from "@/app/form-designer-actions";

type Cfg = NonNullable<ViewConfig["form"]> & { items?: FormItem[]; access?: { mode: string }; maxResponses?: number; onePerRespondent?: boolean; dedupe?: { fieldIds: string[]; message?: string }; notify?: string[]; branding?: { accent?: string; logoUrl?: string; coverUrl?: string } };
type DField = { id: string; name: string; type: string; options: Record<string, unknown>; writable: boolean };
type DTable = { id: string; name: string; primaryFieldId: string | null; fields: DField[]; views: { id: string; name: string }[] };
type DData = { tableId: string; shareToken: string | null; liveVersion: number | null; draftDiffers: boolean; tables: DTable[]; people: { id: string; name: string }[] };

const BLOCKS: { type: NonNullable<FormItem["block"]>["type"]; label: string; icon: typeof Heading; text?: string }[] = [
  { type: "heading", label: "Heading", icon: Heading, text: "Section heading" },
  { type: "text", label: "Text", icon: AlignLeft, text: "Explain what you need and why." },
  { type: "section", label: "Conditional section", icon: PanelTop, text: "More details" },
  { type: "image", label: "Image", icon: ImageIcon },
  { type: "divider", label: "Divider", icon: Minus },
  { type: "calc", label: "Calculated value", icon: Calculator, text: "Total: {{ {Quantity} * {Unit price} }}" },
];
const OPS: { op: CondOp; label: string; needs?: boolean }[] = [
  { op: "isNotEmpty", label: "is answered" }, { op: "isEmpty", label: "is not answered" }, { op: "is", label: "is", needs: true }, { op: "isNot", label: "is not", needs: true },
  { op: "contains", label: "contains", needs: true }, { op: "gt", label: "is greater than", needs: true }, { op: "lt", label: "is less than", needs: true }, { op: "isChecked", label: "is ticked" },
];
const lbl: React.CSSProperties = { display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "var(--color-text-secondary)", marginBottom: 10 };

export function FormDesigner({ viewId, viewName, config, onConfig, canEdit, color, allFields, baseId }: { baseId?: string; viewId: string; viewName: string; config: ViewConfig; onConfig: (patch: Partial<ViewConfig>) => void | Promise<void>; canEdit: boolean; color: string; allFields: ClientField[] }) {
  const cfg = (config.form ?? {}) as Cfg;
  const [data, setData] = useState<DData | null>(null);
  const [tab, setTab] = useState<"build" | "settings" | "share" | "responses">("build");
  const [sel, setSel] = useState<string | null>(null);
  const [preview, setPreview] = useState<RenderForm | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [msg, setMsg] = useState("");
  const loadData = useCallback(async () => { const r = await A.formDesignerDataAction(viewId); if (r.ok) setData(r.data as DData); else setMsg(r.error); }, [viewId]);
  const loadPreview = useCallback(async () => { const r = await A.formPreviewAction(viewId); if (r.ok) setPreview(r.data as unknown as RenderForm); }, [viewId]);
  useEffect(() => { if (canEdit) loadData(); loadPreview(); }, [canEdit, loadData, loadPreview]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const table = data?.tables.find((t) => t.id === data.tableId);
  const fieldsById = useMemo(() => new Map((table?.fields ?? []).map((f) => [f.id, f])), [table]);
  const legacy = (cfg.fields ?? []) as FormItem[];
  const items: FormItem[] = cfg.items?.length ? cfg.items : legacy.length ? legacy : (table?.fields ?? []).filter((f) => f.writable && !["link", "user"].includes(f.type)).slice(0, 8).map((f) => ({ fieldId: f.id, required: f.id === table?.primaryFieldId }));
  const save = (patch: Partial<Cfg>) => {
    Promise.resolve(onConfig({ form: { ...cfg, items, fields: undefined, ...patch } as ViewConfig["form"] })).then(() => {
      clearTimeout(timer.current); timer.current = setTimeout(() => { loadPreview(); loadData(); }, 350);
    });
  };
  const setItems = (next: FormItem[]) => save({ items: next });
  const patchItem = (id: string, p: Partial<FormItem>) => setItems(items.map((x) => (x.fieldId === id ? { ...x, ...p } : x)));
  const used = new Set(items.map((x) => x.fieldId));
  const linkedTable = (f?: DField) => data?.tables.find((t) => t.id === f?.options.linkedTableId);
  const addField = (f: DField, at = items.length) => {
    const it: FormItem = { fieldId: f.id };
    if (f.type === "link") { const lt = linkedTable(f); it.link = { viewId: lt?.views[0]?.id, displayFieldIds: [] }; }
    if (f.type === "user") it.people = { userIds: [] };
    const next = [...items]; next.splice(at, 0, it); setItems(next); setSel(f.id);
  };
  const addBlock = (type: NonNullable<FormItem["block"]>["type"], at = items.length) => {
    const b = BLOCKS.find((x) => x.type === type)!;
    const id = `blk:${Math.random().toString(36).slice(2, 10)}`;
    const next = [...items]; next.splice(at, 0, { fieldId: id, block: { type, text: b.text } }); setItems(next); setSel(id);
  };
  const [drag, setDrag] = useState<string | null>(null);
  const onDrop = (at: number, e: React.DragEvent) => {
    e.preventDefault();
    const payload = e.dataTransfer.getData("text/plain");
    if (payload.startsWith("field:")) { const f = fieldsById.get(payload.slice(6)); if (f) addField(f, at); }
    else if (payload.startsWith("block:")) addBlock(payload.slice(6) as never, at);
    else if (payload.startsWith("move:")) {
      const from = items.findIndex((x) => x.fieldId === payload.slice(5)); if (from < 0) return;
      const next = [...items]; const [m] = next.splice(from, 1); next.splice(at > from ? at - 1 : at, 0, m); setItems(next);
    }
    setDrag(null);
  };
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= items.length) return; const n = [...items]; [n[i], n[j]] = [n[j], n[i]]; setItems(n); };
  const nameOf = (it: FormItem) => (isBlock(it) ? BLOCKS.find((b) => b.type === it.block?.type)?.label ?? "Block" : it.label || fieldsById.get(it.fieldId)?.name || allFields.find((f) => f.id === it.fieldId)?.name || "Question");

  const previewApi: FormApi = {
    choices: async (q, lf, s, answers) => { const r = await A.formPreviewChoicesAction(viewId, q, lf, s, answers); return r.ok ? r.data : { error: r.error }; },
    submit: async ({ answers, submissionKey }) => { const r = await A.submitInAppFormAction(viewId, { answers, submissionKey, preview: true }); return r.ok ? null : r.error; },
  };

  if (!canEdit) return <div className="form-page"><div className="form-card">{preview ? <FormRenderer form={preview} api={{ ...previewApi, choices: async (q, lf, s, a) => { const r = await A.inAppChoicesAction(viewId, q, lf, s, a); return r.ok ? r.data : { error: r.error }; }, submit: async ({ answers, submissionKey }) => { const r = await A.submitInAppFormAction(viewId, { answers, submissionKey }); return r.ok ? null : r.error; } }} /> : <p style={{ padding: 28 }}>Loading…</p>}</div></div>;

  const selected = items.find((x) => x.fieldId === sel) ?? null;
  return (
    <div className="fd-wrap">
      <div className="fd-top">
        <div role="tablist" aria-label="Form designer" className="fd-tabs">
          {(["build", "settings", "share", "responses"] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{{ build: "Build", settings: "Settings", share: "Share", responses: "Responses" }[t]}</button>)}
        </div>
        <span className="fd-status" role="status">{data ? (data.liveVersion ? (data.draftDiffers ? `Live: v${data.liveVersion} · unpublished changes` : `Live: v${data.liveVersion}`) : "Not published yet: respondents see the current draft") : ""}</span>
        <button type="button" className="p-tbtn" disabled={!data || !baseId} onClick={() => setShowTemplates(true)}><LayoutTemplate size={14} />Templates</button>
        <button type="button" className={`p-tbtn ${showPreview ? "on-blue" : ""}`} onClick={() => setShowPreview((x) => !x)}><Eye size={14} />Preview</button>
        <button type="button" className="p-tbtn on-blue" disabled={!data?.draftDiffers} onClick={async () => { const r = await A.publishFormAction(viewId); setMsg(r.ok ? `Published v${r.data.version}.` : r.error); loadData(); }}><Send size={14} />Publish</button>
      </div>
      {showTemplates && data && baseId && <FormTemplatesDialog viewId={viewId} viewName={viewName} tableId={data.tableId} baseId={baseId} onClose={() => setShowTemplates(false)} />}
      {formClosed(cfg as never) && <p className="fb-closed" role="status" style={{ margin: 0 }}>This form is closed. People with the link see a closed message.</p>}
      {msg && <p role="status" className="fd-msg">{msg}<button type="button" aria-label="Dismiss" onClick={() => setMsg("")}>×</button></p>}
      {tab === "build" && (
        <div className={`fd-grid ${showPreview ? "with-preview" : ""}`}>
          <aside className="fd-lib" aria-label="Add to form">
            <div className="fd-h">Questions</div>
            {(table?.fields ?? []).filter((f) => f.writable && !used.has(f.id)).map((f) => (
              <button key={f.id} type="button" className="fd-libitem" draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", `field:${f.id}`)} onClick={() => addField(f)}>
                {f.type === "link" ? <Link2 size={13} /> : f.type === "user" ? <Users size={13} /> : <Plus size={13} />}{f.name}{f.type === "link" && <small>related</small>}
              </button>))}
            {table && !(table.fields.some((f) => f.writable && !used.has(f.id))) && <p className="fd-note">Every field is on the form.</p>}
            <div className="fd-h">Layout</div>
            {BLOCKS.map((b) => <button key={b.type} type="button" className="fd-libitem" draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", `block:${b.type}`)} onClick={() => addBlock(b.type)}><b.icon size={13} />{b.label}</button>)}
            <p className="fd-note">Drag onto the form, or click to add at the end. Calculated and restricted fields can&apos;t be collected.</p>
          </aside>
          <main className="fd-canvas" aria-label="Form outline">
            <input aria-label="Form title" className="fd-title" defaultValue={cfg.title ?? viewName} onBlur={(e) => e.target.value !== (cfg.title ?? viewName) && save({ title: e.target.value })} />
            <textarea aria-label="Form description" className="p-textarea" rows={2} defaultValue={cfg.description ?? ""} placeholder="Add a description" onBlur={(e) => e.target.value !== (cfg.description ?? "") && save({ description: e.target.value })} />
            <ol className="fd-items">
              {items.map((it, i) => (
                <li key={it.fieldId} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(i, e)} className={`${sel === it.fieldId ? "sel" : ""} ${drag === it.fieldId ? "dragging" : ""}`}>
                  {it.pageBreak && i > 0 && <div className="fb-break">Page break</div>}
                  <div className="fd-item" role="button" tabIndex={0} aria-pressed={sel === it.fieldId} onClick={() => setSel(it.fieldId)} onKeyDown={(e) => { if (e.key === "Enter") setSel(it.fieldId); if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); move(i, -1); } if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); move(i, 1); } }}>
                    <span className="fd-grip" draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", `move:${it.fieldId}`); setDrag(it.fieldId); }} onDragEnd={() => setDrag(null)} aria-label="Drag to reorder (or Alt+↑/↓)"><GripVertical size={14} /></span>
                    <span className="fd-name">{isBlock(it) ? <em>{nameOf(it)}{it.block?.text ? `: ${it.block.text.slice(0, 40)}` : ""}</em> : nameOf(it)}{it.required && <span className="fb-req">*</span>}</span>
                    <span className="fd-badges">
                      {(it.when || it.showIf) && <span className="fb-tag">logic</span>}
                      {it.hidden && <span className="fb-tag">hidden</span>}
                      {it.lineItems && <span className="fb-tag">line items</span>}
                      {it.link && <span className="fb-tag">choose</span>}
                      {!isBlock(it) && fieldsById.get(it.fieldId)?.type === "link" && !it.link?.viewId && !it.lineItems?.fields?.length && <span className="fb-tag" style={{ background: "var(--color-background-orange, #fff3e0)" }} title="Respondents won't see this question until you choose what they can pick from">needs setup</span>}
                      {!isBlock(it) && fieldsById.get(it.fieldId)?.type === "user" && !it.people?.userIds.length && (cfg.access?.mode ?? "public") !== "organisation" && <span className="fb-tag" title="Choose which people can be picked">needs setup</span>}
                      {it.width === "half" && <span className="fb-tag">½</span>}
                    </span>
                    <button type="button" className="fb-ic" aria-label={`Move ${nameOf(it)} up`} disabled={i === 0} onClick={(e) => { e.stopPropagation(); move(i, -1); }}>↑</button>
                    <button type="button" className="fb-ic" aria-label={`Move ${nameOf(it)} down`} disabled={i === items.length - 1} onClick={(e) => { e.stopPropagation(); move(i, 1); }}>↓</button>
                    <button type="button" className="fb-ic" aria-label={`Remove ${nameOf(it)}`} onClick={(e) => { e.stopPropagation(); setItems(items.filter((x) => x.fieldId !== it.fieldId)); if (sel === it.fieldId) setSel(null); }}><Trash2 size={13} /></button>
                  </div>
                </li>
              ))}
              <li className="fd-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(items.length, e)}>Drop here to add at the end</li>
            </ol>
          </main>
          <aside className="fd-insp" aria-label="Inspector">
            {selected ? <Inspector key={selected.fieldId} it={selected} items={items} data={data} field={fieldsById.get(selected.fieldId)} patch={(p) => patchItem(selected.fieldId, p)} nameOf={nameOf} />
              : <p className="fd-note">Select a question or block to edit it. Questions can be pre-filled with <code>?prefill_Field+name=value</code>; relational, hidden and locked values need a signed link (Share tab).</p>}
          </aside>
          {showPreview && (
            <section className="fd-preview" aria-label="Live preview">
              <div className="fd-h">Live preview (draft) · test submissions create real records</div>
              <div className="form-card" style={{ borderTop: `4px solid var(--color-text-${color})` }}>{preview ? <FormRenderer form={preview} api={previewApi} /> : <p style={{ padding: 20 }}>Loading…</p>}</div>
            </section>
          )}
        </div>
      )}
      {tab === "settings" && <Settings cfg={cfg} save={save} data={data} />}
      {tab === "share" && <Share viewId={viewId} cfg={cfg} data={data} reload={loadData} setMsg={setMsg} />}
      {tab === "responses" && <Responses viewId={viewId} tableId={data?.tableId} onRestored={() => { loadData(); loadPreview(); }} />}
    </div>
  );
}

function Inspector({ it, items, data, field, patch, nameOf }: { it: FormItem; items: FormItem[]; data: DData | null; field?: DField; patch: (p: Partial<FormItem>) => void; nameOf: (it: FormItem) => string }) {
  const earlier = items.slice(0, items.findIndex((x) => x.fieldId === it.fieldId)).filter((x) => !isBlock(x));
  const lt = data?.tables.find((t) => t.id === field?.options.linkedTableId);
  if (isBlock(it)) {
    const b = it.block!;
    return (
      <div>
        <div className="fd-h">{nameOf(it)}</div>
        {b.type !== "divider" && b.type !== "image" && <label style={lbl}>{b.type === "calc" ? "Expression (use {Question name})" : "Text"}<textarea className="ui-input" rows={b.type === "text" ? 4 : 2} defaultValue={b.text ?? ""} onBlur={(e) => patch({ block: { ...b, text: e.target.value } })} /></label>}
        {b.type === "image" && <><label style={lbl}>Image URL (https)<input className="ui-input" defaultValue={b.url ?? ""} onBlur={(e) => patch({ block: { ...b, url: e.target.value } })} /></label><label style={lbl}>Alt text<input className="ui-input" defaultValue={b.alt ?? ""} onBlur={(e) => patch({ block: { ...b, alt: e.target.value } })} /></label></>}
        <PageBreak it={it} patch={patch} />
        <Logic it={it} earlier={earlier} data={data} nameOf={nameOf} patch={patch} title={b.type === "section" ? "Show this section only when…" : "Show only when…"} />
      </div>
    );
  }
  const t = field?.type;
  return (
    <div>
      <div className="fd-h">{field?.name ?? "Question"} <small style={{ fontWeight: 400 }}>{t}</small></div>
      <label style={lbl}>Question<input className="ui-input" defaultValue={it.label ?? ""} placeholder={field?.name} onBlur={(e) => patch({ label: e.target.value || undefined })} /></label>
      <label style={lbl}>Help text<input className="ui-input" defaultValue={it.help ?? ""} onBlur={(e) => patch({ help: e.target.value || undefined })} /></label>
      {t && !["checkbox", "singleSelect", "multipleSelects", "rating", "link", "user", "attachment"].includes(t) && <label style={lbl}>Placeholder<input className="ui-input" defaultValue={it.placeholder ?? ""} onBlur={(e) => patch({ placeholder: e.target.value || undefined })} /></label>}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 10 }}>
        <label className="fb-check"><input type="checkbox" checked={!!it.required} onChange={(e) => patch({ required: e.target.checked })} /> Required</label>
        <label className="fb-check"><input type="checkbox" checked={it.width === "half"} onChange={(e) => patch({ width: e.target.checked ? "half" : undefined })} /> Half width</label>
        {t && !["link", "user", "attachment"].includes(t) && <label className="fb-check"><input type="checkbox" checked={!!it.hidden} onChange={(e) => patch({ hidden: e.target.checked || undefined })} /> Hidden (value from default)</label>}
        {t === "attachment" && <label className="fb-check"><input type="checkbox" checked={!!it.signature} onChange={(e) => patch({ signature: e.target.checked || undefined })} /> Collect as a signature</label>}
      </div>
      {t && !["link", "user", "attachment"].includes(t) && <label style={lbl}>Default value — text, or {"{today}"}, {"{now}"}, {"{user.email}"}, {"{user.name}"}<input className="ui-input" defaultValue={it.default ?? ""} onBlur={(e) => patch({ default: e.target.value || undefined })} /></label>}
      {t && ["singleLineText", "longText", "email", "url", "phone", "number", "currency", "percent"].includes(t) && (
        <fieldset className="fb-logic"><legend>Validation</legend>
          {["number", "currency", "percent"].includes(t) ? <div style={{ display: "flex", gap: 6 }}>
            <input className="ui-input" aria-label="Minimum" type="number" placeholder="Min" defaultValue={it.validate?.min ?? ""} onBlur={(e) => patch({ validate: { ...it.validate, min: e.target.value === "" ? undefined : Number(e.target.value) } })} />
            <input className="ui-input" aria-label="Maximum" type="number" placeholder="Max" defaultValue={it.validate?.max ?? ""} onBlur={(e) => patch({ validate: { ...it.validate, max: e.target.value === "" ? undefined : Number(e.target.value) } })} />
          </div> : <>
            <div style={{ display: "flex", gap: 6 }}>
              <input className="ui-input" aria-label="Minimum length" type="number" placeholder="Min length" defaultValue={it.validate?.minLength ?? ""} onBlur={(e) => patch({ validate: { ...it.validate, minLength: e.target.value === "" ? undefined : Number(e.target.value) } })} />
              <input className="ui-input" aria-label="Maximum length" type="number" placeholder="Max length" defaultValue={it.validate?.maxLength ?? ""} onBlur={(e) => patch({ validate: { ...it.validate, maxLength: e.target.value === "" ? undefined : Number(e.target.value) } })} />
            </div>
            <input className="ui-input" aria-label="Pattern" placeholder="Pattern (regular expression), e.g. [A-Z]{2}[0-9]{4}" defaultValue={it.validate?.pattern ?? ""} onBlur={(e) => patch({ validate: { ...it.validate, pattern: e.target.value || undefined } })} style={{ marginTop: 6 }} />
          </>}
          <input className="ui-input" aria-label="Error message" placeholder="Message when invalid (optional)" defaultValue={it.validate?.message ?? ""} onBlur={(e) => patch({ validate: { ...it.validate, message: e.target.value || undefined } })} style={{ marginTop: 6 }} />
        </fieldset>
      )}
      {t === "link" && lt && <LinkSettings it={it} lt={lt} items={items} data={data!} patch={patch} nameOf={nameOf} />}
      {t === "user" && data && (
        <fieldset className="fb-logic"><legend>People respondents can choose (only names are shown)</legend>
          <div style={{ maxHeight: 160, overflow: "auto", display: "grid", gap: 2 }}>{data.people.map((p) => { const on = it.people?.userIds.includes(p.id); return <label key={p.id} className="fb-check"><input type="checkbox" checked={!!on} onChange={() => patch({ people: { userIds: on ? (it.people?.userIds ?? []).filter((x) => x !== p.id) : [...(it.people?.userIds ?? []), p.id] } })} /> {p.name}</label>; })}</div>
        </fieldset>
      )}
      <PageBreak it={it} patch={patch} />
      <Logic it={it} earlier={earlier} data={data} nameOf={nameOf} patch={patch} title="Show only when…" />
    </div>
  );
}

function PageBreak({ it, patch }: { it: FormItem; patch: (p: Partial<FormItem>) => void }) {
  return <label className="fb-check" style={{ marginBottom: 10 }}><input type="checkbox" checked={!!it.pageBreak} onChange={(e) => patch({ pageBreak: e.target.checked || undefined })} /> Start a new page here</label>;
}

function LinkSettings({ it, lt, items, data, patch, nameOf }: { it: FormItem; lt: DTable; items: FormItem[]; data: DData; patch: (p: Partial<FormItem>) => void; nameOf: (it: FormItem) => string }) {
  const mode = it.lineItems ? "lines" : "choose";
  const writable = lt.fields.filter((f) => f.writable && !["user", "attachment"].includes(f.type) && f.options.linkedTableId !== data.tableId);
  const earlier = items.slice(0, items.findIndex((x) => x.fieldId === it.fieldId)).filter((x) => !isBlock(x));
  return (
    <fieldset className="fb-logic"><legend>Related records: {lt.name}</legend>
      <div role="radiogroup" style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <button type="button" role="radio" aria-checked={mode === "choose"} className={`p-tbtn ${mode === "choose" ? "on-blue" : ""}`} onClick={() => patch({ lineItems: undefined, link: it.link ?? { viewId: lt.views[0]?.id } })}><Link2 size={13} />Choose existing</button>
        <button type="button" role="radio" aria-checked={mode === "lines"} className={`p-tbtn ${mode === "lines" ? "on-blue" : ""}`} onClick={() => patch({ link: undefined, lineItems: { fields: writable.slice(0, 3).map((f) => ({ fieldId: f.id, required: f.id === lt.primaryFieldId })), min: 1, max: 20 } })}><Rows3 size={13} />Add line items</button>
      </div>
      {mode === "choose" ? <>
        <label style={lbl}>Respondents choose from (published view)
          <select className="ui-input" value={it.link?.viewId ?? ""} onChange={(e) => patch({ link: { ...it.link, viewId: e.target.value || undefined } })}><option value="">Choose a view…</option>{lt.views.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
          <small style={{ fontWeight: 400 }}>Only records in this view can be chosen. Without a view the question isn&apos;t shown.</small>
        </label>
        <label style={lbl}>Also show
          <select className="ui-input" multiple size={Math.min(4, lt.fields.length)} value={it.link?.displayFieldIds ?? []} onChange={(e) => patch({ link: { ...it.link, displayFieldIds: [...e.target.selectedOptions].map((o) => o.value).slice(0, 3) } })}>{lt.fields.filter((f) => f.id !== lt.primaryFieldId).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        </label>
        <label className="fb-check"><input type="checkbox" checked={!!it.link?.multiple} onChange={(e) => patch({ link: { ...it.link, multiple: e.target.checked } })} /> Allow more than one</label>
        <label className="fb-check"><input type="checkbox" checked={!!it.link?.allowCreate} onChange={(e) => patch({ link: { ...it.link, allowCreate: e.target.checked, createFields: e.target.checked ? (it.link?.createFields?.length ? it.link.createFields : lt.primaryFieldId ? [lt.primaryFieldId] : []) : undefined } })} /> Let respondents create a new {lt.name.replace(/s$/, "").toLowerCase()}</label>
        {it.link?.allowCreate && <label style={lbl}>Fields to ask for a new one<select className="ui-input" multiple size={Math.min(5, writable.length)} value={it.link.createFields ?? []} onChange={(e) => patch({ link: { ...it.link, createFields: [...e.target.selectedOptions].map((o) => o.value) } })}>{writable.filter((f) => f.type !== "link").map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>}
        <label style={lbl}>Only show records whose…
          <div style={{ display: "flex", gap: 6 }}>
            <select className="ui-input" aria-label="Field in the related table" value={it.link?.filter?.fieldId ?? ""} onChange={(e) => patch({ link: { ...it.link, filter: e.target.value ? { fieldId: e.target.value, answerOf: it.link?.filter?.answerOf ?? earlier[0]?.fieldId ?? "" } : undefined } })}><option value="">(no filter)</option>{lt.fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
            {it.link?.filter && <select className="ui-input" aria-label="matches the answer to" value={it.link.filter.answerOf} onChange={(e) => patch({ link: { ...it.link, filter: { ...it.link!.filter!, answerOf: e.target.value } } })}>{earlier.map((x) => <option key={x.fieldId} value={x.fieldId}>matches “{nameOf(x)}”</option>)}</select>}
          </div>
        </label>
      </> : <>
        <p className="fd-note">Each row becomes a new {lt.name} record linked to this response, all saved together.</p>
        {(it.lineItems?.fields ?? []).map((c, i) => { const f = lt.fields.find((x) => x.id === c.fieldId); const lv = lt.views; const ltt = data.tables.find((x) => x.id === f?.options.linkedTableId); return (
          <div key={c.fieldId} style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4, flexWrap: "wrap" }}>
            <span style={{ flex: 1 }}>{f?.name}</span>
            <label className="fb-check"><input type="checkbox" checked={!!c.required} onChange={(e) => patch({ lineItems: { ...it.lineItems!, fields: it.lineItems!.fields.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)) } })} /> Required</label>
            {f?.type === "link" && ltt && <select className="ui-input" aria-label={`Choices for ${f.name}`} style={{ width: 150 }} value={(c as { viewId?: string }).viewId ?? ""} onChange={(e) => patch({ lineItems: { ...it.lineItems!, fields: it.lineItems!.fields.map((x, j) => (j === i ? { ...x, viewId: e.target.value || undefined } as typeof x : x)) } })}><option value="">Choose from view…</option>{ltt.views.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>}
            <button type="button" className="fb-ic" aria-label={`Remove ${f?.name}`} onClick={() => patch({ lineItems: { ...it.lineItems!, fields: it.lineItems!.fields.filter((_, j) => j !== i) } })}>×</button>
            {void lv}
          </div>); })}
        <select className="ui-input" aria-label="Add a column" value="" onChange={(e) => e.target.value && patch({ lineItems: { ...it.lineItems!, fields: [...it.lineItems!.fields, { fieldId: e.target.value }] } })}><option value="">+ Add a column…</option>{writable.filter((f) => !it.lineItems!.fields.some((x) => x.fieldId === f.id)).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
          <label style={{ ...lbl, flex: 1 }}>Min rows<input className="ui-input" type="number" min={0} defaultValue={it.lineItems?.min ?? 0} onBlur={(e) => patch({ lineItems: { ...it.lineItems!, min: Number(e.target.value) || undefined } })} /></label>
          <label style={{ ...lbl, flex: 1 }}>Max rows<input className="ui-input" type="number" min={1} max={100} defaultValue={it.lineItems?.max ?? 20} onBlur={(e) => patch({ lineItems: { ...it.lineItems!, max: Math.min(100, Number(e.target.value) || 20) } })} /></label>
        </div>
      </>}
    </fieldset>
  );
}

function Logic({ it, earlier, data, nameOf, patch, title }: { it: FormItem; earlier: FormItem[]; data: DData | null; nameOf: (it: FormItem) => string; patch: (p: Partial<FormItem>) => void; title: string }) {
  const when: FormCondGroup | undefined = it.when ? (isCondGroup(it.when) ? it.when : { conjunction: "and", conditions: [it.when] }) : it.showIf ? { conjunction: "and", conditions: [it.showIf] } : undefined;
  const set = (g: FormCondGroup | undefined) => patch({ when: g && g.conditions.length ? g : undefined, showIf: undefined });
  const fieldOf = (id: string) => data?.tables.find((t) => t.id === data.tableId)?.fields.find((f) => f.id === id);
  const leaf = (c: FormCondLeaf, onC: (c: FormCondLeaf | null) => void) => {
    const f = fieldOf(c.fieldId); const op = OPS.find((o) => o.op === c.op);
    const choices = (f?.options.choices as { id: string; name: string }[] | undefined) ?? [];
    return (
      <div className="fd-cond">
        <select className="ui-input" aria-label="Question" value={c.fieldId} onChange={(e) => onC({ ...c, fieldId: e.target.value })}>{earlier.map((x) => <option key={x.fieldId} value={x.fieldId}>{nameOf(x)}</option>)}</select>
        <select className="ui-input" aria-label="Condition" value={c.op} onChange={(e) => onC({ ...c, op: e.target.value as CondOp })}>{OPS.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}</select>
        {op?.needs && (choices.length ? <select className="ui-input" aria-label="Value" value={c.value ?? ""} onChange={(e) => onC({ ...c, value: e.target.value })}><option value="">Choose…</option>{choices.map((ch) => <option key={ch.id} value={ch.id}>{ch.name}</option>)}</select>
          : <input className="ui-input" aria-label="Value" defaultValue={c.value ?? ""} onBlur={(e) => onC({ ...c, value: e.target.value })} />)}
        <button type="button" className="fb-ic" aria-label="Remove condition" onClick={() => onC(null)}>×</button>
      </div>
    );
  };
  const group = (g: FormCondGroup, onG: (g: FormCondGroup | null) => void, depth: number): React.ReactNode => (
    <div className={`fd-group d${depth}`}>
      {g.conditions.length > 1 && <div role="radiogroup" aria-label="Match" style={{ display: "flex", gap: 4, marginBottom: 6 }}>{(["and", "or"] as const).map((cj) => <button key={cj} type="button" role="radio" aria-checked={g.conjunction === cj} className={`p-tbtn ${g.conjunction === cj ? "on-blue" : ""}`} onClick={() => onG({ ...g, conjunction: cj })}>{cj === "and" ? "All of" : "Any of"}</button>)}</div>}
      {g.conditions.map((c, i) => <div key={i}>{isCondGroup(c) ? group(c, (n) => onG({ ...g, conditions: n ? g.conditions.map((x, j) => (j === i ? n : x)) : g.conditions.filter((_, j) => j !== i) }), depth + 1) : leaf(c, (n) => onG({ ...g, conditions: n ? g.conditions.map((x, j) => (j === i ? n : x)) : g.conditions.filter((_, j) => j !== i) }))}</div>)}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="p-tbtn" disabled={!earlier.length} onClick={() => onG({ ...g, conditions: [...g.conditions, { fieldId: earlier[earlier.length - 1].fieldId, op: "isNotEmpty" }] })}><Plus size={12} />Condition</button>
        {depth === 0 && <button type="button" className="p-tbtn" disabled={!earlier.length} onClick={() => onG({ ...g, conditions: [...g.conditions, { conjunction: g.conjunction === "and" ? "or" : "and", conditions: [{ fieldId: earlier[0].fieldId, op: "isNotEmpty" }] }] })}><Plus size={12} />Group</button>}
      </div>
    </div>
  );
  if (!earlier.length) return <p className="fd-note">Logic can use questions above this one.</p>;
  return (
    <fieldset className="fb-logic"><legend>{title}</legend>
      {when ? group(when, (g) => set(g ?? undefined), 0) : <button type="button" className="p-tbtn" onClick={() => set({ conjunction: "and", conditions: [{ fieldId: earlier[earlier.length - 1].fieldId, op: "isNotEmpty" }] })}><Plus size={12} />Add a condition</button>}
    </fieldset>
  );
}
export const condCount = (c?: FormCond): number => (!c ? 0 : isCondGroup(c) ? c.conditions.reduce((a, x) => a + condCount(x), 0) : 1);

function Settings({ cfg, save, data }: { cfg: Cfg; save: (p: Partial<Cfg>) => void; data: DData | null }) {
  const table = data?.tables.find((t) => t.id === data.tableId);
  return (
    <div className="fd-settings">
      <section><h3>After submitting</h3>
        <label style={lbl}>Submit button<input className="ui-input" defaultValue={cfg.submitLabel ?? ""} placeholder="Submit" onBlur={(e) => save({ submitLabel: e.target.value || undefined })} /></label>
        <label style={lbl}>Thank-you message<textarea className="ui-input" rows={3} defaultValue={cfg.successMessage ?? ""} placeholder="Your response has been recorded." onBlur={(e) => save({ successMessage: e.target.value || undefined })} /></label>
        <label style={lbl}>Or go to this page<input className="ui-input" type="url" defaultValue={cfg.redirectUrl ?? ""} placeholder="https://…" onBlur={(e) => save({ redirectUrl: e.target.value || undefined })} /></label>
        <label className="fb-check"><input type="checkbox" checked={cfg.allowAnother !== false} onChange={(e) => save({ allowAnother: e.target.checked })} /> Offer “Submit another response”</label>
        <label style={lbl}>Email and notify these members about new responses
          <select className="ui-input" multiple size={4} value={cfg.notify ?? []} onChange={(e) => save({ notify: [...e.target.selectedOptions].map((o) => o.value) })}>{data?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </section>
      <section><h3>Limits</h3>
        <label className="fb-check"><input type="checkbox" checked={!!cfg.closed} onChange={(e) => save({ closed: e.target.checked })} /> Close the form now</label>
        <label style={lbl}>Close automatically on<input className="ui-input" type="datetime-local" defaultValue={cfg.closesAt?.slice(0, 16) ?? ""} onBlur={(e) => save({ closesAt: e.target.value ? new Date(e.target.value).toISOString() : undefined })} /></label>
        <label style={lbl}>Maximum number of responses<input className="ui-input" type="number" min={1} defaultValue={cfg.maxResponses ?? ""} onBlur={(e) => save({ maxResponses: e.target.value ? Number(e.target.value) : undefined })} /></label>
        <label className="fb-check"><input type="checkbox" checked={!!cfg.onePerRespondent} onChange={(e) => save({ onePerRespondent: e.target.checked })} /> One response per signed-in person</label>
        <label style={lbl}>Reject duplicates with the same
          <select className="ui-input" multiple size={4} value={cfg.dedupe?.fieldIds ?? []} onChange={(e) => { const ids = [...e.target.selectedOptions].map((o) => o.value); save({ dedupe: ids.length ? { ...cfg.dedupe, fieldIds: ids } : undefined }); }}>{table?.fields.filter((f) => ["singleLineText", "email", "phone", "url", "number"].includes(f.type)).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        {cfg.dedupe && <label style={lbl}>Duplicate message<input className="ui-input" defaultValue={cfg.dedupe.message ?? ""} placeholder="A response with these details already exists." onBlur={(e) => save({ dedupe: { ...cfg.dedupe!, message: e.target.value || undefined } })} /></label>}
      </section>
      <section><h3>Branding</h3>
        <label style={lbl}>Accent colour<input type="color" value={cfg.branding?.accent ?? "#e5484d"} onChange={(e) => save({ branding: { ...cfg.branding, accent: e.target.value } })} /></label>
        <label style={lbl}>Logo URL (https)<input className="ui-input" defaultValue={cfg.branding?.logoUrl ?? ""} onBlur={(e) => save({ branding: { ...cfg.branding, logoUrl: e.target.value || undefined } })} /></label>
        <label style={lbl}>Cover image URL (https)<input className="ui-input" defaultValue={cfg.branding?.coverUrl ?? ""} onBlur={(e) => save({ branding: { ...cfg.branding, coverUrl: e.target.value || undefined } })} /></label>
      </section>
    </div>
  );
}

function Share({ viewId, cfg, data, reload, setMsg }: { viewId: string; cfg: Cfg; data: DData | null; reload: () => void; setMsg: (m: string) => void }) {
  const [qr, setQr] = useState(""); const [pw, setPw] = useState(""); const [linkOut, setLinkOut] = useState(""); const [rec, setRec] = useState(""); const [email, setEmail] = useState("");
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const url = data?.shareToken ? `${origin}/form/${data.shareToken}` : "";
  useEffect(() => { if (url) QRCode.toDataURL(url, { margin: 1, width: 180 }).then(setQr).catch(() => setQr("")); }, [url]);
  const mode = cfg.access?.mode ?? "public";
  const copy = (t: string) => { navigator.clipboard?.writeText(t); setMsg("Copied."); };
  const setMode = async (m: string) => {
    if (m === "password") { setMsg("Set a password below, then publish."); return; }
    const { setFormPasswordAction } = A; void setFormPasswordAction;
    const { updateViewConfigAction } = await import("@/app/platform-actions");
    const r = await updateViewConfigAction(viewId, { form: { ...cfg, access: { mode: m } } } as never);
    if (!r.ok) setMsg(r.error); else { setMsg("Saved. Publish to apply it to the live form."); reload(); }
  };
  return (
    <div className="fd-settings">
      <section><h3>Who can answer</h3>
        {([["public", "Anyone with the link"], ["authenticated", "Anyone signed in to Bang On OS"], ["organisation", "Members of this organisation"], ["invite", "Only people with a personal invitation link"], ["password", "Anyone with the link and the password"]] as const).map(([m, l]) => (
          <label key={m} className="fb-check"><input type="radio" name="fd-access" checked={mode === m} onChange={() => setMode(m)} /> {l}</label>))}
        {(mode === "password" || pw) && <div style={{ display: "flex", gap: 6, marginTop: 6 }}><input className="ui-input" type="password" aria-label="Form password" placeholder="New password (8+ characters)" value={pw} onChange={(e) => setPw(e.target.value)} /><button type="button" className="p-tbtn on-blue" disabled={pw.length < 8} onClick={async () => { const r = await A.setFormPasswordAction(viewId, pw); setMsg(r.ok ? "Password set. Publish to apply it." : r.error); setPw(""); reload(); }}>Set password</button></div>}
        <p className="fd-note">Respondents never get access to the base: they can only submit this form and choose from the records you publish on its questions.</p>
      </section>
      <section><h3>Link, embed and QR code</h3>
        {url ? <>
          <div style={{ display: "flex", gap: 6 }}><input className="ui-input" readOnly value={url} aria-label="Form link" /><button type="button" className="p-tbtn" onClick={() => copy(url)}><Copy size={13} />Copy</button></div>
          <label style={{ ...lbl, marginTop: 10 }}>Embed on a website<textarea className="ui-input" readOnly rows={3} value={`<iframe src="${url}?embed=1" width="100%" height="800" style="border:0" title="${cfg.title ?? "Form"}"></iframe>`} /></label>
          <button type="button" className="p-tbtn" onClick={() => copy(`<iframe src="${url}?embed=1" width="100%" height="800" style="border:0" title="${cfg.title ?? "Form"}"></iframe>`)}><Copy size={13} />Copy embed code</button>
          {qr && <div style={{ marginTop: 10 }}><img src={qr} alt={`QR code for ${url}`} width={180} height={180} /><div><a className="p-tbtn" href={qr} download="form-qr.png">Download QR code</a></div></div>}
          <div><button type="button" className="p-tbtn" style={{ marginTop: 10 }} onClick={async () => { const r = await A.shareFormAction(viewId, false); setMsg(r.ok ? "The link no longer works." : r.error); reload(); }}>Turn off the link</button></div>
        </> : <button type="button" className="p-tbtn on-blue" onClick={async () => { const r = await A.shareFormAction(viewId, true); setMsg(r.ok ? "Link created." : r.error); reload(); }}>Create a link</button>}
      </section>
      {url && <section><h3>Signed links</h3>
        <p className="fd-note">Signed links can pre-fill hidden, related or locked answers, invite one person, or let someone update one record. They expire, can be single-use, and act only within your own access.</p>
        <label style={lbl}>Invite (email shown on the response, optional)<input className="ui-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></label>
        <button type="button" className="p-tbtn" onClick={async () => { const r = await A.createFormLinkAction(viewId, { invite: { email: email || undefined }, once: true }); if (r.ok) setLinkOut(origin + r.data.url); else setMsg(r.error); }}>Create invitation link</button>
        <label style={{ ...lbl, marginTop: 10 }}>Update an existing record (record id)<input className="ui-input" value={rec} onChange={(e) => setRec(e.target.value.trim())} placeholder="Open a record → copy its id" /></label>
        <button type="button" className="p-tbtn" disabled={!/^[0-9a-f-]{36}$/i.test(rec)} onClick={async () => { const r = await A.createFormLinkAction(viewId, { recordId: rec }); if (r.ok) setLinkOut(origin + r.data.url); else setMsg(r.error); }}>Create update link</button>
        {linkOut && <div style={{ display: "flex", gap: 6, marginTop: 10 }}><input className="ui-input" readOnly value={linkOut} aria-label="Signed link" /><button type="button" className="p-tbtn" onClick={() => copy(linkOut)}><Copy size={13} />Copy</button></div>}
      </section>}
    </div>
  );
}

function Responses({ viewId, tableId, onRestored }: { viewId: string; tableId?: string; onRestored: () => void }) {
  const [subs, setSubs] = useState<{ accepted: number; items: { id: string; at: string; status: string; mode: string; error: string | null; recordId: string | null; version: number | null; respondent: string; related: number }[] } | null>(null);
  const [vers, setVers] = useState<{ version: number; at: string }[]>([]); const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const [s, v] = await Promise.all([A.formSubmissionsAction(viewId), A.formVersionsAction(viewId)]);
    if (s.ok) setSubs(s.data); else setErr(s.error);
    if (v.ok) setVers(v.data);
  }, [viewId]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="fd-settings">
      <section style={{ gridColumn: "span 2" }}><h3>Responses {subs && <small>({subs.accepted} accepted)</small>}</h3>
        {err && <p role="alert">{err}</p>}
        {subs && !subs.items.length && <p className="fd-note">No responses yet.</p>}
        {subs && subs.items.length > 0 && <table className="fd-table"><thead><tr><th>When</th><th>From</th><th>Result</th><th>Version</th><th></th></tr></thead><tbody>
          {subs.items.map((s) => <tr key={s.id}><td>{new Date(s.at).toLocaleString("en-GB")}</td><td>{s.respondent}</td><td>{s.status === "accepted" ? <span className="chip green">{s.mode === "update" ? "Updated" : "Created"}{s.related ? ` +${s.related} related` : ""}</span> : <span className="chip red" title={s.error ?? ""}>Rejected: {s.error}</span>}</td><td>{s.version ? `v${s.version}` : "draft"}</td><td>{s.recordId && tableId && <a href={`?record=${s.recordId}`}>Open</a>}</td></tr>)}
        </tbody></table>}
      </section>
      <section><h3>Published versions</h3>
        {!vers.length && <p className="fd-note">Nothing published yet.</p>}
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 6 }}>{vers.map((v) => <li key={v.version} style={{ display: "flex", gap: 8, alignItems: "center" }}>v{v.version} · {new Date(v.at).toLocaleString("en-GB")}<button type="button" className="p-tbtn" onClick={async () => { const r = await A.restoreFormVersionAction(viewId, v.version); setErr(r.ok ? "" : r.error); onRestored(); }}>Load into draft</button></li>)}</ul>
      </section>
    </div>
  );
}
