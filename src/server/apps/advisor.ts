/**
 * System advisor — deterministic suggestions for a base (no AI needed, so it works on every installation):
 * missing relationships (text fields whose values name records of another table), dates/numbers stored as
 * text, near-duplicate select options, isolated tables, link fields without reverse summaries, and likely
 * duplicate records. Each suggestion explains the evidence and, where safe, offers a one-click fix that runs
 * through the normal permission-checked services (schema changes are previewed and reversible).
 */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { baseTables } from "@/db/schema";
import type { Ctx } from "../auth/context";
import { invalid, notFound } from "../errors";
import { baseAccess, requireRole } from "../platform/access";
import { runView } from "../platform/query";
import { loadBaseStructure } from "../platform/schema";

export type Suggestion = {
  id: string; kind: "missing_relationship" | "text_dates" | "text_numbers" | "similar_choices" | "isolated_table" | "duplicates";
  severity: "high" | "medium" | "low"; title: string; detail: string; evidence: string[];
  fix?: { kind: "link_by_name"; tableId: string; fieldId: string; targetTableId: string } | { kind: "merge_choices"; fieldId: string; keep: string; merge: string[] };
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const singular = (s: string) => norm(s).replace(/ies$/, "y").replace(/s$/, "");
function lev(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

export async function adviseBase(ctx: Ctx, baseId: string): Promise<Suggestion[]> {
  const access = await baseAccess(ctx, baseId);
  const st = await loadBaseStructure(ctx, baseId);
  const out: Suggestion[] = [];
  const data = new Map<string, Awaited<ReturnType<typeof runView>>>();
  for (const t of st.tables) data.set(t.id, await runView(ctx, access.role, t.id, {}, { limit: 2000 }));
  const titles = new Map(st.tables.map((t) => {
    const r = data.get(t.id)!; const p = r.fields.find((f) => f.id === t.primaryFieldId);
    return [t.id, new Set(r.rows.map((row) => norm(String(p ? row.values[p.id] ?? "" : ""))).filter(Boolean))];
  }));
  for (const t of st.tables) {
    const r = data.get(t.id)!;
    const fields = st.fields.filter((f) => f.tableId === t.id);
    for (const f of fields.filter((x) => x.type === "singleLineText" && x.id !== t.primaryFieldId)) {
      const vals = r.rows.map((row) => norm(String(row.values[f.id] ?? ""))).filter(Boolean);
      if (vals.length < 2) continue;
      // Missing relationship: the field is named after another table and its values match that table's records.
      for (const other of st.tables.filter((o) => o.id !== t.id)) {
        const named = singular(f.name) === singular(other.name) || norm(f.name).includes(singular(other.name));
        const known = titles.get(other.id)!;
        const hits = vals.filter((v) => known.has(v)).length;
        if ((named && hits / vals.length >= 0.5) || hits / vals.length >= 0.8) {
          out.push({ id: `rel:${f.id}:${other.id}`, kind: "missing_relationship", severity: "high", title: `Link ${t.name} → ${other.name} instead of typing “${f.name}”`,
            detail: `${hits} of ${vals.length} values in “${f.name}” match ${other.name} records. A link keeps them consistent, enables lookups and rollups, and shows related records.`,
            evidence: [...new Set(vals.filter((v) => known.has(v)))].slice(0, 5), fix: { kind: "link_by_name", tableId: t.id, fieldId: f.id, targetTableId: other.id } });
          break;
        }
      }
      // Dates or numbers stored as text.
      const dateLike = vals.filter((v) => /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(v)).length;
      const numLike = vals.filter((v) => /^[£$€]?-?\d[\d,]*(\.\d+)?$/.test(v)).length;
      if (dateLike / vals.length >= 0.8) out.push({ id: `date:${f.id}`, kind: "text_dates", severity: "medium", title: `“${f.name}” in ${t.name} holds dates as text`, detail: "Change it to a date field so it can be filtered by range, shown on calendars and used in date formulas. The type change preview shows which values convert.", evidence: vals.slice(0, 3) });
      else if (numLike / vals.length >= 0.8) out.push({ id: `num:${f.id}`, kind: "text_numbers", severity: "medium", title: `“${f.name}” in ${t.name} holds numbers as text`, detail: "Change it to a number or currency field so it can be summed, averaged and rolled up.", evidence: vals.slice(0, 3) });
    }
    // Near-duplicate select options (“In progress” vs “In Progress ”, “Cancelled” vs “Canceled”).
    for (const f of fields.filter((x) => x.type === "singleSelect" || x.type === "multipleSelects")) {
      const ch = (f.options as { choices?: { id: string; name: string }[] }).choices ?? [];
      for (let i = 0; i < ch.length; i++) for (let j = i + 1; j < ch.length; j++) {
        const a = norm(ch[i].name), b = norm(ch[j].name);
        if (a === b || (Math.min(a.length, b.length) > 4 && lev(a, b) <= 1)) out.push({ id: `choice:${f.id}:${ch[i].id}:${ch[j].id}`, kind: "similar_choices", severity: "low", title: `“${ch[i].name}” and “${ch[j].name}” look like the same option in “${f.name}”`, detail: "Merging them keeps filters, groups and charts accurate.", evidence: [ch[i].name, ch[j].name], fix: { kind: "merge_choices", fieldId: f.id, keep: ch[i].id, merge: [ch[j].id] } });
      }
    }
    // Isolated tables (no relationships) in a multi-table base.
    if (st.tables.length > 1 && !fields.some((f) => f.type === "link") && r.rows.length > 0) out.push({ id: `iso:${t.id}`, kind: "isolated_table", severity: "low", title: `${t.name} isn't connected to anything`, detail: "Most operational data relates to something else (a customer, a project, a site). Connect it in Relationships if it should be.", evidence: [] });
    // Likely duplicate records by primary value.
    const p = r.fields.find((f) => f.id === t.primaryFieldId);
    if (p) {
      const seen = new Map<string, number>();
      for (const row of r.rows) { const k = norm(String(row.values[p.id] ?? "")); if (k) seen.set(k, (seen.get(k) ?? 0) + 1); }
      const dups = [...seen.entries()].filter(([, n]) => n > 1);
      if (dups.length) out.push({ id: `dup:${t.id}`, kind: "duplicates", severity: "medium", title: `${dups.length} name${dups.length === 1 ? "" : "s"} appear more than once in ${t.name}`, detail: "Use “Find duplicates…” in the table menu to review and merge them safely.", evidence: dups.slice(0, 5).map(([k, n]) => `${k} ×${n}`) });
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Apply a suggestion's fix (creator access; every write goes through the normal services). */
export async function applySuggestion(ctx: Ctx, baseId: string, suggestionId: string) {
  requireRole(await baseAccess(ctx, baseId), "creator", "change the base structure");
  const s = (await adviseBase(ctx, baseId)).find((x) => x.id === suggestionId);
  if (!s?.fix) throw notFound("That suggestion no longer applies.");
  if (s.fix.kind === "link_by_name") {
    const { createField, loadBaseStructure: lbs } = await import("../platform/schema");
    const { updateRecord } = await import("../platform/records");
    const fx = s.fix;
    const [src] = await db.select().from(baseTables).where(and(eq(baseTables.id, fx.tableId), isNull(baseTables.archivedAt))).limit(1);
    const [tgt] = await db.select().from(baseTables).where(and(eq(baseTables.id, fx.targetTableId), isNull(baseTables.archivedAt))).limit(1);
    if (!src || !tgt || src.baseId !== baseId || tgt.baseId !== baseId) throw invalid("Those tables aren't in this base.");
    const st = await lbs(ctx, baseId);
    const textField = st.fields.find((f) => f.id === fx.fieldId)!;
    const link = await createField(ctx, fx.tableId, { name: `${textField.name} (linked)`, type: "link", options: { linkedTableId: fx.targetTableId } });
    const access = await baseAccess(ctx, baseId);
    const targets = await runView(ctx, access.role, fx.targetTableId, {}, { limit: 5000 });
    const p = targets.fields.find((f) => f.id === tgt.primaryFieldId);
    const byName = new Map(targets.rows.map((r) => [norm(String(p ? r.values[p.id] ?? "" : "")), r.id]));
    const rows = await runView(ctx, access.role, fx.tableId, {}, { limit: 5000 });
    let linked = 0, unmatched = 0;
    for (const r of rows.rows) {
      const v = norm(String(r.values[fx.fieldId] ?? "")); if (!v) continue;
      const id = byName.get(v);
      if (id) { await updateRecord(ctx, r.id, { [link.id]: [id] }); linked++; } else unmatched++;
    }
    return { message: `Added “${link.name}” and linked ${linked} record${linked === 1 ? "" : "s"}${unmatched ? `; ${unmatched} value${unmatched === 1 ? "" : "s"} didn't match and were left as text` : ""}. The original text field is kept — delete it when you're happy.` };
  }
  if (s.fix.kind === "merge_choices") {
    const fx = s.fix;
    const { loadBaseStructure: lbs, updateField } = await import("../platform/schema");
    const { updateRecord } = await import("../platform/records");
    const st = await lbs(ctx, baseId);
    const f = st.fields.find((x) => x.id === fx.fieldId)!;
    const access = await baseAccess(ctx, baseId);
    const rows = await runView(ctx, access.role, f.tableId, {}, { limit: 10000 });
    let moved = 0;
    for (const r of rows.rows) {
      const v = r.values[f.id];
      if (f.type === "singleSelect" && fx.merge.includes(String(v))) { await updateRecord(ctx, r.id, { [f.id]: fx.keep }); moved++; }
      if (f.type === "multipleSelects" && Array.isArray(v) && v.some((x) => fx.merge.includes(String(x)))) { await updateRecord(ctx, r.id, { [f.id]: [...new Set((v as string[]).map((x) => (fx.merge.includes(x) ? fx.keep : x)))] }); moved++; }
    }
    const choices = ((f.options as { choices?: { id: string }[] }).choices ?? []).filter((c) => !fx.merge.includes(c.id));
    await updateField(ctx, f.id, { options: { ...f.options, choices } as never });
    return { message: `Merged the options and updated ${moved} record${moved === 1 ? "" : "s"}.` };
  }
  throw invalid("Unknown fix.");
}
