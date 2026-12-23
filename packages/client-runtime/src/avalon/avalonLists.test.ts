import { formatAvalonMoney, AVALON_CURRENCY_CODES } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { formatAvalonChartValue } from "./avalonChart.ts";
import { avalonMoneyText, avalonTotalsText } from "./avalonLists.ts";

describe("money", () => {
  it("shows every currency's amount as the server and documents do", () => {
    for (const code of AVALON_CURRENCY_CODES)
      for (const minor of [1_500, 123_456]) {
        expect([code, avalonMoneyText({ minor, currency: code }, true)]).toEqual([
          code,
          formatAvalonMoney(minor, code, { cents: "always" }),
        ]);
        expect([code, formatAvalonChartValue({ kind: "money", currency: code }, minor)]).toEqual([
          code,
          formatAvalonMoney(minor, code),
        ]);
      }
    expect(avalonMoneyText({ minor: 1_500, currency: "PKR" })).toBe("PKR\u00a01,500");
  });

  it("groups rupees in lakh and crore, keeps other currencies in thousands, and never mixes", () => {
    expect(avalonMoneyText({ minor: 42_000_030, currency: "INR" })).toBe("₹4,20,000.30");
    expect(avalonMoneyText({ minor: 1_25_00_000_00, currency: "INR" })).toBe("₹1,25,00,000");
    expect(avalonMoneyText({ minor: 1_25_00_000_00, currency: "INR" }, true)).toBe(
      "₹1,25,00,000.00",
    );
    expect(avalonMoneyText({ minor: 123_456_789, currency: "USD" })).toBe("$1,234,567.89");
    expect(
      avalonTotalsText([
        { minor: 42_000_000, currency: "INR" },
        { minor: 1_300, currency: "USD" },
      ]),
    ).toBe("₹4,20,000 and $13");
    expect(avalonTotalsText([])).toBe("Nothing");
  });
});
