/**
 * App theming, variables and expressions — shared by the runtime and the builder preview.
 *
 *  - Theme: accent colour, logo, typography, density and corner radius → CSS custom properties.
 *  - Variables: app-level named values with defaults; buttons set them (dynamic component state). The
 *    current values live in the URL (`?v_<name>=…`), so state survives refresh and can be shared.
 *  - Expressions: `{{ … }}` inside headings/text, written in the formula language. They can use
 *    {Field} of the current record (detail pages), {$variable}, {$user} and {$today}. Evaluated on the
 *    server with the viewer's own field visibility; errors render as "#ERROR", never crash the page.
 *  - Conditional visibility: show a component only when a variable matches.
 */
import { evaluate, parse, toStored } from "@/lib/platform/formula";

export type AppTheme = { accent?: string; logoUrl?: string; font?: "system" | "serif" | "mono" | "rounded"; density?: "comfortable" | "compact"; radius?: "sharp" | "rounded" | "pill" };
export type AppVariable = { name: string; default?: string; label?: string };
export type VisibleWhen = { variable: string; op: "is" | "isNot" | "isEmpty" | "isNotEmpty"; value?: string };

const FONTS: Record<NonNullable<AppTheme["font"]>, string> = {
  system: "inherit", serif: "Georgia, 'Times New Roman', serif", mono: "ui-monospace, SFMono-Regular, Menlo, monospace", rounded: "ui-rounded, 'SF Pro Rounded', system-ui, sans-serif",
};
const RADII: Record<NonNullable<AppTheme["radius"]>, string> = { sharp: "2px", rounded: "10px", pill: "18px" };

export function sanitizeTheme(t: unknown): AppTheme | undefined {
  if (!t || typeof t !== "object") return undefined;
  const x = t as AppTheme; const out: AppTheme = {};
  if (typeof x.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(x.accent)) out.accent = x.accent;
  if (typeof x.logoUrl === "string" && /^https:\/\/[^\s"'<>]{4,500}$/.test(x.logoUrl)) out.logoUrl = x.logoUrl;
  if (x.font && x.font in FONTS) out.font = x.font;
  if (x.density === "compact" || x.density === "comfortable") out.density = x.density;
  if (x.radius && x.radius in RADII) out.radius = x.radius;
  return Object.keys(out).length ? out : undefined;
}

export function sanitizeVariables(v: unknown): AppVariable[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  const out = v.filter((x) => x && typeof x.name === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,30}$/.test(x.name) && !seen.has(x.name) && !!seen.add(x.name))
    .slice(0, 20).map((x) => ({ name: x.name, default: x.default === undefined ? undefined : String(x.default).slice(0, 200), label: x.label ? String(x.label).slice(0, 60) : undefined }));
  return out.length ? out : undefined;
}

/** CSS custom properties for a theme (applied on the app root). */
export function themeStyle(t?: AppTheme): Record<string, string> {
  if (!t) return {};
  const s: Record<string, string> = {};
  if (t.accent) { s["--color-accent"] = t.accent; s["--ap-accent"] = t.accent; }
  if (t.font) s.fontFamily = FONTS[t.font];
  if (t.radius) s["--ap-radius"] = RADII[t.radius];
  if (t.density === "compact") s["--ap-gap"] = "8px";
  return s;
}

/** Current variable values: URL params (`v_<name>`) override defaults; unknown params are ignored. */
export function variableValues(vars: AppVariable[] | undefined, params: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of vars ?? []) {
    const p = params[`v_${v.name}`];
    out[v.name] = (typeof p === "string" ? p : v.default ?? "").slice(0, 200);
  }
  return out;
}

export function isVisible(w: VisibleWhen | undefined, vars: Record<string, string>) {
  if (!w) return true;
  const v = vars[w.variable] ?? "";
  if (w.op === "isEmpty") return v === "";
  if (w.op === "isNotEmpty") return v !== "";
  if (w.op === "isNot") return v !== (w.value ?? "");
  return v === (w.value ?? "");
}

type Field = { id: string; name: string };
/** Evaluate `{{ formula }}` segments of a template. */
export function renderTemplate(tpl: string | undefined, env: { fields?: Field[]; values?: Record<string, unknown>; vars: Record<string, string>; user?: string; now?: Date }): string | undefined {
  if (!tpl || !tpl.includes("{{")) return tpl;
  const pseudo: Field[] = [...Object.keys(env.vars).map((n) => ({ id: `var:${n}`, name: `$${n}` })), { id: "var:$user", name: "$user" }, { id: "var:$today", name: "$today" }];
  const fields = [...(env.fields ?? []), ...pseudo];
  return tpl.replace(/\{\{([\s\S]{1,500}?)\}\}/g, (_m, expr: string) => {
    try {
      const ast = parse(toStored(expr.trim(), fields));
      const v = evaluate(ast, (id) => {
        if (id === "var:$user") return (env.user ?? "") as never;
        if (id === "var:$today") return (env.now ?? new Date()).toISOString().slice(0, 10) as never;
        if (id.startsWith("var:")) { const raw = env.vars[id.slice(4)] ?? ""; return (raw !== "" && !isNaN(Number(raw)) ? Number(raw) : raw) as never; }
        return (env.values?.[id] ?? null) as never;
      }, env.now ?? new Date());
      if (v === null || v === undefined) return "";
      if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2);
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      return String(v);
    } catch { return "#ERROR"; }
  });
}
