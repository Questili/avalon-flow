import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/avalon-mock-ceiling", {
  filename: "legacy.test.ts",
  ruleOptions: [{ maxOccurrences: 1 }],
});

describe("t3code/avalon-mock-ceiling", () => {
  rule.valid(
    "allows the mocks a suite already has",
    `
      import * as Layer from "effect/Layer";

      const stub = Layer.mock(SomeService)({});
    `,
  );

  rule.invalid(
    "reports the first mock beyond the ceiling",
    `
      import * as Layer from "effect/Layer";

      const first = Layer.mock(ServiceA)({});
      const second = Layer.mock(ServiceB)({});
    `,
    (output) => {
      assert.equal(output.match(/avalon-mock-ceiling/g)?.length, 1);
    },
  );
});
