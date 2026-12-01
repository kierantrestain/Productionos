/**
 * Form logic shared by the form designer, every form renderer (database views, standalone links, apps and
 * portals) and the server: layout blocks, nested AND/OR conditions, conditional sections, pages, validation,
 * dynamic defaults, prefill and open/closed state. The server re-runs every check — the browser is never trusted.
 */
export type CondOp = "is" | "isNot" | "isNotEmpty" | "isEmpty" | "isChecked" | "contains" | "gt" | "lt";
export type FormCondLeaf = { fieldId: string; op: CondOp; value?: string };
export type FormCondGroup = { conjunction: "and" | "or"; conditions: FormCond[] };
export type FormCond = FormCondLeaf | FormCondGroup;
export const isCondGroup = (c: FormCond): c is FormCondGroup => Array.isArray((c as FormCondGroup).conditions);

export type FormBlock = { type: "heading" | "text" | "image" | "divider" | "section" | "calc"; text?: string; url?: string; alt?: string; expr?: string };
export type FormItem = {
  /** A field id for questions, or "blk:<id>" for layout blocks. */
  fieldId: string;
  block?: FormBlock;
  required?: boolean; help?: string; label?: string; placeholder?: string; pageBreak?: boolean;
  /** Legacy single condition (still honoured). */
  showIf?: FormCondLeaf;
  /** Nested AND/OR condition. On a section block it hides the whole section. */
  when?: FormCond;
  width?: "full" | "half";
  /** Hidden question: its value comes only from its default or a signed link, never from the respondent. */
  hidden?: boolean;
  /** Dynamic default: literal text or {today}, {now}, {user.email}, {user.name}. */
  default?: string;
  validate?: { min?: number; max?: number; minLength?: number; maxLength?: number; pattern?: string; message?: string };
  /** Linked-record question: what respondents may choose from (explicitly published) and how. */
  link?: { viewId?: string; displayFieldIds?: string[]; multiple?: boolean; filter?: { fieldId: string; answerOf: string }; allowCreate?: boolean; createFields?: string[] };
  /** Repeating line items: each row becomes a new record in the linked table, linked to this response. */
  lineItems?: { fields: { fieldId: string; required?: boolean; label?: string }[]; min?: number; max?: number; addLabel?: string };
  /** People question: only these members can be chosen (names only are shown). */
  people?: { userIds: string[] };
  /** Attachment question collected as a drawn signature (stored as a PNG file). */
  signature?: boolean;
};
export type FormAccess = { mode: "public" | "authenticated" | "organisation" | "invite" | "password"; passwordHash?: string };
export type FormSettings = {
  redirectUrl?: string; allowAnother?: boolean; closed?: boolean; closesAt?: string;
  maxResponses?: number; onePerRespondent?: boolean;
  dedupe?: { fieldIds: string[]; message?: string };
  access?: FormAccess; notify?: string[];
  branding?: { accent?: string; logoUrl?: string; coverUrl?: string };
};

export const isBlock = (it: FormItem) => it.fieldId.startsWith("blk:");
export const isBlank = (v: unknown) => v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length);

const str = (v: unknown) => (v && typeof v === "object" && "id" in (v as object) ? String((v as { id: unknown }).id) : String(v ?? ""));
function leafTrue(c: FormCondLeaf, values: Record<string, unknown>) {
  const v = values[c.fieldId]; const want = String(c.value ?? "");
  const list = Array.isArray(v) ? v.map(str) : null;
  switch (c.op) {
    case "isNotEmpty": return !isBlank(v);
    case "isEmpty": return isBlank(v);
    case "isChecked": return v === true;
    case "is": return list ? list.includes(want) : str(v) === want;
    case "isNot": return list ? !list.includes(want) : str(v) !== want;
    case "contains": return (list ? list.join(" ") : str(v)).toLowerCase().includes(want.toLowerCase());
    case "gt": return v !== "" && v !== null && v !== undefined && Number(v) > Number(want);
    case "lt": return v !== "" && v !== null && v !== undefined && Number(v) < Number(want);
  }
  return false;
}
/** Evaluate a (nested) condition. Conditions on questions that are themselves hidden count as false. */
export function evalCond(c: FormCond | undefined, values: Record<string, unknown>, shown?: Set<string>, depth = 0): boolean {
  if (!c || depth > 6) return true;
  if (isCondGroup(c)) {
    if (!c.conditions.length) return true;
    const rs = c.conditions.map((x) => evalCond(x, values, shown, depth + 1));
    return c.conjunction === "or" ? rs.some(Boolean) : rs.every(Boolean);
  }
  if (shown && !shown.has(c.fieldId)) return false;
  return leafTrue(c, values);
}

/** Visible items given current answers. Sections hide every item until the next section. */
export function visibleItems(items: FormItem[], values: Record<string, unknown>): Set<string> {
  const shown = new Set<string>();
  const known = new Set(items.map((x) => x.fieldId));
  let sectionOn = true;
  for (const it of items) {
    if (it.block?.type === "section") sectionOn = true;
    const legacy = it.showIf && known.has(it.showIf.fieldId) ? it.showIf : undefined;
    const ok: boolean = sectionOn && (!legacy || evalCond(legacy, values, shown)) && evalCond(it.when, values, shown);
    if (it.block?.type === "section") { sectionOn = ok; if (ok) shown.add(it.fieldId); continue; }
    if (ok && !it.hidden) shown.add(it.fieldId);
  }
  return shown;
}

/** Split into pages at each item marked pageBreak (the break starts a new page). */
export function pagesOf(items: FormItem[]): FormItem[][] {
  const pages: FormItem[][] = [[]];
  for (const it of items) { if (it.pageBreak && pages[pages.length - 1].length) pages.push([]); pages[pages.length - 1].push(it); }
  return pages.filter((p) => p.length);
}

export function missingRequired(items: FormItem[], values: Record<string, unknown>, shown = visibleItems(items, values)) {
  return items.filter((it) => !isBlock(it) && it.required && shown.has(it.fieldId) && isBlank(values[it.fieldId]));
}

/** Per-question validation rules (beyond the field's own constraints, which the server enforces too). */
export function validationErrors(items: FormItem[], values: Record<string, unknown>, shown = visibleItems(items, values)): { fieldId: string; message: string }[] {
  const out: { fieldId: string; message: string }[] = [];
  for (const it of items) {
    const r = it.validate; const v = values[it.fieldId];
    if (!r || !shown.has(it.fieldId) || isBlank(v)) continue;
    const fail = (m: string) => out.push({ fieldId: it.fieldId, message: r.message || m });
    const s = String(v); const n = Number(v);
    if (r.minLength !== undefined && s.length < r.minLength) { fail(`Use at least ${r.minLength} characters.`); continue; }
    if (r.maxLength !== undefined && s.length > r.maxLength) { fail(`Use at most ${r.maxLength} characters.`); continue; }
    if (r.min !== undefined && !(n >= r.min)) { fail(`Enter ${r.min} or more.`); continue; }
    if (r.max !== undefined && !(n <= r.max)) { fail(`Enter ${r.max} or less.`); continue; }
    if (r.pattern) { try { if (!new RegExp(`^(?:${r.pattern})$`).test(s)) fail("This answer isn't in the expected format."); } catch { /* invalid pattern: ignored */ } }
  }
  return out;
}

/** Keep only answers to visible questions (hidden answers are discarded, never stored). Hidden-by-design questions keep their server-set value. */
export function cleanAnswers(items: FormItem[], values: Record<string, unknown>) {
  const shown = visibleItems(items, values);
  const keep = new Set(items.filter((it) => !isBlock(it) && (shown.has(it.fieldId) || it.hidden)).map((it) => it.fieldId));
  return Object.fromEntries(Object.entries(values).filter(([k]) => keep.has(k)));
}

/** Resolve a dynamic default. Unknown tokens are left as typed. */
export function resolveDefault(d: string | undefined, env: { now?: Date; user?: { email?: string; name?: string } } = {}) {
  if (d === undefined) return undefined;
  const now = env.now ?? new Date();
  return d.replace(/\{(today|now|user\.email|user\.name)\}/g, (_m, k: string) =>
    k === "today" ? now.toISOString().slice(0, 10) : k === "now" ? now.toISOString().slice(0, 16) : k === "user.email" ? env.user?.email ?? "" : env.user?.name ?? "");
}

export function formClosed(s: FormSettings, now = new Date()) {
  return !!s.closed || (!!s.closesAt && !isNaN(+new Date(s.closesAt)) && new Date(s.closesAt) <= now);
}
export const safeRedirect = (u?: string) => (u && /^https?:\/\/[^\s]+$/i.test(u) ? u : undefined);

/**
 * ?prefill_<Field name>=value (or prefill_<fieldId>) → initial answers for matching VISIBLE questions.
 * Plain values only: linked records, people, files and hidden questions can only be pre-filled through a
 * signed link, because a URL must never decide what a respondent may reference or set.
 */
export function prefillFrom(params: Record<string, string | string[] | undefined>, items: { fieldId: string; name: string; type: string; hidden?: boolean; choices?: { id: string; name: string }[] }[]) {
  const out: Record<string, unknown> = {};
  for (const [k, raw] of Object.entries(params)) {
    if (!k.startsWith("prefill_") || raw === undefined) continue;
    const key = k.slice(8).toLowerCase().replace(/[_+]/g, " ").trim(); const v = String(Array.isArray(raw) ? raw[0] : raw).slice(0, 2000);
    const it = items.find((x) => x.fieldId.toLowerCase() === key || x.name.toLowerCase() === key);
    if (!it || it.hidden || ["link", "user", "attachment", "signature"].includes(it.type)) continue;
    if (it.type === "singleSelect") { const c = it.choices?.find((x) => x.name.toLowerCase() === v.toLowerCase() || x.id === v); if (c) out[it.fieldId] = c.id; }
    else if (it.type === "multipleSelects") out[it.fieldId] = v.split(",").map((p) => it.choices?.find((x) => x.name.toLowerCase() === p.trim().toLowerCase())?.id).filter(Boolean);
    else if (it.type === "checkbox") out[it.fieldId] = /^(1|true|yes)$/i.test(v);
    else out[it.fieldId] = v;
  }
  return out;
}
