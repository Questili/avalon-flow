import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { compileSources } from "../company.ts";
import { playInto } from "../build/played.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import type { SpaceStore } from "../types.ts";
import { sampleStory } from "./samples.ts";
import { starterSources } from "./starters.ts";

// `playInto` skips what a Space refuses, so a changed definition would leave its preview empty and say nothing.
it.effect("the ready-made Spaces take every record of the sample company", () =>
  Effect.gen(function* () {
    // The first and last days of a month and a leap day, since it is written from today.
    for (const today of ["2026-12-01", "2027-01-31", "2028-02-29"]) {
      const sources = starterSources();
      const { c } = compileSources(sources);
      const store = makeMemoryStore({ sources, today: () => today, home: "EUR", c });
      const story = sampleStory(today);
      const refused: Array<unknown> = [];
      let taken = 0;
      const strict: SpaceStore = {
        ...store,
        act: (...args) =>
          store.act(...args).pipe(
            Effect.tap((done) =>
              Effect.sync(() => {
                if ("ok" in done) taken += 1;
                else refused.push(done);
              }),
            ),
          ),
      };
      yield* playInto(strict, "org", { ...c.def, examples: [story] }, "EUR");
      assert.deepStrictEqual(refused, [], today);
      assert.strictEqual(taken, story.steps.length, today);
    }
  }),
);
