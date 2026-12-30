import type { AvalonEngineCheckProgress } from "@t3tools/contracts/avalonEngine";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { patchBody, type BodyPatch } from "../build/body.ts";
import type { Def } from "../lang.ts";
import { load, PLANTS } from "../plants.ts";
import { starterQuestions } from "../starters/questions.ts";
import type { CheckAsk, Source } from "../types.ts";
import { behaviourOf } from "./behaviour.ts";
import { checkOnce } from "./full.ts";
import { sqlPasses } from "./keptPasses.ts";
import { ofThisSearch, shippedPasses } from "./passes.ts";
import { CASES } from "./proof/cases.ts";
import { spacesOf } from "./proof/compare.ts";
import { checkSpaces, type KeptPasses } from "./process.ts";
import { readCompany } from "./read.ts";

const RUN =
  "Run: node apps/server/src/avalon/spaceEngine/starters/makePasses.ts, then vp run check --fix on passes.json";
const sourceOf = (def: Def): Source => ({
  space: def.space,
  version: 1,
  body: JSON.stringify(def),
});
const keyOf = (...sources: ReadonlyArray<Source>) => {
  const problems: Parameters<typeof readCompany>[1] = [];
  const read = readCompany(sources, problems);
  expect(problems).toEqual([]);
  return behaviourOf(read!);
};
const patched = (sources: ReadonlyArray<Source>, space: string, patch: BodyPatch) =>
  sources.map((one) => {
    if (one.space !== space) return one;
    const { body, problems } = patchBody(one.body, patch);
    expect(problems).toEqual([]);
    return { ...one, body };
  });
const core = starterQuestions()[0]!.ask.sources;
/** What is known without a search: the report, or nothing when only a search can say. */
const known = (sources: ReadonlyArray<Source>, before: ReadonlyArray<Source> = []) =>
  checkOnce({ sources, before, depth: "full" }, { known: shippedPasses(), searches: false }).report;

describe("a pass that ships", () => {
  it("is there for every company of ready-made Spaces, by the search as it is now", () => {
    const shipped = ofThisSearch(shippedPasses());
    expect(shipped.length, `The search changed. ${RUN}`).toBeGreaterThan(0);
    const asked = starterQuestions().map(({ name, ask }) => ({
      name,
      key: checkOnce(ask, { known: [], searches: false }).key,
    }));
    const has = new Set(shipped.map((pass) => pass.key));
    const missing = asked.filter(({ key }) => key === undefined || !has.has(key));
    expect(
      missing.map((one) => one.name),
      `A ready-made Space changed. ${RUN}`,
    ).toEqual([]);
    expect(has.size, RUN).toBe(asked.length);
  });

  it("still answers when only words, an icon or how invoices are numbered change", () => {
    const changed = patched(core, "invoices", {
      set: {
        name: "Billing",
        icon: "money",
        "kinds.invoices.fields.number.pattern": "NL/{company_year}/{000}",
        "kinds.invoices.fields.number.words": "Reference",
      },
    });
    expect(known(changed)?.result).toBe("passed");
    // The numbers an example names are part of what is always looked at.
    const wrong = changed.map((one) => ({
      ...one,
      body: one.body.replace("NL/26-27/001", "NL/26-27/002"),
    }));
    expect(known(wrong)?.result).toBe("failed");
  });

  it("answers for a live company whose words changed, and for nothing that works differently", () => {
    const words = { set: { "kinds.tasks.stages.open.words": "To do" } };
    expect(known(patched(core, "tasks", words), core)?.result).toBe("passed");
    const rule = { clear: ["kinds.tasks.rules.repeat_needs_date"] };
    expect(known(patched(core, "tasks", rule), core)?.result).not.toBe("passed");
  });

  it("answers an owner's own change for no one else, even one that touches no records", () => {
    const sources = patched(core, "tasks", { set: { "figures.target": "40" } });
    const keyFor = (byHand: boolean) =>
      checkOnce({ sources, before: core, depth: "full", byHand }, { known: [], searches: false })
        .key;
    expect(keyFor(true)).toBeDefined();
    expect(keyFor(true)).not.toBe(keyFor(false));
  });
});

describe("what a definition does", () => {
  it("differs for every planted mistake", () => {
    const all = Object.entries(PLANTS).flatMap(([name, plants]) =>
      plants.map((plant) => ({ name, plant })),
    );
    const alike = all.filter(({ name, plant }) => {
      const good = load(`fixtures/${name}.json`);
      const bad = structuredClone(good);
      plant.edit(bad);
      const [was, now] = [good, bad].map((def) => readCompany([sourceOf(def)], []));
      // One that doesn't compile never gets as far as a pass.
      return was && now && behaviourOf(was) === behaviourOf(now);
    });
    expect(alike.map(({ plant }) => plant.id)).toEqual([]);
  });

  const visits = (edit: (def: any) => void = () => {}) => {
    const def = {
      space: "visits",
      name: "Visits",
      kinds: {
        visits: {
          title: "number",
          fields: {
            number: { type: "serial", pattern: "V-{000}" },
            slip: { type: "serial", pattern: "S-{000}" },
            what: { type: "text", words: "Reason", need: true },
            place: { type: "text", words: "Room", need: true },
          },
          values: { called: "number" },
        },
      },
      examples: [
        {
          say: "One visit.",
          today: "2026-12-22",
          steps: [
            { add: "visits", as: "a", with: { what: "Check-up", place: "Two" } },
            { expect: { "a.number": "V-001", "a.called": "V-001" } },
          ],
        },
      ],
    };
    edit(def);
    return keyOf(sourceOf(def as unknown as Def));
  };
  const fields = (def: any) => def.kinds.visits.fields;
  const renumbered = (pattern: string, first: string) => (def: any) => {
    fields(def).number.pattern = pattern;
    def.examples[0].steps[1].expect = { "a.number": first, "a.called": first };
  };

  it("is the same whatever a field is called, unless two come to be called alike", () => {
    expect(visits((def) => (fields(def).what.words = "Why"))).toBe(visits());
    expect(visits((def) => (fields(def).what.words = "Room"))).not.toBe(visits());
  });

  it("is the same however a number is written, while nothing can tell it by its letters", () => {
    expect(visits(renumbered("NL/{000}", "NL/001"))).toBe(visits());
    // It counts afresh each year, is written shorter, or could be one of the other numbers.
    expect(visits(renumbered("V-{year}-{000}", "V-2026-001"))).not.toBe(visits());
    expect(visits(renumbered("V-{0}", "V-1"))).not.toBe(visits());
    expect(visits(renumbered("S-{000}", "S-001"))).not.toBe(visits());
    // Somebody typed what the app would write.
    const typed = (def: any) => (def.examples[0].steps[0].with.what = "NL/007");
    expect(
      visits((def) => {
        renumbered("NL/{000}", "NL/001")(def);
        typed(def);
      }),
    ).not.toBe(visits(typed));
    // A formula reads it.
    const read = (def: any) => (def.kinds.visits.values.first = "if(number = what, 'yes', 'no')");
    expect(
      visits((def) => {
        renumbered("NL/{000}", "NL/001")(def);
        read(def);
      }),
    ).not.toBe(visits(read));
  });
});

describe("the same question", () => {
  const kennel = () => spacesOf(CASES.find((one) => one.name === "kennel")!)[0]!;
  const askOf = (def: Def, before: ReadonlyArray<Source> = []): CheckAsk => ({
    sources: [sourceOf(def)],
    before,
    depth: "full",
  });
  const run = (ask: CheckAsk, passes: KeptPasses) =>
    Effect.map(Stream.runCollect(checkSpaces(ask, { passes })), (items) => {
      const steps: ReadonlyArray<AvalonEngineCheckProgress> = [...items];
      const last = steps.at(-1);
      return {
        report: last?._tag === "finished" ? last.report : undefined,
        said: steps.flatMap((step) => (step._tag === "working" ? [step.say] : [])),
      };
    });

  it.live("is searched once, and what is answered from it is in each one's own words", () =>
    Effect.gen(function* () {
      const passes = (yield* sqlPasses)("invented-org");
      const renamed = { ...kennel(), name: "Dog hotel" };
      const both = yield* Effect.all([run(askOf(kennel()), passes), run(askOf(renamed), passes)], {
        concurrency: 2,
      });
      expect(both.map((one) => one.report?.result)).toEqual(["passed", "passed"]);
      // One of its own would have had to wait for the other.
      expect(both.flatMap((one) => one.said)).not.toContain("Waiting for another check to finish");
      const again = yield* run(askOf(renamed, [sourceOf(kennel())]), passes);
      expect(again.report?.result).toBe("passed");
      expect(again.said.filter((say) => say.startsWith("Breaking"))).toEqual([]);
      expect(yield* (yield* sqlPasses)("another-org").read).toEqual([]);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});
