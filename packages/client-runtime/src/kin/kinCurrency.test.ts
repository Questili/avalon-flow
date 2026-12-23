import { describe, expect, it } from "vite-plus/test";

import { kinConvert, kinEstimate, kinRateMicros, type KinRates } from "./kinCurrency.ts";

const rates: KinRates = {
  home: "INR",
  rates: [{ currency: "USD", rate: "84.25", asOf: "2026-11-10" }],
};
const usd = (dollars: number) => ({ minor: dollars * 100, currency: "USD" });
const inr = (rupees: number) => ({ minor: rupees * 100, currency: "INR" });

describe("kinCurrency", () => {
  it("reads only rates above zero, to six places", () => {
    expect(kinRateMicros("84.25")).toBe(84_250_000n);
    expect(kinRateMicros("0.000001")).toBe(1n);
    expect(["0", "0.0", "-1", "84.2500001", "1e3", ""].map(kinRateMicros)).toEqual(
      Array(6).fill(null),
    );
  });

  it("converts in whole minor units, rounding half up, across currencies with no minor unit", () => {
    expect(kinConvert(usd(6050), "84.25", "INR")).toEqual({ minor: 50_971_250, currency: "INR" });
    expect(kinConvert({ minor: 1, currency: "USD" }, "84.25", "INR")).toEqual({
      minor: 84,
      currency: "INR",
    });
    // Yen has no minor unit: ¥1,000 at ₹0.55 is ₹550.
    expect(kinConvert({ minor: 1000, currency: "JPY" }, "0.55", "INR")).toEqual(inr(550));
    // Money going out rounds as money coming in does.
    expect([usd(1), usd(-1)].map((one) => kinConvert(one, "83.333", "INR")?.minor)).toEqual([
      8333, -8333,
    ]);
  });

  it("estimates foreign amounts only, and only with a rate", () => {
    expect(kinEstimate(usd(100), rates)?.text).toBe("about ₹8,425");
    expect(kinEstimate(usd(100), rates)?.basis).toMatch(/^At ₹84.25 per \$1, as of /);
    expect(kinEstimate(inr(100), rates)).toBeNull();
    expect(kinEstimate({ minor: 100, currency: "EUR" }, rates)).toBeNull();
    expect(kinEstimate(usd(100), null)).toBeNull();
  });
});
