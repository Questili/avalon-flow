import { defineRule } from "@oxlint/plugins";

import noMockSoupInTests from "./no-mock-soup-in-tests.ts";

const readMaxOccurrences = (options: ReadonlyArray<unknown>): number => {
  const [first] = options;
  return typeof first === "object" &&
    first !== null &&
    "maxOccurrences" in first &&
    typeof first.maxOccurrences === "number"
    ? first.maxOccurrences
    : 0;
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Hold a suite written before no-mock-soup-in-tests to the number of mocks it already has.",
    },
    schema: [
      {
        type: "object",
        properties: { maxOccurrences: { type: "integer", minimum: 0 } },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ maxOccurrences: 0 }],
  },
  create(context) {
    const allowedCount = readMaxOccurrences(context.options);
    let occurrenceCount = 0;
    const report: typeof context.report = (diagnostic) => {
      occurrenceCount++;
      if (occurrenceCount > allowedCount) context.report(diagnostic);
    };
    return noMockSoupInTests.create?.(Object.create(context, { report: { value: report } })) ?? {};
  },
});
