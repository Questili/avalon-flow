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
state.invalid(
  "catches a number formatter held in a property",
  `class Sums { nf = new Intl.NumberFormat("en"); parts(n: number) { return this.nf.formatToParts(n); } }`,
);
state.invalid(
  "catches a number formatter held in a cache",
  `const kept = new Map<string, Intl.NumberFormat>();
  const parts = (locale: string, n: number) => kept.get(locale)!.formatToParts(n);`,
);
state.invalid(
  "catches a number formatter put in a cache and read into a variable",
  `const kept = new Map<string, Intl.NumberFormat>();
  const parts = (locale: string, n: number) => {
    let format = kept.get(locale);
    if (format === undefined) kept.set(locale, (format = new Intl.NumberFormat(locale)));
    return format.formatToParts(n);
  };`,
);
state.invalid(
  "catches a number formatter handed in",
  `const parts = (format: Intl.NumberFormat) => format.formatToParts(1);`,
);
state.invalid(
  "catches a number formatter named as a date's in another function is",
  `const day = () => { const f = new Intl.DateTimeFormat("en"); return f.format(0); };
  const sum = () => { const f = new Intl.NumberFormat("en"); return f.formatToParts(1); };`,
);
state.invalid(
  "catches a number formatter with a date's to fall back on",
  `const parts = (held: { sums?: Intl.NumberFormat }) =>
    (held.sums ?? new Intl.DateTimeFormat("en")).formatToParts(1);`,
);
state.invalid(
  "catches a variable given a number's formatter and then a date's",
  `let format; format = new Intl.NumberFormat("en"); format.formatToParts(1);
  format = new Intl.DateTimeFormat("en");`,
);
state.invalid(
  "catches the method named in brackets",
  `new Intl.NumberFormat("en")["formatToParts"](1);`,
);
state.invalid("catches a range of dates", `new Intl.DateTimeFormat(locale).formatRange(from, to);`);
state.invalid("catches a list format", `new Intl.ListFormat(locale).format(names);`);
state.invalid("catches a relative time", `new Intl.RelativeTimeFormat(locale).format(-1, "day");`);
state.valid("allows a date's parts", `new Intl.DateTimeFormat(locale).formatToParts(at);`);
state.valid("allows a plain number", `new Intl.NumberFormat(locale).format(12345.5);`);
state.valid(
  "allows a date formatter named as a number's in another function is",
  `const sum = () => { const f = new Intl.NumberFormat("en"); return f.format(1); };
  const day = () => { const f = new Intl.DateTimeFormat("en"); return f.formatToParts(0); };`,
);
state.valid(
  "allows a date formatter read from a cache it is put in",
  `const kept = new Map<string, Intl.DateTimeFormat>();
  const parts = (zone: string) => {
    let format = kept.get(zone);
    if (format === undefined) {
      format = new Intl.DateTimeFormat("en", { timeZone: zone });
      kept.set(zone, format);
    }
    return format.formatToParts(0);
  };`,
);
state.valid(
  "allows a date formatter that says it is one",
  `const parts = (format: Intl.DateTimeFormat) => format.formatToParts(0);
  class Days {
    format = new Intl.DateTimeFormat("en");
    parts() { const format: Intl.DateTimeFormat = this.format; return format.formatToParts(0); }
  }`,
);
state.valid(
  "allows contracts' date formatter",
  `const format = avalonWhenFormat("date", { zone }); format.formatToParts(0);
  avalonWhenFormat("date", { zone }).formatToParts(0);`,
);
