import type { KinEngineCheckProgress } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vite-plus/test";

import { check, FULL, QUICK, sample, type Fault, type Law } from "../check.ts";
import { playExamples } from "../examples.ts";
import { compile, type Def } from "../lang.ts";
import { unnoticed } from "../mutate.ts";
import { parity } from "../parity.ts";
import { load, PLANTS } from "../plants.ts";
import type { CheckAsk } from "../types.ts";
import { changesBetween } from "./changes.ts";
import { fullCheck } from "./full.ts";
import { CHECKER_LIMITS, checkSpaces, type CheckerLimits } from "./process.ts";

const FIXTURES = ["tasks", "invoices", "clinic", "shop", "admissions", "rental", "coaching"];
const fixture = (name: string) => load(`fixtures/${name}.json`);
const askAbout = (name: string, def: Def, depth: CheckAsk["depth"]): CheckAsk => ({
  sources: [{ space: name, version: 1, body: JSON.stringify(def) }],
  before: [],
  depth,
});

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
  K3: "forward",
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

const SMALL = { ...QUICK, ms: 10_000 };
const WIDE = { ...FULL, states: 20_000, ms: 120_000 };

function isCaught(by: Catcher, good: Def, planted: Def, live: boolean): boolean {
  const { c, problems } = compile(planted);
  if (by === "types" || problems.length) return by === "types" && problems.length > 0;
  if (by === "example") return playExamples(c).length > 0;
  if (by === "changes") return changesBetween(compile(good).c, c).problems.length > 0;
  if (by === "asked") {
    const looked = check(planted, { limits: SMALL });
    return playExamples(c).length === 0 && unnoticed(planted, looked.reached, looked.refused).found.length > 0;
  }
  if (by === "notice") {
    const before = new Set(check(good, { limits: SMALL }).notices);
    return check(planted, { limits: SMALL }).notices.some((say) => !before.has(say));
  }
  const before = live ? { before: good } : {};
  return [SMALL, WIDE].some((limits) => check(planted, { limits, ...before }).found.some((f) => f.law === by));
}

describe("a planted mistake", () => {
  const all = Object.entries(PLANTS).flatMap(([name, plants]) => plants.map((plant) => ({ name, plant })));

  it("has a catcher or a reason in the table", () => {
    expect(all.map((x) => x.plant.id).toSorted()).toEqual(
      [...Object.keys(CAUGHT), ...Object.keys(MISSED)].toSorted(),
    );
  });

  for (const { name, plant } of all) {
    const by = CAUGHT[plant.id];
    if (!by) continue;
    it(`${plant.id} in ${name} is caught by ${by}`, { timeout: 300_000 }, () => {
      const planted = fixture(name);
      plant.edit(planted);
      expect(isCaught(by, fixture(name), planted, plant.live === true)).toBe(true);
    });
  }
});

describe("a correct Space", () => {
  for (const name of FIXTURES)
    it(`${name} has no problems`, { timeout: 300_000 }, () => {
      const def = fixture(name);
      expect(compile(def).problems).toEqual([]);
      expect(playExamples(compile(def).c)).toEqual([]);
      expect(check(def, { limits: SMALL }).found).toEqual([]);
      const reworded = fixture(name);
      const [first] = Object.values(reworded.kinds);
      first!.fields = { ...first!.fields, remark: { type: "text" } };
      expect(check(reworded, { limits: SMALL, before: def }).found).toEqual([]);
    });

  it("passes a full check", { timeout: 300_000 }, () => {
    const report = fullCheck(askAbout("tasks", fixture("tasks"), "full"), { workMs: 240_000 });
    expect(report).toMatchObject({ result: "passed", problems: [] });
  });
});

describe("a law", () => {
  const faults: ReadonlyArray<readonly [Law, Fault]> = [
    ["paging", "total of the page"],
    ["period", "both ends of a period"],
    ["alike", "alike accepted"],
    ["alike", "alike refused"],
    ["hidden", "hidden counted"],
    ["told", "hidden told"],
  ];
  for (const [law, fault] of faults)
    it(`"${law}" notices an engine with "${fault}"`, { timeout: 300_000 }, () => {
      const noticed = [SMALL, WIDE].some((limits) =>
        ["tasks", "invoices", "clinic"].some((name) =>
          check(fixture(name), { limits, faults: [fault] }).found.some((f) => f.law === law),
        ),
      );
      expect(noticed).toBe(true);
    });

  it("about the database notices a question that counts wrongly", { timeout: 300_000 }, () => {
    const { c } = compile(fixture("tasks"));
    const states = sample(check(fixture("tasks"), { limits: SMALL }).reached, 200).map((x) => x.s);
    expect(parity(c, states).differ).toBeUndefined();
    const twist = (text: string) => text.replaceAll("COUNT(*)", "(COUNT(*) + 1)");
    expect(parity(c, states, { twist }).differ).toBeDefined();
  });
});

describe("the checker's own process", () => {
  const run = (ask: CheckAsk, limits?: Partial<CheckerLimits>) =>
    Effect.runPromise(
      checkSpaces(ask, { ...CHECKER_LIMITS[ask.depth], ...limits }).pipe(
        Stream.runCollect,
        Effect.map((items): ReadonlyArray<KinEngineCheckProgress> => [...items]),
      ),
    );
  const last = (items: ReadonlyArray<KinEngineCheckProgress>) => {
    const item = items.at(-1);
    return item?._tag === "finished" ? item.report : undefined;
  };

  it("streams its steps and ends with a passed report", { timeout: 120_000 }, async () => {
    const items = await run(askAbout("tasks", fixture("tasks"), "full"));
    expect(items.filter((x) => x._tag === "working").length).toBeGreaterThan(3);
    expect(last(items)).toMatchObject({ result: "passed", problems: [] });
  });

  const stops: ReadonlyArray<readonly [string, Partial<CheckerLimits>]> = [
    ["killed for time", { timeoutMs: 1_500 }],
    ["killed for memory", { residentMb: 1 }],
    ["crashed", { heapMb: 24 }],
  ];
  for (const [how, limits] of stops)
    it(`is unfinished when ${how}`, { timeout: 120_000 }, async () => {
      const report = last(await run(askAbout("invoices", fixture("invoices"), "full"), limits));
      expect(report?.result).toBe("unfinished");
      expect(report?.unchecked).toHaveLength(1);
    });
});
