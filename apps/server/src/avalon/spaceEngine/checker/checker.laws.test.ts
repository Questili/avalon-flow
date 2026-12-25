import { describe, expect, it } from "@effect/vitest";

import { check, FULL, QUICK, type Fault, type Law } from "../check.ts";
import { load } from "../plants.ts";

const fixture = (name: string) => load(`fixtures/${name}.json`);
const SMALL = QUICK;
const WIDE = { ...FULL, states: 60_000 };

describe("a law (engine faults)", () => {
  const lawFixtures = ["tasks", "invoices", "clinic", "shop"] as const;
  // Try the fixture that exercises each law first so we skip checking unrelated fixtures.
  const faults: ReadonlyArray<readonly [Law, Fault, (typeof lawFixtures)[number]]> = [
    ["paging", "total of the page", "invoices"],
    ["period", "both ends of a period", "invoices"],
    ["alike", "alike accepted", "invoices"],
    ["alike", "alike refused", "invoices"],
  ];
  it.each(faults)('"%s" notices an engine with "%s"', (law, fault, first) => {
    const ordered = [first, ...lawFixtures.filter((name) => name !== first)];
    const noticed = [SMALL, WIDE].some((limits) =>
      ordered.some((name) =>
        check(fixture(name), { limits, faults: [fault] }).found.some((f) => f.law === law),
      ),
    );
    expect(noticed).toBe(true);
  });
});
