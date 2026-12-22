import { describe, expect, it } from "vite-plus/test";

import { CASES } from "./cases.ts";
import { compare, outcome } from "./compare.ts";

/** The checker beside a search that skips nothing. Each `gap` is a known one, with its reason in cases.ts. */
describe("the checker beside an exhaustive search", () => {
  it.each(CASES.map((one) => [`${one.name}: ${one.gap?.is ?? "right"}`, one] as const))(
    "%s",
    (_, one) => {
      const compared = compare(one);
      const faults = compared.found.map((f) => `${f.law} ${f.at}`);
      expect(faults.toSorted()).toEqual([...one.faults].toSorted());
      expect(outcome(compared), "The checker changed: put its `gap` in cases.ts right").toBe(
        one.gap?.is ?? "right",
      );
      if (!one.gap) expect(compared.report.result).toBe(one.faults.length ? "failed" : "passed");
    },
  );
});
