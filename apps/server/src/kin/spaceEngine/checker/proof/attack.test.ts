import { describe, expect, it } from "vite-plus/test";

import { ATTACK_CASES } from "./attackCases.ts";
import { compare, outcome } from "./compare.ts";

/** Real faults found by exhaustive reference search that fullCheck currently passes. */
describe("checker attacks beside an exhaustive search", () => {
  it.each(ATTACK_CASES.map((one) => [`${one.name}: ${one.gap?.is ?? "right"}`, one] as const))(
    "%s",
    (_, one) => {
      const compared = compare(one);
      const faults = compared.found.map((f) => `${f.law} ${f.at}`);
      expect(faults.toSorted()).toEqual([...one.faults].toSorted());
      expect(outcome(compared), "The checker changed: update its `gap` in attackCases.ts").toBe(
        one.gap?.is ?? "right",
      );
      if (one.gap?.is === "missed") {
        expect(compared.report.result).toBe("passed");
        expect(compared.report.problems).toEqual([]);
      }
    },
  );
});
