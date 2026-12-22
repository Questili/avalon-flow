import { expect, it } from "vite-plus/test";

import {
  baselineProblems,
  boundedWorkMessage,
  copyBaselineProblems,
  countCopySuppressions,
  ownedSource,
  scanBoundedWork,
} from "./avalon-bounded-work.ts";

const file = "apps/mobile/src/features/chats/retry.ts";

it("rejects raw timer aliases, computed timers, unbounded Effect retries and open loops", () => {
  expect(
    scanBoundedWork(
      file,
      `
    import { Effect as Fx } from "effect";
    const later = setTimeout;
    globalThis["setInterval"](next, 3000);
    Fx.retry(request, { while: always });
    for (;;) await request();
    do { await request(); } while (true);
  `,
    ),
  ).toEqual([3, 4, 5, 6, 7]);
  expect(baselineProblems({ [file]: 5 }, {})).toEqual([
    `${file}: 5 violations, 0 baseline. ${boundedWorkMessage}`,
  ]);
});

it("accepts a cancellable bounded timer or finite retry schedule", () => {
  expect(
    scanBoundedWork(
      file,
      `
    const cancel = scheduleAvalonBounded({ delayMs: 5, maxRuns: 2 }, next);
    Effect.retry(request, { times: 2 });
    Effect.retry(request, Schedule.recurs(2));
  `,
    ),
  ).toEqual([]);
});

it("baseline never grows; removing old debt does not require editing it", () => {
  expect(baselineProblems({ [file]: 2 }, { [file]: 2 }, { [file]: 1 })).toHaveLength(1);
  expect(baselineProblems({ [file]: 1 }, { [file]: 2 }, { [file]: 2 })).toEqual([]);
  expect(baselineProblems({}, { [file]: 2 }, { [file]: 2 })).toEqual([]);
  expect(baselineProblems({ [file]: 1 }, { [file]: 1 }, { [file]: 2 })).toEqual([]);
});

it("includes Avalon files but not neighboring T3 features", () => {
  const owns = ownedSource(["apps/mobile/src/features/chats/**", "packages/shared/src/avalon*"]);
  expect(owns(file)).toBe(true);
  expect(owns("apps/web/src/avalon/retry.tsx")).toBe(true);
  expect(owns("packages/shared/src/avalonDocument.ts")).toBe(true);
  expect(owns("apps/mobile/src/features/threads/retry.ts")).toBe(false);
});

it("counts copy suppressions without treating unrelated lint directives as debt", () => {
  expect(
    countCopySuppressions(
      "// oxlint-disable-next-line t3code/avalon-untranslated-copy -- fallback",
    ),
  ).toBe(1);
  expect(countCopySuppressions("/* eslint-disable */")).toBe(1);
  expect(countCopySuppressions("// oxlint-disable-next-line react/jsx-key -- fixture")).toBe(0);
});

it("rejects rising, deleted, out-of-scope, and stale untranslated copy baseline entries", () => {
  const existing = new Set([file]);
  expect(copyBaselineProblems({ [file]: 2 }, existing, { [file]: 2 }, { [file]: 2 })).toEqual([]);
  expect(copyBaselineProblems({ [file]: 3 }, existing, { [file]: 2 }, { [file]: 3 })).toHaveLength(
    1,
  );
  expect(copyBaselineProblems({ [file]: 2 }, existing, { [file]: 2 }, { [file]: 1 })).toEqual([
    `${file}: untranslated copy baseline is 2, but only 1 violations remain. Lower or remove its entry in scripts/avalon-untranslated-copy-baseline.json.`,
  ]);
  expect(copyBaselineProblems({ [file]: 2 }, new Set(), { [file]: 2 })).toEqual([
    `${file}: stale untranslated copy baseline entry (2). Remove deleted or out-of-scope files from scripts/avalon-untranslated-copy-baseline.json.`,
  ]);
  expect(
    copyBaselineProblems(
      { "apps/web/src/routes/index.tsx": 1 },
      new Set(["apps/web/src/routes/index.tsx"]),
    ),
  ).toHaveLength(1);
});
