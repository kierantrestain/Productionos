/** Airtable-compatible formula functions (pure unit tests). */
import { describe, expect, it } from "vitest";
import { evaluate, parse } from "@/lib/platform/formula";

const ev = (f: string, now = new Date("2026-06-15T12:00:00Z")) => evaluate(parse(f), () => null, now);
describe("Airtable-compatible functions", () => {
  it("numbers", () => {
    expect(ev("EVEN(3)")).toBe(4); expect(ev("ODD(2)")).toBe(3); expect(ev("LOG(100)")).toBe(2); expect(ev("ROUND(EXP(1), 2)")).toBe(2.72);
  });
  it("text and regex", () => {
    expect(ev('REGEX_EXTRACT("Order PO-1234 shipped", "PO-[0-9]+")')).toBe("PO-1234");
    expect(ev('REGEX_REPLACE("a-b-c", "-", "/")')).toBe("a/b/c");
    expect(ev('ENCODE_URL_COMPONENT("a b&c")')).toBe("a%20b%26c");
  });
  it("dates", () => {
    expect(ev('DATESTR(DATETIME_PARSE("15/06/2026", "DD/MM/YYYY"))')).toBe("2026-06-15");
    expect(ev('WORKDAY("2026-06-12", 1)')).toBe("2026-06-15"); // Friday + 1 working day = Monday
    expect(ev('TONOW("2026-06-10")')).toBe(5);
    expect(ev('WEEKNUM("2026-01-01")')).toBe(1);
    expect(ev('TIMESTR("2026-06-15T09:30:05Z")')).toBe("09:30:05");
  });
});
