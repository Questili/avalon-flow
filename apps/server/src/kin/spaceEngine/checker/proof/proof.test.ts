import { describe, expect, it } from "vite-plus/test";

import { CASES } from "./cases.ts";
import { compare } from "./compare.ts";

/** The checker beside a search that skips nothing. A gap is a known one, with its reason in cases.ts. */
describe("the checker beside an exhaustive search", () => {
  it.each(CASES.map((one) => [one.name, one] as const))("%s", (_, one) => {
    const { found, falseAlarms, report } = compare(one);
    expect(found.map((f) => `${f.law} ${f.at}`).toSorted()).toEqual([...one.faults].toSorted());
    const isMissed = found.some((f) => f.verdict === "missed");
    const seen = isMissed ? "missed" : falseAlarms.length ? "false alarm" : undefined;
    expect(seen, "A gap in cases.ts no longer matches what the checker does").toBe(one.gap?.is);
    if (!seen) expect(report.result).toBe(one.faults.length ? "failed" : "passed");
  });
});
