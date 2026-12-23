import { assert } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const lint = createOxlintRuleHarness("t3code/avalon-untranslated-copy", {
  filename: "fixture.tsx",
});

lint.invalid(
  "rejects untranslated action text and an accessibility label",
  `export const Retry = () => <Button aria-label="Try again">Try again</Button>;`,
  (output) => assert.include(output, "never reaches the translation catalogs"),
);

lint.valid(
  "accepts translated JSX and accessibility copy",
  "export const Retry = () => <Button aria-label={gt`Try again`}><T>Try again</T></Button>;",
);

const baselinedLint = createOxlintRuleHarness("t3code/avalon-untranslated-copy", {
  filename: "fixture.tsx",
  ruleOptions: [{ baseline: 2 }],
});

baselinedLint.valid(
  "accepts a file whose violation count matches its baseline entry",
  `export const Retry = () => <Button aria-label="Try again">Try again</Button>;`,
);

baselinedLint.invalid(
  "rejects a file whose baseline entry exceeds its actual violation count",
  "export const Retry = () => <Button aria-label={gt`Try again`}>Try again</Button>;",
  (output) => assert.include(output, "baseline for"),
);

baselinedLint.invalid(
  "rejects a file with zero violations that still has a non-zero baseline entry",
  "export const Retry = () => <Button aria-label={gt`Try again`}><T>Try again</T></Button>;",
  (output) => assert.include(output, "only 0 violations remain"),
);
