import { expect, it } from "vite-plus/test";

import {
  baselineProblems,
  boundedWorkMessage,
  countCopySuppressions,
  ownedSource,
  scanBoundedWork,
} from "./kin-bounded-work.ts";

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
    const cancel = scheduleKinBounded({ delayMs: 5, maxRuns: 2 }, next);
    Effect.retry(request, { times: 2 });
    Effect.retry(request, Schedule.recurs(2));
  `,
    ),
  ).toEqual([]);
});

it("baseline never grows and rejects stale counts or deleted files", () => {
  expect(baselineProblems({ [file]: 2 }, { [file]: 2 }, { [file]: 1 })).toHaveLength(1);
  expect(baselineProblems({ [file]: 1 }, { [file]: 2 }, { [file]: 2 })).toEqual([
    `${file}: 1 violations, 2 baseline. Run \`node scripts/kin-bounded-work.ts --sync-baseline\` to lower the baseline.`,
  ]);
  expect(baselineProblems({}, { [file]: 2 }, { [file]: 2 })).toEqual([
    `${file}: 0 violations, 2 baseline. Run \`node scripts/kin-bounded-work.ts --sync-baseline\` to lower the baseline.`,
  ]);
  expect(baselineProblems({ [file]: 1 }, { [file]: 1 }, { [file]: 2 })).toEqual([]);
  expect(baselineProblems({}, {}, { [file]: 2 })).toEqual([]);
});

it("includes Avalon files but not neighboring T3 features", () => {
  const owns = ownedSource(["apps/mobile/src/features/chats/**", "packages/shared/src/kin*"]);
  expect(owns(file)).toBe(true);
  expect(owns("apps/web/src/kin/retry.tsx")).toBe(true);
  expect(owns("packages/shared/src/kinDocument.ts")).toBe(true);
  expect(owns("apps/mobile/src/features/threads/retry.ts")).toBe(false);
});

it("counts copy suppressions without treating unrelated lint directives as debt", () => {
  expect(
    countCopySuppressions("// oxlint-disable-next-line t3code/kin-untranslated-copy -- fallback"),
  ).toBe(1);
  expect(countCopySuppressions("/* eslint-disable */")).toBe(1);
  expect(countCopySuppressions("// oxlint-disable-next-line react/jsx-key -- fixture")).toBe(0);
});
