import { assert, describe, it } from "@effect/vitest";

import { needs } from "../kit/needs.ts";
import { walk } from "./walk.ts";

describe("panel in a browser", () => {
  it("every main action reaches the stub, and 500+ events a second stay smooth", async (ctx) => {
    needs(ctx, "chrome");
    const result = await walk();
    assert.ok(result.steps.length >= 14);
    assert.ok(result.ruleAddMs < 5000);
    assert.ok(result.burst.perSecond >= 500);
    assert.ok(result.burst.longestTaskMs < 200);
  });
});
