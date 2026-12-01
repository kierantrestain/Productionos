/**
 * One-way (read-only) data sync into a table from a public CSV URL, an Airtable table (read-only personal
 * access token) or any authorised REST/JSON API (credential encrypted at rest; GET only, paginated, through
 * the SSRF-guarded fetcher). Sources are NEVER written to.
 *
 *  - Field mapping: map source columns/paths to named fields (unmapped columns are ignored when a mapping
 *    exists; otherwise every column syncs, creating text fields for new columns).
 *  - Reconciliation: every run reports created / updated / unchanged / missing-from-source / conflicts.
 *  - Conflicts: a field is in conflict when it was edited locally AND changed at the source since the last
 *    sync (tracked with per-record snapshots). Policy "keep_local" (default) keeps the local edit and
 *    reports it; "source_wins" overwrites and reports it. Nothing is ever deleted locally.
 *  - Synced writes are import-origin, so they never fire automations or outbound actions.
 */
import { safeFetcher } from "@/server/net/safe-fetch";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { baseFields, baseRecords, syncSources, syncState } from "@/db/schema";
import { COLORS, newChoiceId, coerceValue, isComputed, type FieldOptions } from "@/lib/platform/fields";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { decryptSecret, encryptSecret } from "../crypto";
import { invalid, notFound } from "../errors";
import { baseAccess, requireRole } from "./access";
import { parseCsv, inferTable } from "./importer";
import { createRecords, updateRecord } from "./records";
import { asLite } from "./schema";
import { createBaseFromSpec } from "./spec";

export type SyncKind = "csv_url" | "airtable" | "rest_json";
export type SyncMapping = { source: string; field: string }[];
export type RestConfig = { url: string; recordsPath?: string; keyPath: string; nextPath?: string; pageParam?: string; authHeader?: string };
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetcher = safeFetcher;
/** Test seam: integration tests stub the network (clearly mock-only). */
export function __setSyncFetcher(f: Fetcher | null) { fetcher = f ?? safeFetcher; }

function privateAddr(ip: string): boolean {
  if (isIP(ip) === 6) return ip === "::1" || /^f[cd]/i.test(ip) || /^fe80/i.test(ip) || ip.startsWith("::ffff:") && privateAddr(ip.slice(7));
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
/** SSRF guard: https only, and the host must not resolve to a private or loopback address. */
export async function assertPublicUrl(raw: string) {
  let u: URL; try { u = new URL(raw); } catch { throw invalid("Enter a valid URL."); }
  if (u.protocol !== "https:") throw invalid("Only https:// sources are allowed.");
  const addrs = await lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some((a) => privateAddr(a.address))) throw invalid("That host can't be reached from here (private or unknown address).");
  return u;
}

export async function listSyncs(ctx: Ctx, baseId: string) {
  await baseAccess(ctx, baseId);
  const rows = await db.select().from(syncSources).where(and(eq(syncSources.baseId, baseId), eq(syncSources.orgId, ctx.orgId), isNull(syncSources.archivedAt)));
  return rows.map(({ secretCipher, ...r }) => ({ ...r, hasSecret: !!secretCipher }));
}

export async function createSync(ctx: Ctx, baseId: string, input: { kind: SyncKind; name: string; url?: string; airtableBaseId?: string; airtableTable?: string; token?: string; keyColumn?: string; intervalMinutes?: number | null; rest?: Omit<RestConfig, "url">; mapping?: SyncMapping; conflictPolicy?: "keep_local" | "source_wins" }) {
  requireRole(await baseAccess(ctx, baseId), "creator", "set up syncs");
  const config: Record<string, unknown> = { name: input.name?.trim() || "Synced table" };
  let secretCipher: string | null = null;
  if (input.kind === "csv_url") { await assertPublicUrl(input.url ?? ""); config.url = input.url; config.keyColumn = input.keyColumn?.trim() || null; }
  else if (input.kind === "airtable") {
    if (!/^app[A-Za-z0-9]{14}$/.test(input.airtableBaseId ?? "")) throw invalid("Airtable base IDs look like appXXXXXXXXXXXXXX.");
    if (!input.airtableTable?.trim()) throw invalid("Enter the Airtable table name or ID.");
    if (!input.token?.trim()) throw invalid("A read-only Airtable personal access token is required.");
    config.airtableBaseId = input.airtableBaseId; config.airtableTable = input.airtableTable.trim();
    secretCipher = encryptSecret(input.token.trim());
  } else if (input.kind === "rest_json") {
    const { validateOutboundUrl } = await import("../net/safe-fetch");
    try { validateOutboundUrl(input.url ?? ""); } catch (e) { throw invalid((e as Error).message); }
    const r = input.rest;
    if (!r?.keyPath?.trim()) throw invalid("Choose the field that uniquely identifies each record (key path).");
    if (r.authHeader && !/^[A-Za-z0-9-]{1,60}$/.test(r.authHeader)) throw invalid("The auth header name looks wrong.");
    if (r.authHeader && !input.token?.trim()) throw invalid("Enter the credential for the auth header.");
    config.rest = { url: input.url, recordsPath: r.recordsPath?.trim() || "", keyPath: r.keyPath.trim(), nextPath: r.nextPath?.trim() || "", pageParam: r.pageParam?.trim() || "", authHeader: r.authHeader?.trim() || "" };
    if (input.token?.trim()) secretCipher = encryptSecret(input.token.trim());
  } else throw invalid("Unknown sync type.");
  if (input.mapping?.length) {
    const m = input.mapping.filter((x) => x.source?.trim() && x.field?.trim()).slice(0, 200).map((x) => ({ source: x.source.trim(), field: x.field.trim().slice(0, 120) }));
    if (new Set(m.map((x) => x.field.toLowerCase())).size !== m.length) throw invalid("Each target field can be mapped once.");
    config.mapping = m;
  }
  config.conflictPolicy = input.conflictPolicy === "source_wins" ? "source_wins" : "keep_local";
  const interval = input.intervalMinutes && input.intervalMinutes >= 60 ? Math.min(input.intervalMinutes, 10080) : null;
  const [row] = await db.insert(syncSources).values({ orgId: ctx.orgId, baseId, kind: input.kind, config, secretCipher, intervalMinutes: interval, createdBy: ctx.userId }).returning();
  await audit(db, ctx, "create_sync", "sync_sources", row.id, { meta: { kind: input.kind, name: config.name } });
  return row;
}

export async function deleteSync(ctx: Ctx, id: string) {
  const [s] = await db.select().from(syncSources).where(and(eq(syncSources.id, id), eq(syncSources.orgId, ctx.orgId))).limit(1);
  if (!s) throw notFound();
  requireRole(await baseAccess(ctx, s.baseId), "creator", "remove syncs");
  await db.update(syncSources).set({ archivedAt: new Date(), secretCipher: null }).where(eq(syncSources.id, id));
  await audit(db, ctx, "delete_sync", "sync_sources", id, {});
}

const pick = (obj: unknown, path: string): unknown => !path ? obj : path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
const cellOf = (v: unknown): string => v === null || v === undefined ? "" : Array.isArray(v) ? v.map((x) => (x && typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v);

/** Authorised REST/JSON source: GET only, paginated (next URL or page number), max 50 pages / 20 MB. */
async function fetchRest(s: typeof syncSources.$inferSelect) {
  const c = (s.config as { rest: RestConfig; mapping?: SyncMapping }).rest;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (c.authHeader && s.secretCipher) headers[c.authHeader] = decryptSecret(s.secretCipher);
  const items: unknown[] = []; let url: string | null = c.url; let bytes = 0;
  for (let page = 1; url && page <= 50; page++) {
    const r = await fetcher(url, { headers, signal: AbortSignal.timeout(20_000) });
    if (r.status === 401 || r.status === 403) throw invalid(`The API refused the credential (HTTP ${r.status}).`);
    if (r.status === 429) throw invalid("The API rate limit was reached — the next run will continue.");
    if (!r.ok) throw invalid(`The API returned HTTP ${r.status}.`);
    const text = await r.text(); bytes += text.length; if (bytes > 20 * 1024 * 1024) throw invalid("REST sources are limited to 20 MB per run.");
    let j: unknown; try { j = JSON.parse(text); } catch { throw invalid("The API didn't return JSON."); }
    const list = pick(j, c.recordsPath ?? "");
    if (!Array.isArray(list)) throw invalid(`No list of records at “${c.recordsPath || "(top level)"}”.`);
    items.push(...list);
    if (c.nextPath) { const n = pick(j, c.nextPath); url = typeof n === "string" && n ? new URL(n, c.url).toString() : null; }
    else if (c.pageParam && list.length) { const u = new URL(c.url); u.searchParams.set(c.pageParam, String(page + 1)); url = u.toString(); }
    else url = null;
  }
  const mapping = (s.config as { mapping?: SyncMapping }).mapping;
  const header = mapping?.length ? mapping.map((m) => m.source) : [...new Set(items.flatMap((it) => (it && typeof it === "object" ? Object.entries(it as Record<string, unknown>).filter(([, v]) => v === null || typeof v !== "object" || Array.isArray(v)).map(([k]) => k) : [])))];
  return { header, rows: items.map((it) => ({ key: `rest:${cellOf(pick(it, c.keyPath))}`, cells: header.map((h) => cellOf(pick(it, h))) })).filter((r) => r.key !== "rest:") };
}

/** Fetch source rows as a header + string matrix plus a stable key per row. */
async function fetchSource(s: typeof syncSources.$inferSelect): Promise<{ header: string[]; rows: { key: string; cells: string[] }[] }> {
  if (s.kind === "rest_json") return fetchRest(s);
  const c = s.config as Record<string, string | null>;
  if (s.kind === "csv_url") {
    const u = await assertPublicUrl(c.url!);
    const r = await fetcher(u.toString(), { redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw invalid(`The CSV URL returned HTTP ${r.status}.`);
    const text = await r.text(); if (text.length > 20 * 1024 * 1024) throw invalid("CSV sources are limited to 20 MB.");
    const m = parseCsv(text); const header = m[0] ?? [];
    const ki = c.keyColumn ? header.findIndex((h) => h.trim().toLowerCase() === c.keyColumn!.toLowerCase()) : 0;
    if (ki < 0) throw invalid(`Key column “${c.keyColumn}” isn't in the CSV.`);
    return { header, rows: m.slice(1).filter((r2) => r2.some((x) => x.trim())).map((cells) => ({ key: `csv:${cells[ki]}`, cells })) };
  }
  const token = decryptSecret(s.secretCipher ?? "");
  const out: { id: string; fields: Record<string, unknown> }[] = []; let offset: string | undefined;
  for (let page = 0; page < 200; page++) {
    const url = `https://api.airtable.com/v0/${c.airtableBaseId}/${encodeURIComponent(c.airtableTable!)}?pageSize=100${offset ? `&offset=${offset}` : ""}`;
    const r = await fetcher(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    if (r.status === 401 || r.status === 403) throw invalid("Airtable rejected the token (check its scopes: data.records:read and base access).");
    if (r.status === 429) throw invalid("Airtable rate limit reached — the next run will continue.");
    if (!r.ok) throw invalid(`Airtable returned HTTP ${r.status}.`);
    const j = await r.json() as { records: { id: string; fields: Record<string, unknown> }[]; offset?: string };
    out.push(...j.records); offset = j.offset; if (!offset) break;
  }
  const header = [...new Set(out.flatMap((r) => Object.keys(r.fields)))];
  const str = (v: unknown): string => v === null || v === undefined ? "" : Array.isArray(v) ? v.map((x) => (x && typeof x === "object" ? String((x as { name?: string; filename?: string }).name ?? (x as { filename?: string }).filename ?? "") : String(x))).filter(Boolean).join(", ") : typeof v === "object" ? String((v as { name?: string }).name ?? JSON.stringify(v)) : String(v);
  return { header, rows: out.map((r) => ({ key: `at:${r.id}`, cells: header.map((h) => str(r.fields[h])) })) };
}

export async function runSync(ctx: Ctx, id: string) {
  const [s] = await db.select().from(syncSources).where(and(eq(syncSources.id, id), eq(syncSources.orgId, ctx.orgId), isNull(syncSources.archivedAt))).limit(1);
  if (!s) throw notFound();
  requireRole(await baseAccess(ctx, s.baseId), "creator", "run syncs");
  await db.update(syncSources).set({ status: "running" }).where(eq(syncSources.id, id));
  try {
    const src = await fetchSource(s);
    const stats = { fetched: src.rows.length, created: 0, updated: 0, unchanged: 0, skippedCells: 0, missingFromSource: 0, newFields: 0 };
    const mapping0 = (s.config as { mapping?: SyncMapping }).mapping;
    const targetName0 = (h: string) => (mapping0?.length ? mapping0.find((m) => m.source === h)?.field : h.trim()) ?? null;
    let tableId = s.tableId;
    if (!tableId) {
      // Create the table from the MAPPED field names (unmapped columns are not synced).
      const keep = src.header.map((h, i) => [i, targetName0(h)] as const).filter(([, n]) => !!n);
      const spec = inferTable(String((s.config as { name: string }).name), [keep.map(([, n]) => n!), ...src.rows.slice(0, 2000).map((r) => keep.map(([i]) => r.cells[i]))]);
      spec.records = [];
      const r = await createBaseFromSpec(ctx, { name: "sync", tables: [spec] }, { intoBaseId: s.baseId });
      tableId = Object.values(r.tableIds)[0];
      await db.update(syncSources).set({ tableId }).where(eq(syncSources.id, id));
    }
    let fields = (await db.select().from(baseFields).where(and(eq(baseFields.tableId, tableId), isNull(baseFields.archivedAt)))).map(asLite);
    // Field mapping: source column/path → target field name (identity when no mapping is configured).
    const mapping = (s.config as { mapping?: SyncMapping }).mapping;
    const targetName = (h: string) => (mapping?.length ? mapping.find((m) => m.source === h)?.field : h.trim()) ?? null;
    // New target fields become text fields.
    for (const h of src.header) { const n = targetName(h); if (n && !fields.some((f) => f.name.toLowerCase() === n.toLowerCase())) {
      await db.insert(baseFields).values({ orgId: ctx.orgId, tableId, name: n.slice(0, 120), type: "singleLineText", options: {}, sortOrder: 10_000 + stats.newFields, createdBy: ctx.userId }); stats.newFields++;
    } }
    if (stats.newFields) fields = (await db.select().from(baseFields).where(and(eq(baseFields.tableId, tableId), isNull(baseFields.archivedAt)))).map(asLite);
    const col = src.header.map((h) => { const n = targetName(h); return n ? fields.find((f) => f.name.toLowerCase() === n.toLowerCase() && !isComputed(f.type) && !["link", "user", "attachment", "button"].includes(f.type)) : undefined; });
    const policy = (s.config as { conflictPolicy?: string }).conflictPolicy === "source_wins" ? "source_wins" : "keep_local";
    const snaps = new Map((await db.select().from(syncState).where(eq(syncState.syncId, s.id))).map((x) => [x.sourceRef, x.values as Record<string, unknown>]));
    const conflicts: { key: string; field: string; local: unknown; source: unknown; kept: "local" | "source" }[] = [];
    // Extend select options with values seen in the source.
    for (const f of fields.filter((x) => x.type === "singleSelect" || x.type === "multipleSelects")) {
      const i = col.indexOf(f); if (i < 0) continue;
      const seen = new Set(src.rows.flatMap((r) => (f.type === "multipleSelects" ? r.cells[i].split(",") : [r.cells[i]]).map((x) => x.trim()).filter(Boolean)));
      const have = new Set((f.options.choices ?? []).map((c) => c.name));
      const add = [...seen].filter((n) => !have.has(n)).slice(0, 500);
      if (add.length) {
        const choices = [...(f.options.choices ?? []), ...add.map((name, k) => ({ id: newChoiceId(), name, color: COLORS[((f.options.choices?.length ?? 0) + k) % COLORS.length] }))];
        const options: FieldOptions = { ...f.options, choices };
        await db.update(baseFields).set({ options }).where(eq(baseFields.id, f.id)); f.options = options;
      }
    }
    const existing = await db.select({ id: baseRecords.id, ref: baseRecords.sourceRef, data: baseRecords.data }).from(baseRecords).where(and(eq(baseRecords.tableId, tableId), isNull(baseRecords.deletedAt)));
    const byRef = new Map(existing.filter((e) => e.ref).map((e) => [e.ref!, e]));
    const seenRefs = new Set<string>();
    for (const row of src.rows) {
      if (!row.key || seenRefs.has(row.key)) continue; seenRefs.add(row.key);
      const vals: Record<string, unknown> = {};
      row.cells.forEach((cell, i) => {
        const f = col[i]; if (!f) return;
        try { vals[f.id] = coerceValue(f, f.type === "multipleSelects" ? cell.split(",").map((x) => x.trim()).filter(Boolean) : cell); } catch { stats.skippedCells++; }
      });
      const cur = byRef.get(row.key);
      const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      if (!cur) {
        const [nid] = await createRecords(ctx, tableId, [vals], { origin: "import", skipPermission: true });
        await db.update(baseRecords).set({ sourceRef: row.key }).where(eq(baseRecords.id, nid)); stats.created++;
      } else {
        const snap = snaps.get(row.key);
        const diff: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(vals)) {
          if (same(cur.data[k], v)) continue;
          const localEdited = snap !== undefined && !same(cur.data[k], snap[k]);
          const sourceChanged = snap === undefined || !same(v, snap[k]);
          if (localEdited && sourceChanged) {
            const field = fields.find((f) => f.id === k)?.name ?? k;
            if (conflicts.length < 200) conflicts.push({ key: row.key, field, local: cur.data[k] ?? null, source: v ?? null, kept: policy === "source_wins" ? "source" : "local" });
            if (policy === "source_wins") diff[k] = v;
          } else if (sourceChanged) diff[k] = v;
          // local edit with an unchanged source: keep the local value
        }
        if (Object.keys(diff).length) { await updateRecord(ctx, cur.id, diff, { origin: "import" }); stats.updated++; } else stats.unchanged++;
      }
      await db.insert(syncState).values({ syncId: s.id, sourceRef: row.key, values: vals }).onConflictDoUpdate({ target: [syncState.syncId, syncState.sourceRef], set: { values: vals } });
    }
    const missing = [...byRef.keys()].filter((k) => !seenRefs.has(k));
    stats.missingFromSource = missing.length;
    const report = { ...stats, conflicts: conflicts.length, conflictPolicy: policy, conflictDetails: conflicts.slice(0, 50), missingKeys: missing.slice(0, 50) };
    await db.update(syncSources).set({ status: "ok", lastSyncedAt: new Date(), lastError: null, lastStats: report }).where(eq(syncSources.id, id));
    await audit(db, ctx, "run_sync", "sync_sources", id, { meta: { ...stats, conflicts: conflicts.length } });
    return { tableId, stats: report };
  } catch (err) {
    const msg = String((err as Error)?.message ?? err).slice(0, 500);
    await db.update(syncSources).set({ status: "error", lastError: msg }).where(eq(syncSources.id, id));
    throw err;
  }
}

/** Scheduled runs (cron): every sync whose interval has elapsed, as its creator. */
export async function runDueSyncs() {
  const { contextForUser } = await import("../auth/sessions");
  const due = await db.select().from(syncSources).where(and(isNull(syncSources.archivedAt)));
  const results: { id: string; ok: boolean }[] = [];
  for (const s of due.filter((x) => x.intervalMinutes && (!x.lastSyncedAt || Date.now() - x.lastSyncedAt.getTime() >= x.intervalMinutes * 60_000))) {
    const ctx = s.createdBy ? await contextForUser(s.createdBy, s.orgId) : null;
    if (!ctx) continue;
    try { await runSync(ctx, s.id); results.push({ id: s.id, ok: true }); } catch { results.push({ id: s.id, ok: false }); }
  }
  return results;
}
