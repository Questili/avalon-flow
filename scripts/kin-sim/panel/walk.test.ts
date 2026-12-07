import { assert, describe, it } from "@effect/vitest";

import { chromePath } from "../../kin-verify/web.ts";
import { walk } from "./walk.ts";

const chrome = (() => {
  try {
    return chromePath();
  } catch {
    return undefined;
  }
})();

describe("panel in a browser", () => {
  it.skipIf(chrome === undefined)(
    "every main action reaches the stub, and 500+ events a second stay smooth",
    async () => {
      const result = await walk();
      assert.ok(result.steps.length >= 14);
      assert.ok(result.ruleAddMs < 5000);
      assert.ok(result.burst.perSecond >= 500);
      assert.ok(result.burst.longestTaskMs < 200);
    },
  );
});
