/** App expressions, variables, visibility and theme sanitising (pure functions shared by runtime and builder). */
import { describe, expect, it } from "vitest";
import { isVisible, renderTemplate, sanitizeTheme, sanitizeVariables, themeStyle, variableValues } from "@/lib/apps/expressions";
import { validateAppConfig, type AppConfig } from "@/lib/apps/types";

describe("expressions", () => {
  const env = { fields: [{ id: "f1", name: "Amount" }, { id: "f2", name: "Client" }], values: { f1: 100, f2: "Acme" }, vars: { region: "eu", qty: "3" }, user: "Sam", now: new Date("2031-01-02T10:00:00Z") };
  it("evaluates fields, variables, user and today with the formula language", () => {
    expect(renderTemplate("Gross {{ {Amount} * 1.2 }} for {{ UPPER({Client}) }}", env)).toBe("Gross 120 for ACME");
    expect(renderTemplate("Region {{ UPPER({$region}) }} × {{ {$qty} * 2 }}", env)).toBe("Region EU × 6");
    expect(renderTemplate("Hi {{ {$user} }}, today is {{ {$today} }}", env)).toBe("Hi Sam, today is 2031-01-02");
    expect(renderTemplate("No braces", env)).toBe("No braces");
  });
  it("never throws: bad expressions and unknown fields render #ERROR", () => {
    expect(renderTemplate("{{ {Secret} }}", env)).toBe("#ERROR");
    expect(renderTemplate("{{ ((( }}", env)).toBe("#ERROR");
  });
});

describe("variables and visibility", () => {
  it("URL values override defaults; unknown params are ignored", () => {
    const vars = sanitizeVariables([{ name: "region", default: "uk" }, { name: "bad name" }, { name: "region" }]);
    expect(vars).toEqual([{ name: "region", default: "uk", label: undefined }]);
    expect(variableValues(vars, { v_region: "eu", v_other: "x" })).toEqual({ region: "eu" });
    expect(variableValues(vars, {})).toEqual({ region: "uk" });
    expect(isVisible({ variable: "region", op: "is", value: "eu" }, { region: "eu" })).toBe(true);
    expect(isVisible({ variable: "region", op: "isNot", value: "eu" }, { region: "eu" })).toBe(false);
    expect(isVisible({ variable: "region", op: "isEmpty" }, { region: "" })).toBe(true);
  });
});

describe("theme", () => {
  it("keeps only safe values and maps them to CSS variables", () => {
    expect(sanitizeTheme({ accent: "red;background:url(x)", logoUrl: "javascript:alert(1)", font: "comic", radius: "pill", density: "compact" })).toEqual({ radius: "pill", density: "compact" });
    const t = sanitizeTheme({ accent: "#112233", logoUrl: "https://cdn.example.test/logo.svg", font: "serif" })!;
    expect(themeStyle(t)).toMatchObject({ "--color-accent": "#112233", fontFamily: expect.stringContaining("Georgia") });
    const cfg = validateAppConfig({ pages: [{ id: "p", title: "Home", slug: "home", kind: "dashboard", components: [] }], theme: { accent: "nope" }, variables: [{ name: "ok" }] } as unknown as AppConfig);
    expect(cfg.theme).toBeUndefined(); expect(cfg.variables).toEqual([{ name: "ok", default: undefined, label: undefined }]);
  });
});
