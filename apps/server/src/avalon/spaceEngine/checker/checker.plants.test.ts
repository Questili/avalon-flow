import { describe, expect, it } from "@effect/vitest";

import { check, FULL, QUICK, type Law } from "../check.ts";
import { playExamples } from "../examples.ts";
import { compile, type Def } from "../lang.ts";
import { unnoticed } from "../mutate.ts";
import { load, PLANTS } from "../plants.ts";
import { changesBetween } from "./changes.ts";

const fixture = (name: string) => load(`fixtures/${name}.json`);

type Catcher =
  /** The definition doesn't make sense. */
  | "types"
  /** An example the author already wrote comes out differently. */
  | "example"
  /** The author is asked for an example that would settle it. */
  | "asked"
  /** The owner reads it on the card before going live. */
  | "notice"
  /** Named by comparing with the live version. */
  | "changes"
  | Law;

/** Every planted mistake and what has to catch it. A law comes before an example, since it holds for any Space. */
const CAUGHT: Record<string, Catcher> = {
  T1: "finish",
  T2: "finish",
  T3: "example",
  T4: "notice",
  T5: "version",
  T6: "example",
  T7: "types",
  I1: "posted",
  I2: "example",
  I3: "finish",
  I4: "alike",
  I5: "types",
  I6: "notice",
  I7: "finish",
  I8: "forward",
  I9: "example",
  I10: "example",
  C1: "forward",
  C2: "example",
  C3: "posted",
  C4: "asked",
  C5: "alike",
  C6: "notice",
  C7: "dead",
  C8: "example",
  C9: "version",
  S1: "example",
  S3: "period",
  S4: "finish",
  S5: "notice",
  S6: "alike",
  S7: "dead",
  S8: "finish",
  A1: "finish",
  A2: "posted",
  A3: "example",
  A4: "example",
  A5: "notice",
  A6: "alike",
  A7: "holder",
  A8: "version",
  R1: "posted",
  R2: "finish",
  R3: "finish",
  R4: "example",
  R5: "notice",
  R6: "alike",
  R7: "types",
  R8: "version",
  R9: "example",
  K1: "posted",
  K2: "finish",
  K3: "finish",
  K4: "alike",
  K5: "period",
  K6: "notice",
  K7: "example",
  K8: "example",
  K9: "version",
};
/** Mistakes nothing here refuses, and why. */
const MISSED: Record<string, string> = {
  S2: "Money given back in a later month changes the month it was taken in. Some books want exactly that, so the full check says it on the card and refuses nothing.",
};

const SMALL = QUICK;
const WIDE = { ...FULL, states: 60_000 };

function isCaught(by: Catcher, good: Def, planted: Def, live: boolean): boolean {
  const { c, problems } = compile(planted);
  if (by === "types" || problems.length) return by === "types" && problems.length > 0;
  if (by === "example") return playExamples(c).length > 0;
  if (by === "changes") return changesBetween(compile(good).c, c).problems.length > 0;
  if (by === "asked") {
    const looked = check(planted, { limits: SMALL });
    return (
      playExamples(c).length === 0 &&
      unnoticed(planted, looked.reached, looked.refused).found.length > 0
    );
  }
  if (by === "notice") {
    const before = new Set(check(good, { limits: SMALL }).notices);
    return check(planted, { limits: SMALL }).notices.some((say) => !before.has(say));
  }
  const before = live ? { before: good } : {};
  return [SMALL, WIDE].some((limits) =>
    check(planted, { limits, ...before }).found.some((f) => f.law === by),
  );
}

describe("a planted mistake", () => {
  const all = Object.entries(PLANTS).flatMap(([name, plants]) =>
    plants.map((plant) => ({ name, plant })),
  );

  it("has a catcher or a reason in the table", () => {
    expect(all.map((x) => x.plant.id).toSorted()).toEqual(
      [...Object.keys(CAUGHT), ...Object.keys(MISSED)].toSorted(),
    );
  });

  it.each(
    all
      .filter((x) => CAUGHT[x.plant.id])
      .map((x) => [x.plant.id, x.name, CAUGHT[x.plant.id]!, x.plant] as const),
  )("%s in %s is caught by %s", (_, name, by, plant) => {
    const planted = fixture(name);
    plant.edit(planted);
    expect(isCaught(by, fixture(name), planted, plant.live === true)).toBe(true);
  });
});
