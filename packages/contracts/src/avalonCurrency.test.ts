import { describe, expect, it, vi } from "vite-plus/test";

import {
  formatAvalonMoney,
  AVALON_CURRENCY_CODES,
  avalonCurrency,
  avalonLocalFigure,
  parseAvalonMoney,
} from "./avalonCurrency.ts";

const intlDecimals = (code: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
    .maximumFractionDigits;

describe("one currency table", () => {
  it("keeps the decimals stored amounts were written with: CLDR's, as the server's Intl gave", () => {
    for (const code of AVALON_CURRENCY_CODES)
      expect([code, avalonCurrency(code).decimals]).toEqual([code, intlDecimals(code)]);
  });

  // The drifts this table closed: the apps said 2 decimals for PKR, IDR and HUF, documents
  // always divided by 100, and documents wrote USD as "US$".
  it.each([
    [150_000, "INR", "₹1,500.00", "₹1,500"],
    [42_000_000, "INR", "₹4,20,000.00", "₹4,20,000"],
    [1_500, "PKR", "PKR\u00a01,500", "PKR\u00a01,500"],
    [1_500_000, "IDR", "IDR\u00a01,500,000", "IDR\u00a01,500,000"],
    [1_200, "JPY", "¥1,200", "¥1,200"],
    [1_250, "USD", "$12.50", "$12.50"],
    [4_000_000, "USD", "$40,000.00", "$40,000"],
    [1_234, "KWD", "KWD\u00a01.234", "KWD\u00a01.234"],
    [99, "SGD", "S$0.99", "S$0.99"],
  ])("%i %s is %s, or %s plainly", (minor, code, always, some) => {
    expect(formatAvalonMoney(minor, code, { cents: "always" })).toBe(always);
    expect(formatAvalonMoney(minor, code)).toBe(some);
  });

  it("reads back every currency exactly as it is written, in every form", () => {
    for (const code of AVALON_CURRENCY_CODES) {
      const unit = 10 ** avalonCurrency(code).decimals;
      for (const minor of [1, unit, 123_456 * unit + (unit > 1 ? 7 : 0), 98_765_432_100]) {
        const expected = { money: { minor, currency: code } };
        for (const cents of ["always", "some"] as const)
          expect([
            code,
            parseAvalonMoney(formatAvalonMoney(minor, code, { cents }), "XXX", {
              decimalMark: ".",
            }),
          ]).toMatchObject([code, expected]);
        // A bare number reads in the currency it is said to be in.
        expect([
          code,
          parseAvalonMoney(formatAvalonMoney(minor, code, { bare: true }), code, {
            decimalMark: ".",
          }),
        ]).toMatchObject([code, expected]);
      }
    }
  });

  it("reads lakh and crore, symbols and codes, and refuses what it can't be sure of", () => {
    expect(parseAvalonMoney("4.2 lakh", "INR")).toMatchObject({
      money: { minor: 42_000_000, currency: "INR" },
    });
    expect(parseAvalonMoney("40000", "USD")).toMatchObject({
      money: { minor: 4_000_000, currency: "USD" },
    });
    expect(parseAvalonMoney("A$12", "INR")).toMatchObject({
      money: { minor: 1_200, currency: "AUD" },
    });
    expect(parseAvalonMoney("US$12", "INR")).toMatchObject({
      money: { minor: 1_200, currency: "USD" },
    });
    expect(parseAvalonMoney("120 for web", "INR")).toHaveProperty("error");
    expect(parseAvalonMoney("PKR\u00a01500.50", "INR")).toHaveProperty("error");
    expect(parseAvalonMoney("$5 and ₹5", "INR")).toHaveProperty("error");
    for (const text of ["2 L 30 k", "1 lakh 50 thousand", "5€50", "1 20"])
      expect(parseAvalonMoney(text, "INR")).toHaveProperty("error");
    for (const text of ["500 km", "Gold 500", "500 ft", "100 dinar", "Rm 500", "Rp 500"])
      expect(parseAvalonMoney(text, "INR")).toHaveProperty("error");
    for (const [text, home, minor] of [
      ["Re 1", "INR", 100],
      ["RP 50,000", "IDR", 50000],
      ["RM 50", "MYR", 5000],
      ["Fr. 14", "CHF", 1400],
      ["50 Tk", "BDT", 5000],
      ["500 usd", "USD", 50000],
      ["500 try", "TRY", 50000],
      ["USD126", "USD", 12600],
      ["12,500.00 JPY", "JPY", 12500],
      ["1 lakh crore", "INR", 100_000_000_000_000],
      ["12 34 567", "INR", 123456700],
    ] as const)
      expect(parseAvalonMoney(text, home)).toMatchObject({ money: { currency: home, minor } });
    for (const [locale, home] of [
      ["de-DE", "EUR"],
      ["en-IN", "INR"],
      [undefined, "USD"],
    ] as const)
      for (const text of ["1,250", "1.250"]) {
        expect(parseAvalonMoney(text, home, { locale }), text).toMatchObject({
          money: { minor: 125_000, currency: home },
        });
      }
    expect(parseAvalonMoney("1.250k", "INR")).toHaveProperty("error");
    for (const source of ["file", "tool"] as const)
      expect(parseAvalonMoney("1.250", "INR", { source })).toMatchObject({ reason: "decimal" });
    for (const source of [undefined, "file", "tool"] as const) {
      for (const text of ["500 rupees", "1 rupee"])
        expect(parseAvalonMoney(text, "USD", { source })).toMatchObject({
          money: { currency: "INR" },
        });
      expect(parseAvalonMoney("500 rupees", "LKR", { source })).toMatchObject({
        money: { currency: "LKR" },
      });
    }
    for (const text of ["2 cr", "2Cr.", "₹2 CR"])
      expect(parseAvalonMoney(text, "INR"), text).toMatchObject({
        money: { minor: 2_000_000_000, currency: "INR" },
      });
    for (const source of ["file", "tool"] as const)
      expect(parseAvalonMoney("50 CR", "INR", { source })).toMatchObject({
        error: '"Cr" can mean crore or credit. Write "50 crore" or the full amount.',
      });
    expect(parseAvalonMoney("50.00 CR", "INR", { source: "bank" })).toMatchObject({
      money: { minor: 5000, currency: "INR" },
    });
  });

  it.each([
    ["100 dinar", "KWD", { minor: 100_000, currency: "KWD" }],
    ["£50", "INR", { minor: 5000, currency: "GBP" }],
    ["500円", "CNY", { minor: 500, currency: "JPY" }],
    ["500元", "TWD", { minor: 50_000, currency: "TWD" }],
    ["500元", "HKD", { minor: 50_000, currency: "HKD" }],
    ["500元", "USD", { minor: 50_000, currency: "CNY" }],
  ])("reads %s in a company that keeps %s", (text, home, money) => {
    expect(parseAvalonMoney(text, home)).toMatchObject({ money });
  });

  // K005: a comma or dot is read as one grouping only, and a form that fits none is refused.
  it.each([
    ["USD 12,00", "INR", 1_200, "USD"],
    ["1.234,56 EUR", "INR", 123_456, "EUR"],
    ["1.234.567,89", "EUR", 123_456_789, "EUR"],
    ["1,234,567.89", "USD", 123_456_789, "USD"],
    ["12,34,567.89", "INR", 123_456_789, "INR"],
    ["12,000", "USD", 1_200_000, "USD"],
    ["JPY 1,500", "INR", 1_500, "JPY"],
    ["-20", "INR", -2_000, "INR"],
  ] as const)("reads %s one way", (text, fallback, minor, currency) => {
    expect(parseAvalonMoney(text, fallback)).toMatchObject({ money: { minor, currency } });
  });
  it.each([
    ["12,00,0", "INR", "12,00,0 is not an amount. Write it as 12000 or 120.00."],
    ["JPY 12,00", "INR", "JPY 12,00 is not an amount. Write it as 1200 or 1,200."],
    ["1,2,3", "USD", "1,2,3 is not an amount. Write it as 123 or 1.23."],
    ["a lot", "INR", "a lot is not an amount. Give a number such as 4200, 4,200.50 or 12k."],
  ] as const)("refuses %s, showing how to write it", (text, fallback, error) => {
    expect(parseAvalonMoney(text, fallback)).toMatchObject({ error });
  });

  it("writes an axis compactly in the currency's own grouping", () => {
    expect(formatAvalonMoney(42_000_000, "INR", { style: "compact" })).toBe("₹4.2L");
    expect(formatAvalonMoney(150_000_000, "USD", { style: "compact" })).toBe("$1.5M");
    expect(formatAvalonMoney(-1_200, "JPY", { style: "compact", minus: "−" })).toBe("−¥1.2K");
  });
});

it("accepts unambiguous groups but asks before treating a fraction as thousands", () => {
  for (const currency of ["JPY", "EUR"]) {
    expect(parseAvalonMoney("1.234.567", currency)).toMatchObject({
      money: { minor: 1234567 * 10 ** avalonCurrency(currency).decimals, currency },
    });
  }
  for (const [number, currency] of [
    ["1.000", "JPY"],
    ["1,234", "KWD"],
    ["1.234", "BHD"],
  ] as const)
    expect(parseAvalonMoney(number, currency)).toMatchObject({ reason: "decimal" });
  for (const [text, minor] of [
    ["1.234", 1234],
    ["1,234", 1234000],
  ] as const)
    expect(parseAvalonMoney(text, "KWD", { locale: "ar-KW" })).toMatchObject({ money: { minor } });
  expect(parseAvalonMoney("1.234", "USD", { source: "file" })).toMatchObject({
    error: '"1.234" has too many decimal places. Did you mean 1234?',
  });
  expect(parseAvalonMoney("1,234", "KWD", { decimalMark: "," })).toMatchObject({
    money: { currency: "KWD", minor: 1234 },
  });
  expect(parseAvalonMoney("1,234", "KWD", { decimalMark: "." })).toMatchObject({
    money: { currency: "KWD", minor: 1234000 },
  });
});

it("honors the printed locale even when a group is also a valid fraction", () => {
  for (const currency of ["EUR", "KWD", "BHD", "JPY", "KRW", "INR"]) {
    for (const minor of [1234, 100000, 123456789, -1234567, 1234000]) {
      for (const locale of ["de-DE", "en-US", "fr-FR"]) {
        const written = formatAvalonMoney(minor, currency, { locale });
        expect(parseAvalonMoney(written, currency, { locale })).toMatchObject({
          money: { minor, currency },
        });
      }
    }
  }
});

it("writes an amount for a locale without NumberFormat.formatToParts, which iPhones lack", () => {
  using missing = vi.spyOn(Intl.NumberFormat.prototype, "formatToParts");
  missing.mockImplementation(() => {
    throw new TypeError("undefined is not a function");
  });
  const written = (currency: string, locale: string) =>
    formatAvalonMoney(1234567, currency, { locale });
  expect(written("INR", "en-IN")).toBe("₹12,345.67");
  expect(written("EUR", "de-DE")).toBe("€12.345,67");
  expect(written("EUR", "fr-FR")).toBe("€12\u00a0345,67");
  expect(parseAvalonMoney("12.345,67", "EUR", { locale: "de-DE" })).toMatchObject({
    money: { minor: 1234567 },
  });
  expect(avalonLocalFigure("12345.67", "de-DE")).toBe("12345,67");
  // A language that writes the sample with no group mark keeps its own decimal mark.
  // `format` is a getter, which TypeScript's own types leave out.
  const numbers: { readonly format: unknown } = Intl.NumberFormat.prototype;
  using _ungrouped = vi.spyOn(numbers, "format", "get").mockReturnValue(() => "12345,5");
  expect(written("EUR", "de-DE")).toBe("€12.345,67");
  expect(avalonLocalFigure("12345.67", "de-DE")).toBe("12345,67");
  expect(parseAvalonMoney("12.345,67", "EUR", { locale: "de-DE" })).toMatchObject({
    money: { minor: 1234567 },
  });
});
