/**
 * Forms engine — one engine for every form: database form views, standalone share links, published apps and
 * client portals.
 *
 * Security model
 *  - A form grants exactly one capability: create (or, through a signed link, update) records in its table
 *    through the questions it publishes. Respondents never get general database access.
 *  - Access modes: public link, any signed-in account, members of the organisation, invitation (signed
 *    per-recipient link) or password.
 *  - Linked-record and people questions only offer choices the form's creator explicitly published (a view
 *    of the linked table, display fields, a people list). Choices are returned as signed references bound to
 *    the form and question; submitted references are re-checked against the published view at submit time,
 *    so ids can't be guessed, enumerated or swapped. Search requires typing unless the published list is small.
 *  - URL parameters never set hidden questions, links, people or files, and never decide ownership; only a
 *    signed link (created by someone who could make the change themselves) can.
 *  - One submission = one transaction: the response, its line items and any related records created through
 *    nested forms are written together or not at all, with file claims and the submission log.
 *  - Uploads are bound to the form session that made them, validated, size- and count-limited, and expire.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { baseAttachments, baseFields, baseRecords, baseTables, baseViews, bases, formSubmissions, formVersions, memberships, users, type ViewConfig } from "@/db/schema";
import { cellText } from "@/lib/platform/cell-text";
import { isComputed, type FieldDefLite } from "@/lib/platform/fields";
import { cleanAnswers, formClosed, isBlank, isBlock, missingRequired, resolveDefault, safeRedirect, validationErrors, visibleItems, type FormItem, type FormSettings } from "@/lib/platform/form-logic";
import type { Ctx } from "../auth/context";
import { hashPassword, sha256, verifyPassword } from "../auth/password";
import { contextForUser } from "../auth/sessions";
import { audit } from "../audit";
import { AppError, forbidden, invalid, notFound } from "../errors";
import { mac, signToken, verifyMac, verifyToken } from "../signing";
import { storage } from "../storage";
import { atLeast, baseAccess, requireRole } from "./access";
import { ALLOWED_TYPES, BLOCKED_EXT } from "./attachments";
import { runView } from "./query";
import { createRecords, updateRecord } from "./records";
import { asLite } from "./schema";

export type FormConfig = NonNullable<ViewConfig["form"]> & FormSettings & { items?: FormItem[] };
const NEVER = new Set(["aiText", "button"]);
const MAX_FILE = 10 * 1024 * 1024, MAX_SESSION_FILES = 20, MAX_SESSION_BYTES = 60 * 1024 * 1024;
const MAX_LINE_ITEMS = 100;

type Field = FieldDefLite & { tableId?: string };
export type Respondent = { userId: string | null; name: string; email: string | null; ctx: Ctx | null };
export type FormDef = Awaited<ReturnType<typeof loadDef>>;

/** The live configuration: the published version if there is one, else the draft (forms made before versions). */
export function liveConfig(view: { config: ViewConfig }): { cfg: FormConfig; version: number | null } {
  const c = view.config as ViewConfig & { formLive?: FormConfig; formLiveVersion?: number };
  return c.formLive ? { cfg: c.formLive, version: c.formLiveVersion ?? null } : { cfg: (c.form ?? {}) as FormConfig, version: null };
}

async function fieldsOfTable(tableId: string) {
  return (await db.select().from(baseFields).where(and(eq(baseFields.tableId, tableId), isNull(baseFields.archivedAt)))).map((f) => ({ ...asLite(f), tableId }));
}

/** May this field be collected by a form at all? Restricted and calculated fields never are. */
export function formWritable(f: Field) {
  return !f.permissions?.hiddenBelow && (!f.permissions?.edit || f.permissions.edit === "editor") && !isComputed(f.type) && !NEVER.has(f.type);
}

async function loadDef(view: typeof baseViews.$inferSelect, opts: { draft?: boolean } = {}) {
  const [t] = await db.select().from(baseTables).where(and(eq(baseTables.id, view.tableId), isNull(baseTables.archivedAt))).limit(1);
  if (!t) throw notFound();
  const [b] = await db.select().from(bases).where(and(eq(bases.id, t.baseId), isNull(bases.archivedAt))).limit(1);
  if (!b) throw notFound();
  const all = await fieldsOfTable(t.id);
  const usable = all.filter(formWritable);
  const live = opts.draft ? { cfg: (view.config.form ?? {}) as FormConfig, version: null } : liveConfig(view);
  const cfg = live.cfg;
  const raw: FormItem[] = (cfg.items?.length ? cfg.items : cfg.fields?.length ? (cfg.fields as FormItem[]) : usable.filter((f) => !["link", "user"].includes(f.type)).slice(0, 8).map((f) => ({ fieldId: f.id, required: f.id === t.primaryFieldId })));
  // Questions must point at usable fields; links and people need an explicit publication setting.
  const items = raw.filter((it) => {
    if (isBlock(it)) return !!it.block;
    const f = usable.find((x) => x.id === it.fieldId);
    if (!f) return false;
    if (f.type === "link") return !!(it.link?.viewId || it.lineItems?.fields?.length);
    if (f.type === "user") return !!it.people || cfg.access?.mode === "organisation";
    return true;
  });
  return {
    view, table: t, base: b, cfg, version: live.version, allFields: all,
    items: items.map((it) => ({ ...it, f: usable.find((x) => x.id === it.fieldId) as Field | undefined })),
  };
}

export async function formByToken(token: string, opts: { draft?: boolean } = {}) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw notFound();
  const [v] = await db.select().from(baseViews).where(and(eq(baseViews.shareToken, token), eq(baseViews.type, "form"), isNull(baseViews.archivedAt))).limit(1);
  if (!v) throw notFound("This form is no longer shared.");
  return loadDef(v, opts);
}
export async function formByView(ctx: Ctx, viewId: string, opts: { draft?: boolean } = {}) {
  const [v] = await db.select().from(baseViews).where(and(eq(baseViews.id, viewId), eq(baseViews.orgId, ctx.orgId), eq(baseViews.type, "form"), isNull(baseViews.archivedAt))).limit(1);
  if (!v) throw notFound();
  const def = await loadDef(v, opts);
  await baseAccess(ctx, def.table.baseId);
  return def;
}

// ───────── Access ─────────
export type AccessInput = { session?: Ctx | null; passwordProof?: string | null; link?: string | null; /** Builders previewing or testing inside the app (creator access required). */ preview?: boolean };
export type LinkClaims = { v: string; exp?: number; n?: string; once?: boolean; inv?: boolean; r?: string; p?: Record<string, unknown>; u: string; e?: string };

/** Who is answering, or why they can't. Codes let the page show the right prompt (sign in, password…). */
export async function resolveRespondent(def: FormDef, input: AccessInput): Promise<{ respondent: Respondent; link: LinkClaims | null }> {
  const mode = def.cfg.access?.mode ?? "public";
  const link = input.link ? await verifyToken<LinkClaims>("form-link", input.link) : null;
  if (input.link && (!link || link.v !== def.view.id)) throw new AppError("forbidden", "This form link is invalid or has expired.");
  const s = input.session ?? null;
  const asUser = (c: Ctx): Respondent => ({ userId: c.userId, name: c.name, email: c.email, ctx: c });
  if (input.preview) {
    if (!s || s.orgId !== def.view.orgId || !atLeast((await baseAccess(s, def.table.baseId)).role, "editor")) throw forbidden("Only the form's editors can preview it.");
    return { respondent: asUser(s), link };
  }
  const anon: Respondent = { userId: null, name: "Public form", email: null, ctx: null };
  switch (mode) {
    case "public": return { respondent: s && s.orgId === def.view.orgId ? asUser(s) : anon, link };
    case "authenticated":
      if (!s) throw new AppError("unauthenticated", "Sign in to answer this form.");
      return { respondent: asUser(s), link };
    case "organisation": {
      if (!s || s.orgId !== def.view.orgId || s.platformRole === "portal") throw new AppError(s ? "forbidden" : "unauthenticated", s ? "This form is only for members of the organisation that owns it." : "Sign in with your work account to answer this form.");
      await baseAccess(s, def.table.baseId).catch(() => { throw new AppError("forbidden", "You don't have access to the base this form belongs to."); });
      return { respondent: asUser(s), link };
    }
    case "invite":
      if (!link?.inv) throw new AppError("forbidden", "This form is by invitation only. Use the personal link you were sent.");
      return { respondent: { ...anon, email: link.e ?? null, name: link.e ? `Invitee ${link.e}` : "Invited respondent" }, link };
    case "password": {
      const proof = input.passwordProof ? await verifyToken<{ v: string; exp?: number }>("form-password", input.passwordProof) : null;
      if (!proof || proof.v !== def.view.id) throw new AppError("password_required", "Enter the form password to continue.");
      return { respondent: s && s.orgId === def.view.orgId ? asUser(s) : anon, link };
    }
  }
  throw forbidden();
}

/** Check a form password; returns a short-lived proof stored in a cookie scoped to the form. */
export async function unlockForm(token: string, password: string) {
  const def = await formByToken(token);
  if (def.cfg.access?.mode !== "password" || !def.cfg.access.passwordHash) throw invalid("This form doesn't use a password.");
  if (!(await verifyPassword(password, def.cfg.access.passwordHash))) throw invalid("That password isn't right.");
  return { proof: await signToken("form-password", { v: def.view.id, exp: Math.floor(Date.now() / 1000) + 12 * 3600 }), viewId: def.view.id };
}

// ───────── Owner identity ─────────
async function ownerCtx(def: FormDef): Promise<Ctx> {
  if (!def.view.createdBy) throw invalid("This form has no owner and can't accept responses.");
  const owner = await contextForUser(def.view.createdBy, def.view.orgId);
  if (!owner || !atLeast((await baseAccess(owner, def.table.baseId).catch(() => ({ role: "none" }))).role, "editor"))
    throw invalid("This form's owner no longer has access, so it can't accept responses.");
  return owner;
}

// ───────── Published choices ─────────
type ChoiceSpec = { tableId: string; viewId: string; displayFieldIds: string[]; filter?: { fieldId: string; answerOf: string } };
function choiceSpec(def: FormDef, questionId: string, lineFieldId?: string): ChoiceSpec & { item: (typeof def.items)[number] } {
  const item = def.items.find((x) => x.fieldId === questionId);
  if (!item?.f) throw invalid("Unknown question.");
  if (lineFieldId) {
    const lf = item.lineItems?.fields.find((x) => x.fieldId === lineFieldId) as ({ fieldId: string; viewId?: string; displayFieldIds?: string[] } | undefined);
    if (!lf?.viewId) throw invalid("This question doesn't offer choices.");
    return { item, tableId: "", viewId: lf.viewId, displayFieldIds: lf.displayFieldIds ?? [] };
  }
  if (item.f.type !== "link" || !item.link?.viewId) throw invalid("This question doesn't offer choices.");
  return { item, tableId: String(item.f.options.linkedTableId), viewId: item.link.viewId, displayFieldIds: item.link.displayFieldIds ?? [], filter: item.link.filter };
}

const refOf = async (viewId: string, q: string, recordId: string) => `${recordId}.${await mac(`ref|${viewId}|${q}|${recordId}`, 22)}`;
async function idFromRef(viewId: string, q: string, ref: unknown) {
  const s = typeof ref === "string" ? ref : (ref as { ref?: string })?.ref;
  const m = typeof s === "string" ? /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{22})$/i.exec(s) : null;
  if (!m || !(await verifyMac(`ref|${viewId}|${q}|${m[1]}`, m[2], 22))) throw invalid("A selected option isn't valid for this form. Please choose it again.");
  return m[1];
}

async function publishedRows(def: FormDef, owner: Ctx, spec: ChoiceSpec, opts: { search?: string; recordIds?: string[]; answers?: Record<string, unknown> }) {
  const [v] = await db.select().from(baseViews).where(and(eq(baseViews.id, spec.viewId), eq(baseViews.orgId, def.view.orgId), isNull(baseViews.archivedAt))).limit(1);
  if (!v || (spec.tableId && v.tableId !== spec.tableId)) throw invalid("The list of choices for this question is no longer available.");
  const [t] = await db.select().from(baseTables).where(eq(baseTables.id, v.tableId)).limit(1);
  if (!t || t.baseId !== def.table.baseId) throw invalid("Choices must come from the same base.");
  const role = (await baseAccess(owner, t.baseId)).role;
  const r = await runView(owner, role, v.tableId, v.config, { search: opts.search, recordIds: opts.recordIds, limit: 500 });
  let rows = r.rows;
  // Dynamic filter: only records whose <field> matches an earlier answer (a chosen record or a value).
  if (spec.filter && opts.answers) {
    const ans = opts.answers[spec.filter.answerOf];
    const want = await Promise.all((Array.isArray(ans) ? ans : ans === undefined || ans === null || ans === "" ? [] : [ans]).map(async (a) => {
      try { return await idFromRef(def.view.id, spec.filter!.answerOf, a); } catch { return String(a); }
    }));
    rows = rows.filter((row) => {
      const val = row.values[spec.filter!.fieldId];
      const have = (Array.isArray(val) ? val : [val]).map((x) => (x && typeof x === "object" ? String((x as { id?: string }).id) : String(x ?? "")));
      return want.length > 0 && want.some((w) => have.includes(w));
    });
  }
  return { rows, fields: r.fields, primaryFieldId: t.primaryFieldId, tableId: v.tableId };
}

/** Choices for a linked-record question (search-as-you-type; small published lists can be listed in full). */
export async function formChoices(def: FormDef, access: AccessInput, input: { questionId: string; lineFieldId?: string; q?: string; answers?: Record<string, unknown> }) {
  await resolveRespondent(def, access);
  if (formClosed(def.cfg)) throw invalid("This form is closed.");
  const owner = await ownerCtx(def);
  const spec = choiceSpec(def, input.questionId, input.lineFieldId);
  const q = String(input.q ?? "").trim().slice(0, 100);
  const all = await publishedRows(def, owner, spec, { answers: input.answers });
  const small = all.rows.length <= 50;
  if (!small && q.length < 2) return { needsSearch: true, total: null, choices: [] as { ref: string; label: string; details: string[] }[] };
  const rows = q ? (await publishedRows(def, owner, spec, { search: q, answers: input.answers })).rows : all.rows;
  const primary = all.fields.find((f) => f.id === all.primaryFieldId) ?? all.fields[0];
  const details = spec.displayFieldIds.map((id) => all.fields.find((f) => f.id === id)).filter(Boolean) as typeof all.fields;
  const key = input.lineFieldId ? `${input.questionId}/${input.lineFieldId}` : input.questionId;
  return {
    needsSearch: false, total: small ? all.rows.length : null,
    choices: await Promise.all(rows.slice(0, 20).map(async (row) => ({ ref: await refOf(def.view.id, key, row.id), label: (primary ? cellText(primary as never, row.values[primary.id]) : "") || "Untitled", details: details.map((f) => cellText(f as never, row.values[f.id])).filter(Boolean) }))),
  };
}

/** People a people-question may offer: only names, only of explicitly listed (or, for member forms, member) users. */
export async function formPeople(def: FormDef, questionId: string) {
  const item = def.items.find((x) => x.fieldId === questionId && x.f?.type === "user");
  if (!item) throw invalid("Unknown question.");
  const ids = item.people?.userIds ?? [];
  const rows = await db.select({ id: users.id, name: users.name }).from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, def.view.orgId), isNull(memberships.disabledAt), isNull(users.disabledAt), ids.length ? inArray(users.id, ids) : undefined));
  return Promise.all(rows.slice(0, 200).map(async (u) => ({ ref: await refOf(def.view.id, questionId, u.id), label: u.name })));
}

// ───────── Rendering payload ─────────
/** What a renderer needs: questions, blocks, settings — no record data beyond explicitly allowed defaults. */
export async function formPayload(def: FormDef, access: AccessInput) {
  const { respondent, link } = await resolveRespondent(def, access);
  const cfg = def.cfg;
  const accepted = await responseCount(def);
  const closed = formClosed(cfg) || (!!cfg.maxResponses && accepted >= cfg.maxResponses);
  const initial: Record<string, unknown> = {};
  for (const it of def.items) {
    if (!it.f || it.default === undefined || ["link", "user", "attachment"].includes(it.f.type)) continue;
    initial[it.fieldId] = resolveDefault(it.default, { user: respondent.userId ? { email: respondent.email ?? undefined, name: respondent.name } : undefined });
  }
  // A signed link may pre-fill (and lock) values; an update link loads the record's current answers.
  let locked: string[] = []; let updating = false;
  if (link?.p) for (const [k, v] of Object.entries(link.p)) if (def.items.some((x) => x.fieldId === k)) { initial[k] = await presentValue(def, k, v); locked.push(k); }
  if (link?.r) {
    updating = true;
    const [rec] = await db.select().from(baseRecords).where(and(eq(baseRecords.id, link.r), eq(baseRecords.tableId, def.table.id), isNull(baseRecords.deletedAt))).limit(1);
    if (!rec) throw notFound("The record this link updates no longer exists.");
    for (const it of def.items) if (it.f && !it.lineItems && rec.data[it.fieldId] !== undefined && !locked.includes(it.fieldId)) initial[it.fieldId] = await presentValue(def, it.fieldId, rec.data[it.fieldId]);
  }
  locked = [...new Set(locked)];
  return {
    title: cfg.title || def.view.name, description: cfg.description ?? "", submitLabel: cfg.submitLabel, successMessage: cfg.successMessage,
    color: def.base.color, branding: cfg.branding ?? null, closed, redirectUrl: safeRedirect(cfg.redirectUrl), allowAnother: cfg.allowAnother !== false && !updating,
    version: def.version, updating, locked, initial, respondent: respondent.userId ? { name: respondent.name } : null,
    items: await Promise.all(def.items.map(async (it) => ({ ...it, f: it.f ? clientField(it.f) : undefined,
      lineFields: it.lineItems ? await childDefs(it, it.lineItems.fields) : undefined,
      createFields: it.link?.allowCreate ? await childDefs(it, (it.link.createFields ?? []).map((fieldId) => ({ fieldId }))) : undefined,
      people: it.f?.type === "user" ? (await formPeople(def, it.fieldId)) : undefined }))),
  };
}
const clientField = (f: Field) => ({ id: f.id, name: f.name, type: f.type, options: f.options, description: f.description ?? null, tableId: "", editable: true, isPrimary: false });
/** Field definitions of the linked table for line-item columns / nested creation (writable fields only). */
async function childDefs(it: (FormDef["items"])[number], list: { fieldId: string; required?: boolean; label?: string }[]) {
  const tf = await fieldsOfTable(String(it.f?.options.linkedTableId ?? ""));
  return list.map((x) => { const f = tf.find((y) => y.id === x.fieldId); return f && formWritable(f) && !["user", "attachment"].includes(f.type) ? { ...x, f: clientField(f) } : null; }).filter(Boolean) as { fieldId: string; required?: boolean; label?: string; f: ReturnType<typeof clientField> }[];
}
async function presentValue(def: FormDef, questionId: string, v: unknown) {
  const it = def.items.find((x) => x.fieldId === questionId);
  if (it?.f?.type === "link" || it?.f?.type === "user") {
    const ids = (Array.isArray(v) ? v : [v]).map((x) => (x && typeof x === "object" ? String((x as { id?: string }).id) : String(x))).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    return Promise.all(ids.map(async (id) => ({ ref: await refOf(def.view.id, questionId, id), label: await recordLabel(it.f!.type === "user" ? null : String(it.f!.options.linkedTableId), id) })));
  }
  return v;
}
async function recordLabel(tableId: string | null, id: string) {
  if (!tableId) { const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, id)).limit(1); return u?.name ?? "Unknown"; }
  const [t] = await db.select().from(baseTables).where(eq(baseTables.id, tableId)).limit(1);
  const [r] = await db.select().from(baseRecords).where(eq(baseRecords.id, id)).limit(1);
  const f = t?.primaryFieldId ? (await fieldsOfTable(tableId)).find((x) => x.id === t.primaryFieldId) : undefined;
  return (f && r ? cellText(f as never, r.data[f.id]) : "") || "Untitled";
}

async function responseCount(def: FormDef) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(formSubmissions).where(and(eq(formSubmissions.viewId, def.view.id), eq(formSubmissions.status, "accepted"), eq(formSubmissions.mode, "create")));
  return n;
}

// ───────── Submission ─────────
export type SubmitInput = {
  answers: Record<string, unknown>;
  /** Client-generated per attempt: re-submitting the same key returns the first result instead of duplicating. */
  submissionKey?: string;
  /** Form session that made the uploads. */
  session?: string;
};

export async function submitForm(def: FormDef, access: AccessInput, input: SubmitInput) {
  const key = typeof input.submissionKey === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(input.submissionKey) ? input.submissionKey : null;
  if (key) {
    const [prev] = await db.select().from(formSubmissions).where(and(eq(formSubmissions.viewId, def.view.id), eq(formSubmissions.submissionKey, key), eq(formSubmissions.status, "accepted"))).limit(1);
    if (prev) return { id: prev.recordId!, duplicate: true };
  }
  let respondent: Respondent | null = null; let link: LinkClaims | null = null;
  try {
    ({ respondent, link } = await resolveRespondent(def, access));
    const r = await submitInner(def, respondent, link, input, key);
    return { id: r.id, duplicate: false };
  } catch (e) {
    // Failures are recorded for the form's owners (never the answers themselves).
    if (e instanceof AppError && !["unauthenticated", "password_required"].includes(e.code)) {
      await db.insert(formSubmissions).values({ orgId: def.view.orgId, viewId: def.view.id, tableId: def.table.id, status: "rejected", error: e.message.slice(0, 300), respondentUserId: respondent?.userId ?? null, version: def.version, mode: link?.r ? "update" : "create" }).catch(() => undefined);
    }
    throw e;
  }
}

async function submitInner(def: FormDef, respondent: Respondent, link: LinkClaims | null, input: SubmitInput, key: string | null) {
  const cfg = def.cfg;
  if (formClosed(cfg)) throw invalid("This form is closed and no longer accepts responses.");
  const owner = await ownerCtx(def);
  const updating = link?.r ?? null;
  if (!updating && cfg.maxResponses && (await responseCount(def)) >= cfg.maxResponses) throw invalid("This form has reached its response limit.");
  if (!updating && cfg.onePerRespondent && respondent.userId) {
    const [prev] = await db.select({ id: formSubmissions.id }).from(formSubmissions).where(and(eq(formSubmissions.viewId, def.view.id), eq(formSubmissions.status, "accepted"), eq(formSubmissions.respondentUserId, respondent.userId), eq(formSubmissions.mode, "create"))).limit(1);
    if (prev) throw invalid("You've already responded to this form.");
  }
  if (link?.once && link.n) {
    const [used] = await db.select({ id: formSubmissions.id }).from(formSubmissions).where(and(eq(formSubmissions.viewId, def.view.id), eq(formSubmissions.linkNonce, link.n), eq(formSubmissions.status, "accepted"))).limit(1);
    if (used) throw invalid("This link has already been used.");
  }
  // Throttle anonymous traffic per form.
  if (!respondent.userId) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(formSubmissions).where(and(eq(formSubmissions.viewId, def.view.id), gt(formSubmissions.createdAt, new Date(Date.now() - 60_000))));
    if (n >= 30) throw invalid("This form is receiving a lot of responses. Please try again in a minute.");
  }

  // 1. Only published questions; hidden questions and signed values come from the server, not the browser.
  const items = def.items as (FormItem & { f?: Field })[];
  const allowed = new Map(items.filter((x) => !isBlock(x)).map((x) => [x.fieldId, x]));
  const raw: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input.answers ?? {})) {
    const it = allowed.get(k);
    if (!it) throw invalid("The form contained an unexpected field.");
    if (it.hidden) continue;
    if (typeof v === "string" && v.length > 20_000) throw invalid("An answer is too long.");
    raw[k] = v;
  }
  for (const it of items) if (it.hidden && it.default !== undefined && it.f && !["link", "user", "attachment"].includes(it.f.type)) raw[it.fieldId] = resolveDefault(it.default, { user: respondent.userId ? { email: respondent.email ?? undefined, name: respondent.name } : undefined });
  const signedIds: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(link?.p ?? {})) {
    const it = allowed.get(k); if (!it?.f) continue;
    if (it.f.type === "link" || it.f.type === "user") { signedIds[k] = (Array.isArray(v) ? v : [v]).map(String); raw[k] = signedIds[k].map((id) => ({ signed: id })); }
    else raw[k] = v;
  }

  // 2. Logic, required and validation — exactly as the browser should have done.
  const shown = visibleItems(items, raw);
  const missing = missingRequired(items, raw, shown);
  if (missing.length) { const m = allowed.get(missing[0].fieldId)!; throw invalid(`${m.label || m.f?.name || "A question"} is required.`); }
  const bad = validationErrors(items, raw, shown);
  if (bad.length) { const m = allowed.get(bad[0].fieldId)!; throw invalid(`${m.label || m.f?.name}: ${bad[0].message}`); }
  const answers = cleanAnswers(items, raw);

  return db.transaction(async (tx) => {
    const related: { tableId: string; recordId: string; kind: string }[] = [];
    const values: Record<string, unknown> = {};
    const claimed: string[] = [];
    const actor: Ctx = respondent.ctx && respondent.ctx.orgId === def.view.orgId
      ? { ...respondent.ctx, name: `Form: ${respondent.name}`, via: "system", baseScope: [def.table.baseId] }
      : { ...owner, name: "Public form", platformRole: "editor", via: "system", baseScope: [def.table.baseId] };

    for (const [qid, v] of Object.entries(answers)) {
      const it = allowed.get(qid)!; const f = it.f!;
      if (it.lineItems) continue; // handled below, after the parent exists
      if (f.type === "link") values[qid] = await resolveLinks(def, owner, tx, it, v, answers, signedIds[qid], actor, related);
      else if (f.type === "user") values[qid] = await resolvePeople(def, it, v, signedIds[qid]);
      else if (f.type === "attachment") { const files = await claimFiles(def, tx, qid, v, input.session); values[qid] = files.map((r) => ({ id: r.id, filename: r.filename, size: r.size, type: r.contentType })); claimed.push(...files.map((r) => r.id)); }
      else values[qid] = v;
    }

    // 3. Duplicate prevention on chosen fields (e.g. email).
    if (!updating && cfg.dedupe?.fieldIds?.length) {
      const conds = cfg.dedupe.fieldIds.filter((id) => values[id] !== undefined && !isBlank(values[id])).map((id) => sql`lower(${baseRecords.data} ->> ${id}) = lower(${String(values[id])})`);
      if (conds.length === cfg.dedupe.fieldIds.length) {
        const [dup] = await tx.select({ id: baseRecords.id }).from(baseRecords).where(and(eq(baseRecords.tableId, def.table.id), isNull(baseRecords.deletedAt), ...conds)).limit(1);
        if (dup) throw invalid(cfg.dedupe.message || "A response with these details already exists.");
      }
    }

    // 4. Write the response (create, or update through a signed link), then its line items.
    let id: string;
    if (updating) {
      const signer = await contextForUser(link!.u, def.view.orgId);
      if (!signer) throw forbidden("The person who created this link no longer has access.");
      await updateRecord({ ...signer, name: `Form: ${respondent.name}`, via: "system" }, updating, values, { tx });
      id = updating;
    } else {
      [id] = await createRecords(actor, def.table.id, [values], { tx, skipPermission: true, origin: "user", formViewId: def.view.id });
    }
    for (const it of items.filter((x) => x.lineItems && answers[x.fieldId] !== undefined)) {
      const childIds = await createLineItems(def, owner, tx, it, answers[it.fieldId], actor, related);
      if (childIds.length) {
        const [cur] = await tx.select({ data: baseRecords.data }).from(baseRecords).where(eq(baseRecords.id, id)).limit(1);
        const existing = (Array.isArray(cur?.data[it.fieldId]) ? (cur!.data[it.fieldId] as string[]) : []);
        await updateRecord({ ...owner, name: actor.name, via: "system" }, id, { [it.fieldId]: [...existing, ...childIds] }, { tx, origin: "user" });
      }
    }
    if (claimed.length) {
      const done = await tx.update(baseAttachments).set({ recordId: id, claimHash: null }).where(and(inArray(baseAttachments.id, claimed), isNull(baseAttachments.recordId))).returning({ id: baseAttachments.id });
      if (done.length !== claimed.length) throw invalid("An uploaded file was already used. Please upload it again.");
    }
    try {
      await tx.insert(formSubmissions).values({ orgId: def.view.orgId, viewId: def.view.id, tableId: def.table.id, recordId: id, mode: updating ? "update" : "create", status: "accepted", submissionKey: key, respondentUserId: respondent.userId, respondentKey: respondent.email ? sha256(respondent.email.toLowerCase()) : null, linkNonce: link?.once ? link.n ?? null : null, version: def.version, related });
    } catch { throw invalid(link?.once ? "This link has already been used." : "This response was already submitted."); }
    return { id };
  }).then(async (r) => { await notifyOwners(def, r.id, respondent).catch(() => undefined); return r; });
}

async function resolveLinks(def: FormDef, owner: Ctx, tx: Tx, it: FormItem & { f?: Field }, v: unknown, answers: Record<string, unknown>, signed: string[] | undefined, actor: Ctx, related: { tableId: string; recordId: string; kind: string }[]) {
  const list = (Array.isArray(v) ? v : v ? [v] : []).slice(0, 50);
  if (!it.link?.multiple && list.length > 1) throw invalid(`${it.label || it.f!.name}: choose one.`);
  const targetTable = String(it.f!.options.linkedTableId);
  const ids: string[] = [];
  for (const x of list) {
    if (x && typeof x === "object" && "signed" in (x as object) && signed?.includes(String((x as { signed: string }).signed))) { ids.push(String((x as { signed: string }).signed)); continue; }
    if (x && typeof x === "object" && "create" in (x as object)) {
      // Nested form: create the related record with only the published fields, in this same transaction.
      if (!it.link?.allowCreate) throw invalid("New records can't be created from this question.");
      const allowedF = new Set(it.link.createFields ?? []);
      const vals = Object.fromEntries(Object.entries((x as { create: Record<string, unknown> }).create ?? {}).filter(([k]) => allowedF.has(k)));
      const tf = await fieldsOfTable(targetTable);
      for (const k of Object.keys(vals)) { const f = tf.find((y) => y.id === k); if (!f || !formWritable(f) || ["link", "user", "attachment"].includes(f.type)) delete vals[k]; }
      if (!Object.values(vals).some((y) => !isBlank(y))) throw invalid(`${it.label || it.f!.name}: fill in the new record.`);
      const [nid] = await createRecords(actor, targetTable, [vals], { tx, skipPermission: true, origin: "user", formViewId: def.view.id });
      related.push({ tableId: targetTable, recordId: nid, kind: "created" });
      ids.push(nid); continue;
    }
    ids.push(await idFromRef(def.view.id, it.fieldId, x));
  }
  // Every chosen record must still be in the published list (and satisfy the dynamic filter).
  const chosen = ids.filter((id) => !related.some((r) => r.recordId === id) && !signed?.includes(id));
  if (chosen.length) {
    const spec = choiceSpec(def, it.fieldId);
    const rows = await publishedRows(def, owner, spec, { recordIds: chosen, answers });
    if (rows.rows.length !== new Set(chosen).size) throw invalid(`${it.label || it.f!.name}: a chosen record is no longer available.`);
  }
  return [...new Set(ids)];
}

async function resolvePeople(def: FormDef, it: FormItem & { f?: Field }, v: unknown, signed: string[] | undefined) {
  const list = (Array.isArray(v) ? v : v ? [v] : []).slice(0, 20);
  const allowedPeople = new Set((await formPeople(def, it.fieldId)).map((p) => p.ref.split(".")[0]));
  const ids: string[] = [];
  for (const x of list) {
    if (x && typeof x === "object" && "signed" in (x as object) && signed?.includes(String((x as { signed: string }).signed))) { ids.push(String((x as { signed: string }).signed)); continue; }
    const id = await idFromRef(def.view.id, it.fieldId, x);
    if (!allowedPeople.has(id)) throw invalid(`${it.label || it.f!.name}: that person can't be chosen.`);
    ids.push(id);
  }
  return [...new Set(ids)];
}

async function createLineItems(def: FormDef, owner: Ctx, tx: Tx, it: FormItem & { f?: Field }, v: unknown, actor: Ctx, related: { tableId: string; recordId: string; kind: string }[]) {
  const spec = it.lineItems!;
  const rows = Array.isArray(v) ? v : [];
  const label = it.label || it.f!.name;
  if (rows.length > Math.min(spec.max ?? MAX_LINE_ITEMS, MAX_LINE_ITEMS)) throw invalid(`${label}: at most ${spec.max ?? MAX_LINE_ITEMS} rows.`);
  if (spec.min && rows.length < spec.min) throw invalid(`${label}: add at least ${spec.min}.`);
  const childTable = String(it.f!.options.linkedTableId);
  const tf = await fieldsOfTable(childTable);
  const ids: string[] = [];
  for (const [i, row] of rows.entries()) {
    if (!row || typeof row !== "object") throw invalid(`${label}: row ${i + 1} is invalid.`);
    const vals: Record<string, unknown> = {};
    for (const lf of spec.fields) {
      const f = tf.find((x) => x.id === lf.fieldId);
      if (!f || !formWritable(f) || ["user", "attachment"].includes(f.type)) continue;
      const val = (row as Record<string, unknown>)[lf.fieldId];
      if (lf.required && isBlank(val)) throw invalid(`${label}, row ${i + 1}: ${lf.label || f.name} is required.`);
      if (isBlank(val)) continue;
      if (f.type === "link") {
        const key = `${it.fieldId}/${lf.fieldId}`;
        const chosen = await Promise.all((Array.isArray(val) ? val : [val]).slice(0, 20).map((x) => idFromRef(def.view.id, key, x)));
        const spec2 = choiceSpec(def, it.fieldId, lf.fieldId);
        const ok = await publishedRows(def, owner, { ...spec2, tableId: String(f.options.linkedTableId) }, { recordIds: chosen });
        if (ok.rows.length !== new Set(chosen).size) throw invalid(`${label}, row ${i + 1}: a chosen record is no longer available.`);
        vals[f.id] = chosen;
      } else vals[f.id] = val;
    }
    if (!Object.keys(vals).length) continue;
    const [cid] = await createRecords(actor, childTable, [vals], { tx, skipPermission: true, origin: "user", formViewId: def.view.id });
    related.push({ tableId: childTable, recordId: cid, kind: "line_item" });
    ids.push(cid);
  }
  return ids;
}

// ───────── Uploads (bound to a form session) ─────────
async function claimFiles(def: FormDef, tx: Tx, fieldId: string, v: unknown, session?: string) {
  const ids = (Array.isArray(v) ? v : []).map((a) => String((a as { id?: string })?.id ?? "")).filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 10);
  if (!ids.length) return [];
  if (!session) throw invalid("Uploaded files couldn't be matched to this response. Please upload them again.");
  const rows = await tx.select().from(baseAttachments).where(and(inArray(baseAttachments.id, ids), eq(baseAttachments.fieldId, fieldId), eq(baseAttachments.tableId, def.table.id), eq(baseAttachments.claimHash, sha256(session)), isNull(baseAttachments.recordId), isNull(baseAttachments.deletedAt), gt(baseAttachments.createdAt, new Date(Date.now() - 6 * 3600_000))));
  if (rows.length !== ids.length) throw invalid("An uploaded file has expired or isn't part of this response. Please upload it again.");
  return rows;
}

export async function uploadFormFile(def: FormDef, access: AccessInput, input: { fieldId: string; session: string; name: string; type: string; bytes: Buffer }) {
  await resolveRespondent(def, access);
  if (formClosed(def.cfg)) throw invalid("This form is closed.");
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(input.session ?? "")) throw invalid("Reload the form and try again.");
  const q = def.items.find((x) => x.fieldId === input.fieldId && x.f?.type === "attachment");
  if (!q) throw invalid("This question doesn't accept files.");
  if (!input.bytes.length) throw invalid("The file is empty.");
  if (input.bytes.length > MAX_FILE) throw invalid("Files must be 10 MB or smaller.");
  const filename = input.name.replace(/[\r\n"\\/]/g, "_").slice(0, 255) || "file";
  if (BLOCKED_EXT.test(filename) || !ALLOWED_TYPES.test(input.type)) throw invalid("That file type isn't allowed. Use PDF, images, Office documents, CSV or text.");
  // Magic-number check for the most common types: the declared type must match the bytes.
  const head = input.bytes.subarray(0, 8).toString("hex");
  if (input.type === "image/png" && !head.startsWith("89504e47")) throw invalid("That file isn't a valid PNG image.");
  if (input.type === "image/jpeg" && !head.startsWith("ffd8ff")) throw invalid("That file isn't a valid JPEG image.");
  if (input.type === "application/pdf" && !input.bytes.subarray(0, 5).toString().startsWith("%PDF")) throw invalid("That file isn't a valid PDF.");
  const claim = sha256(input.session);
  const [{ n, bytes }] = await db.select({ n: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${baseAttachments.size}),0)::int` }).from(baseAttachments).where(and(eq(baseAttachments.claimHash, claim), isNull(baseAttachments.recordId)));
  if (n >= MAX_SESSION_FILES || bytes + input.bytes.length > MAX_SESSION_BYTES) throw invalid("You've reached the upload limit for one response.");
  const [{ recent }] = await db.select({ recent: sql<number>`count(*)::int` }).from(baseAttachments).where(and(eq(baseAttachments.tableId, def.table.id), isNull(baseAttachments.createdBy), gt(baseAttachments.createdAt, new Date(Date.now() - 60_000))));
  if (recent >= 30) throw invalid("Too many uploads right now. Please try again in a minute.");
  const key = `${def.table.orgId}/base/${def.table.baseId}/form/${randomUUID()}`;
  await storage().put(key, input.bytes, input.type);
  const [a] = await db.insert(baseAttachments).values({ orgId: def.table.orgId, baseId: def.table.baseId, tableId: def.table.id, fieldId: input.fieldId, recordId: null, filename, contentType: input.type, size: input.bytes.length, sha256: sha256(input.bytes), storageKey: key, createdBy: null, claimHash: claim }).returning();
  return { id: a.id, filename, size: a.size, type: a.contentType };
}

/** Job: delete form uploads that were never attached to a response (older than a day). */
export async function purgeUnclaimedUploads(now = new Date()) {
  const stale = await db.select().from(baseAttachments).where(and(isNull(baseAttachments.recordId), isNull(baseAttachments.createdBy), isNull(baseAttachments.deletedAt), sql`${baseAttachments.createdAt} < ${new Date(now.getTime() - 24 * 3600_000).toISOString()}::timestamptz`)).limit(500);
  for (const a of stale) { await storage().delete(a.storageKey).catch(() => undefined); await db.update(baseAttachments).set({ deletedAt: now }).where(eq(baseAttachments.id, a.id)); }
  return { purged: stale.length };
}

// ───────── Notifications ─────────
async function notifyOwners(def: FormDef, recordId: string, respondent: Respondent) {
  const ids = def.cfg.notify ?? [];
  if (!ids.length) return;
  const { notify } = await import("./reports");
  const { sendSystemMail, appUrl } = await import("../mail");
  const title = `New response to ${def.cfg.title || def.view.name}`;
  for (const uid of ids.slice(0, 20)) {
    const u = await contextForUser(uid, def.view.orgId);
    if (!u || !(await baseAccess(u, def.table.baseId).then(() => true, () => false))) continue;
    await notify(def.view.orgId, uid, { kind: "form_response", title, body: respondent.userId ? `From ${respondent.name}` : "From the public link", href: `/base/${def.table.baseId}/${def.table.id}?record=${recordId}`, dedupeKey: `form:${recordId}` });
    await sendSystemMail({ to: u.email, kind: "form_response", subject: title, body: `${title}.\n\nOpen it: ${appUrl()}/base/${def.table.baseId}/${def.table.id}?record=${recordId}\n\n(Answers aren't included in email; open the record to see them.)`, orgId: def.view.orgId, idempotencyKey: `form:${recordId}:${uid}` });
  }
}

// ───────── Designer-side operations (signed-in builders) ─────────
async function requireFormEditor(ctx: Ctx, viewId: string) {
  const def = await formByView(ctx, viewId, { draft: true });
  requireRole(await baseAccess(ctx, def.table.baseId), "creator", "manage forms");
  return def;
}

/** Publish the draft as a new version (the live form changes only now). */
export async function publishForm(ctx: Ctx, viewId: string) {
  const def = await requireFormEditor(ctx, viewId);
  const draft = (def.view.config.form ?? {}) as FormConfig;
  return db.transaction(async (tx) => {
    const [{ v }] = await tx.select({ v: sql<number>`coalesce(max(${formVersions.version}),0)::int` }).from(formVersions).where(eq(formVersions.viewId, viewId));
    const version = v + 1;
    await tx.insert(formVersions).values({ orgId: ctx.orgId, viewId, version, config: draft as unknown as Record<string, unknown>, publishedBy: ctx.userId });
    const config = { ...def.view.config, formLive: draft, formLiveVersion: version } as ViewConfig;
    await tx.update(baseViews).set({ config, updatedAt: new Date() }).where(eq(baseViews.id, viewId));
    await audit(tx, ctx, "publish_form", "base_views", viewId, { meta: { version } });
    return { version };
  });
}
export async function listFormVersions(ctx: Ctx, viewId: string) {
  await requireFormEditor(ctx, viewId);
  return db.select({ version: formVersions.version, createdAt: formVersions.createdAt, publishedBy: formVersions.publishedBy }).from(formVersions).where(eq(formVersions.viewId, viewId)).orderBy(desc(formVersions.version)).limit(50);
}
/** Load an older version into the draft (publish again to make it live). */
export async function restoreFormVersion(ctx: Ctx, viewId: string, version: number) {
  const def = await requireFormEditor(ctx, viewId);
  const [row] = await db.select().from(formVersions).where(and(eq(formVersions.viewId, viewId), eq(formVersions.version, version))).limit(1);
  if (!row) throw notFound();
  await db.update(baseViews).set({ config: { ...def.view.config, form: row.config } as ViewConfig, updatedAt: new Date() }).where(eq(baseViews.id, viewId));
}

/** Set or clear the form password (stored as a hash in the draft; publish to apply). */
export async function setFormPassword(ctx: Ctx, viewId: string, password: string | null) {
  const def = await requireFormEditor(ctx, viewId);
  if (password !== null && password.length < 8) throw invalid("Use at least 8 characters.");
  const form = { ...(def.view.config.form ?? {}) } as FormConfig;
  form.access = password ? { mode: "password", passwordHash: await hashPassword(password) } : { mode: "public" };
  await db.update(baseViews).set({ config: { ...def.view.config, form } as ViewConfig, updatedAt: new Date() }).where(eq(baseViews.id, viewId));
}

/**
 * Signed links: pre-fill (optionally locked) values, invite a respondent, or update an existing record.
 * Only people who could make the change themselves can create them; the link acts within that scope only.
 */
export async function createFormLink(ctx: Ctx, viewId: string, input: { prefill?: Record<string, unknown>; recordId?: string; invite?: { email?: string }; once?: boolean; expiresInDays?: number }) {
  if (ctx.via && ctx.via !== "session") throw forbidden("Form links can only be created from a signed-in session.");
  const def = await formByView(ctx, viewId);
  const access = await baseAccess(ctx, def.table.baseId);
  requireRole(access, "editor", "create form links");
  if (!def.view.shareToken) throw invalid("Share the form first (Share → Create a link).");
  const p: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input.prefill ?? {})) {
    const it = def.items.find((x) => x.fieldId === k);
    if (!it?.f) throw invalid("Pre-fill only questions on this form.");
    if (it.f.type === "link") {
      // The link creator must be able to see each record they reference.
      const ids = (Array.isArray(v) ? v : [v]).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
      const r = await runView(ctx, access.role, String(it.f.options.linkedTableId), {}, { recordIds: ids, limit: 50 });
      if (r.rows.length !== ids.length) throw invalid("You can only pre-fill records you can see.");
      p[k] = ids;
    } else p[k] = v;
  }
  if (input.recordId) {
    const r = await runView(ctx, access.role, def.table.id, {}, { recordIds: [input.recordId], limit: 1 });
    if (!r.rows.length) throw notFound();
    if (!atLeast(access.role, def.table.permissions?.edit ?? "editor")) throw forbidden("You can't edit records in this table, so you can't create update links for it.");
  }
  const days = Math.min(Math.max(input.expiresInDays ?? 30, 1), 365);
  const claims: LinkClaims = { v: viewId, u: ctx.userId, exp: Math.floor(Date.now() / 1000) + days * 86400, n: randomUUID(), once: input.once ?? !!input.recordId, ...(Object.keys(p).length ? { p } : {}), ...(input.recordId ? { r: input.recordId } : {}), ...(input.invite ? { inv: true, e: input.invite.email?.slice(0, 200) } : {}) };
  const token = await signToken("form-link", claims);
  await audit(db, ctx, "create_form_link", "base_views", viewId, { meta: { update: !!input.recordId, invite: !!input.invite, once: claims.once, days } });
  return { url: `/form/${def.view.shareToken}?l=${token}`, expiresAt: new Date(claims.exp! * 1000).toISOString() };
}

/** Responses and failed attempts for builders (no answers — the records hold those). */
export async function listSubmissions(ctx: Ctx, viewId: string) {
  await requireFormEditor(ctx, viewId);
  const rows = await db.select().from(formSubmissions).where(eq(formSubmissions.viewId, viewId)).orderBy(desc(formSubmissions.createdAt)).limit(200);
  const names = new Map((await (rows.some((r) => r.respondentUserId) ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...new Set(rows.map((r) => r.respondentUserId).filter(Boolean) as string[])])) : Promise.resolve([]))).map((u) => [u.id, u.name]));
  const [{ accepted }] = await db.select({ accepted: sql<number>`count(*) filter (where status = 'accepted' and mode = 'create')::int` }).from(formSubmissions).where(eq(formSubmissions.viewId, viewId));
  return { accepted, items: rows.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), status: r.status, mode: r.mode, error: r.error, recordId: r.recordId, version: r.version, respondent: r.respondentUserId ? names.get(r.respondentUserId) ?? "Member" : "Anonymous", related: r.related.length })) };
}
