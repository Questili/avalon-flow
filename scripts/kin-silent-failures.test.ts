import { expect, it } from "vite-plus/test";

import {
  baselineProblems,
  isKinServerProductionFile,
  scanSilentFailures,
  silentFailuresMessage,
} from "./kin-silent-failures.ts";

const file = "apps/server/src/kin/lead/WakeupRunner.ts";

it("rejects bare Effect.ignore, unlogged Effect.ignoreCause, Effect.orElseSucceed, and empty catch blocks", () => {
  expect(
    scanSilentFailures(
      file,
      `
    import { Effect as Fx } from "effect";
    work.pipe(Effect.ignore);
    Effect.ignore(work);
    Effect.ignore({ log: false });
    Fx.ignoreCause();
    work.pipe(Effect.orElseSucceed(() => null));
    Fx.orElseSucceed(work, () => []);
    try {
      risky();
    } catch {}
  `,
    ),
  ).toEqual([3, 4, 5, 6, 7, 8, 11]);
  expect(baselineProblems({ [file]: 7 }, {})).toEqual([
    `${file}: 7 violations, 0 baseline. ${silentFailuresMessage}`,
  ]);
});

it("accepts logged Effect.ignoreCause / Effect.ignore and non-empty catch blocks", () => {
  expect(
    scanSilentFailures(
      file,
      `
    import * as Effect from "effect/Effect";
    work.pipe(Effect.ignoreCause({ log: true }));
    work.pipe(Effect.ignore({ log: true }));
    Effect.ignore(work, { log: "Warn" });
    Effect.ignoreCause(work, { log: "Error", message: "cleanup failed" });
    try {
      risky();
    } catch (error) {
      console.error(error);
    }
  `,
    ),
  ).toEqual([]);
});

it("detects named imports from effect/Effect", () => {
  expect(
    scanSilentFailures(
      file,
      `
    import { ignore, ignoreCause, orElseSucceed } from "effect/Effect";
    work.pipe(ignore);
    work.pipe(ignoreCause({ log: true }));
    work.pipe(orElseSucceed(() => undefined));
  `,
    ),
  ).toEqual([3, 5]);
});

it("baseline never grows; removing old debt does not require editing it", () => {
  expect(baselineProblems({ [file]: 2 }, { [file]: 2 }, { [file]: 1 })).toHaveLength(1);
  expect(baselineProblems({ [file]: 1 }, { [file]: 2 }, { [file]: 2 })).toEqual([]);
  expect(baselineProblems({}, { [file]: 2 }, { [file]: 2 })).toEqual([]);
  expect(baselineProblems({ [file]: 1 }, { [file]: 1 }, { [file]: 2 })).toEqual([]);
});

it("scopes to production TypeScript files in apps/server/src/kin/", () => {
  expect(isKinServerProductionFile("apps/server/src/kin/lead/WakeupRunner.ts")).toBe(true);
  expect(isKinServerProductionFile("apps/server/src/kin/github/ghPolicy.ts")).toBe(true);
  expect(isKinServerProductionFile("apps/server/src/kin/lead/WakeupRunner.test.ts")).toBe(false);
  expect(isKinServerProductionFile("apps/server/src/kin/lead/WakeupRunner.spec.ts")).toBe(false);
  expect(isKinServerProductionFile("apps/server/src/kin/lead/WakeupRunner.testkit.ts")).toBe(false);
  expect(isKinServerProductionFile("apps/web/src/kin/foo.ts")).toBe(false);
  expect(isKinServerProductionFile("apps/server/src/orchestration/foo.ts")).toBe(false);
});
