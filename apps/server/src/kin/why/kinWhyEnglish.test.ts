import { KinWhyCode } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { KIN_WHY_ENGLISH } from "../../../../../packages/client-runtime/src/kin/kinWhy.ts";

it("gives every admitted reason a label and explanation", () => {
  for (const code of KinWhyCode.members.flatMap((schema) => schema.literals)) {
    const [label, explanation] = KIN_WHY_ENGLISH[code];
    expect(label.trim()).not.toBe("");
    expect(explanation).toMatch(/\.$/u);
  }
  expect(Object.keys(KIN_WHY_ENGLISH).every(Schema.is(KinWhyCode))).toBe(true);
});
