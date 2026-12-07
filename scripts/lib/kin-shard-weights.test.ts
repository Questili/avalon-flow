import { expect, it } from "vite-plus/test";

import { executedFileSeconds } from "./kin-shard-timings.ts";

it("does not carry unfinished duration pairings into a new cache run", () => {
  const log = [
    "Cached tests: 2 files, 1 per task, concurrency 2",
    "~/apps/server$ vp test run 'src/a.test.ts' ○ cache miss",
    "~/apps/server$ vp test run 'src/b.test.ts' ○ cache miss",
    " ✓ src/a.test.ts (1 test) 10ms",
    "2026-12-04T16:03:11.8225646Z Cached tests: 2 files, 1 per task, concurrency 2",
    "~/apps/server$ vp test run 'src/b.test.ts' ◉ remote cache hit, replaying",
    " ✓ src/b.test.ts (1 test) 2ms",
    "   Duration  500ms (tests 1%)",
    "~/apps/server$ vp test run 'src/c.test.ts' ○ cache miss",
    " ✓ src/c.test.ts (1 test) 20ms",
    "   Duration  2.25s (tests 1%)",
  ].join("\n");
  expect([...executedFileSeconds(log)]).toEqual([["src/c.test.ts", 2.25]]);
});
