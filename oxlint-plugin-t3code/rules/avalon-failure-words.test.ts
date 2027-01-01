import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/avalon-failure-words", {
  filename: "apps/web/src/avalon/Example.tsx",
});

describe("t3code/avalon-failure-words", () => {
  rule.valid(
    "allows the mapping's words",
    `const failure = avalonFailure(cause, "Couldn't load this list."); const label = AVALON_RETRY;`,
  );

  rule.valid("allows the words in comments", `// Retry says try again.\nconst x = 1;`);

  rule.valid("allows lowercase retry action tags", `const action = kind === "retry" ? 1 : 0;`);

  // The fuzz's finding #2: a refused filter read as the connection, with a Retry that can't work.
  rule.invalid(
    "reports the old list error",
    `const node = <p>{AVALON_LISTS.entriesFailed}. Check your connection.</p>;`,
  );

  rule.invalid(
    "reports a generic failure string",
    `const failed = "That didn't go through. Check your connection and try again.";`,
  );

  rule.invalid(
    "reports the computer that didn't answer",
    `const text = "Couldn't save. Avalon Flow's computer didn't answer.";`,
  );

  rule.invalid(
    "reports the internet connection",
    `const node = <p>{AVALON_LISTS.entriesFailed}. Check your internet connection.</p>;`,
  );

  rule.invalid("reports a template", "const text = `Couldn't ${doing}. Try again.`;");

  rule.invalid("reports a standalone Retry string", `const label = "Retry";`);

  rule.invalid("reports a standalone Retry JSX attribute", `const btn = <Button label="Retry" />;`);

  rule.invalid("reports standalone Retry JSX text", `const btn = <Button>Retry</Button>;`);
});
