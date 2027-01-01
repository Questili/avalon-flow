import { assert } from "@effect/vitest";
import { createOxlintRuleHarness } from "../test/utils.ts";

const state = createOxlintRuleHarness("t3code/avalon-phone-intl", { filename: "fixture.ts" });

// contracts/avalonCurrency.ts when Money closed the whole app on an iPhone.
state.invalid(
  "catches a number's parts",
  `const parts = new Intl.NumberFormat(locale).formatToParts(12345.5);`,
  (output) => assert.include(output, "no formatToParts here"),
);
state.invalid(
  "catches a number formatter held in a variable",
  `const figures = new Intl.NumberFormat(locale); figures.formatToParts(1);`,
);
state.invalid("catches a range of dates", `new Intl.DateTimeFormat(locale).formatRange(from, to);`);
state.invalid("catches a list format", `new Intl.ListFormat(locale).format(names);`);
state.invalid("catches a relative time", `new Intl.RelativeTimeFormat(locale).format(-1, "day");`);
state.valid("allows a date's parts", `new Intl.DateTimeFormat(locale).formatToParts(at);`);
state.valid("allows a plain number", `new Intl.NumberFormat(locale).format(12345.5);`);
