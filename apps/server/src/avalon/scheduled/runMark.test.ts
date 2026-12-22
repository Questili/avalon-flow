import { assert, describe, it } from "@effect/vitest";

import { HANDED_OFF, NOTHING_TO_REPORT, OVERLAPPING_RUN, markFrom } from "./runMark.ts";
import type { HandlerRunResult } from "./runMark.ts";

describe("scheduled run marks", () => {
  it("counts a failure only when the handler says the run failed", () => {
    assert.strictEqual(
      markFrom({ outcome: "skipped", reason: NOTHING_TO_REPORT }).kind,
      "nothing_new",
    );
    assert.strictEqual(markFrom({ outcome: "skipped", reason: HANDED_OFF }).kind, "handed_off");
    assert.strictEqual(markFrom({ outcome: "skipped", reason: OVERLAPPING_RUN }).kind, "overlap");
    assert.strictEqual(markFrom({ outcome: "posted" }).kind, "posted");
    assert.strictEqual(markFrom({ outcome: "queued" }).kind, "omit");
    assert.strictEqual(
      markFrom({ outcome: "queued", settledOnHandoff: "agent" }).kind,
      "handed_off",
    );
    assert.strictEqual(
      markFrom({ outcome: "skipped", reason: "today's budget is used up.", countsAsFailure: false })
        .kind,
      "noted",
    );
    assert.strictEqual(
      markFrom({ outcome: "skipped", reason: "it could not run", countsAsFailure: true }).kind,
      "failed",
    );
    assert.strictEqual(markFrom({ outcome: "skipped", hold: true }).kind, "omit");
  });
});

// @ts-expect-error a skipped run must say whether it counts, as quiet check-ins did not (f875ca265d)
const historicalQuietCheckIn: HandlerRunResult = { outcome: "skipped", code: "nothing_new" };
void historicalQuietCheckIn;
