import { describe, expect, it } from "vite-plus/test";

import { kinMailRulePhoneLines } from "./kinMailRuleText";

describe("the phone's mail rule text", () => {
  it("says the lead and its words, why it isn't running, and this month's runs, a line each", () => {
    expect(
      kinMailRulePhoneLines({
        does: "Finance: File the bill.",
        counts: "12 of 30 this month · last ran 26 Nov, 10:42",
        state: { detail: "Paused by the owner or a co-owner." },
      }),
    ).toBe(
      "Finance: File the bill.\nPaused by the owner or a co-owner.\n12 of 30 this month · last ran 26 Nov, 10:42",
    );
    expect(
      kinMailRulePhoneLines({
        does: "Finance: File it.",
        counts: "0 of 30",
        state: { detail: null },
      }),
    ).toBe("Finance: File it.\n0 of 30");
  });
});
