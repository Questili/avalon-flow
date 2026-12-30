import { parseAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import { describe, expect, it } from "vite-plus/test";

import { avalonSpaceAmount, avalonSpaceDay } from "./avalonSpace.ts";

describe("avalonSpaceDay", () => {
  const now = Date.parse("2026-11-10T12:00:00.000Z");

  it("keeps a renewal day on its calendar date west of UTC", () => {
    expect(
      avalonSpaceDay("2028-02-29", { zone: "America/Los_Angeles", locale: "en-GB", now }),
    ).toBe("29 Feb 2028");
  });

  it("formats company-zoned timestamps in the company timezone and omits the current year", () => {
    // 2026-11-15T00:00:00+05:30 is 2026-11-14T18:30:00Z (still 14 Nov in western timezones).
    expect(
      avalonSpaceDay("2026-11-14T18:30:00.000Z", {
        zone: "Asia/Kolkata",
        locale: "en-GB",
        now,
      }),
    ).toBe("15 Nov");
  });

  it("includes the year when the company calendar day is in a different year", () => {
    expect(
      avalonSpaceDay("2027-01-14T18:30:00.000Z", {
        zone: "Asia/Kolkata",
        locale: "en-GB",
        now,
      }),
    ).toBe("15 Jan 2027");
  });
});

describe("avalonSpaceAmount", () => {
  it("formats money in the reader's locale so typing it back keeps the same amount", () => {
    const de = avalonSpaceAmount(1_250_000, "EUR", "de-DE");
    const fr = avalonSpaceAmount(1_250_000, "EUR", "fr-FR");
    const us = avalonSpaceAmount(1_250_000, "USD", "en-US");

    expect(de).toBe("€12.500");
    expect(fr).toBe("€12\u00a0500");
    expect(us).toBe("$12,500");
    expect(avalonSpaceAmount(1_250_000, "EUR", "de-DE", "always")).toBe("€12.500,00");
    expect(avalonSpaceAmount(1_250_000, "EUR", "fr-FR", "always")).toBe("€12\u00a0500,00");
    expect(avalonSpaceAmount(1_250_000, "USD", "en-US", "always")).toBe("$12,500.00");

    expect(parseAvalonMoney(de, "EUR", { locale: "de-DE" })).toMatchObject({
      money: { minor: 1_250_000, currency: "EUR" },
    });
    expect(parseAvalonMoney(fr, "EUR", { locale: "fr-FR" })).toMatchObject({
      money: { minor: 1_250_000, currency: "EUR" },
    });
    expect(parseAvalonMoney(us, "USD", { locale: "en-US" })).toMatchObject({
      money: { minor: 1_250_000, currency: "USD" },
    });
  });

  it("keeps Indian grouping for INR while following locale marks", () => {
    expect(avalonSpaceAmount(125_000_000, "INR", "en-IN")).toBe("₹12,50,000");
    expect(avalonSpaceAmount(125_000_000, "INR", "de-DE", "always")).toBe("₹12.50.000,00");
  });
});
