import { AvalonWhyCode } from "./schema.ts";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { AVALON_WHY_ENGLISH } from "./english.ts";

it("gives every admitted reason a label and explanation", () => {
  for (const code of AvalonWhyCode.members.flatMap((schema) => schema.literals)) {
    const [label, explanation] = AVALON_WHY_ENGLISH[code];
    expect(label.trim()).not.toBe("");
    expect(explanation).toMatch(/\.$/u);
  }
  expect(Object.keys(AVALON_WHY_ENGLISH).every(Schema.is(AvalonWhyCode))).toBe(true);
});
