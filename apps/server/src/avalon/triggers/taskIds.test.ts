import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { assert, describe, it } from "@effect/vitest";

import { isStrayAvalonTask } from "./taskIds.ts";

describe("isStrayAvalonTask", () => {
  it.each([
    [`scheduled-task:${STORED_ID.prefix}webhook:github-app`, false, true],
    [`scheduled-task:${STORED_ID.prefix}org-a:digest`, false, true],
    [`scheduled-task:${STORED_ID.prefix}schedule-inbox:org-a:lead-a`, false, true],
    [`scheduled-task:${STORED_ID.prefix}webhook:github-app`, true, false],
    [`scheduled-task:${STORED_ID.prefix}schedule:org-a:sch-invoices`, true, false],
    [`scheduled-task:${STORED_ID.prefix}schedule:org-a:sch-gone`, false, false],
    ["scheduled-task:rhea-weekly-review", false, false],
    ["scheduled-task:kinship-newsletter", false, false],
    [`${STORED_ID.prefix}webhook:github-app`, false, false],
    ["weekly-review", true, false],
  ] as const)("%s with a source row %s is a stray: %s", (taskId, hasSourceRow, stray) => {
    assert.strictEqual(isStrayAvalonTask(taskId, hasSourceRow), stray);
  });
});
