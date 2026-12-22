import { describe, expect, it } from "vite-plus/test";

import { AVALON_COMPANY } from "./avalonCompanyProfile.ts";
import { AVALON_LISTS } from "./avalonLists.ts";
import { AVALON_MONEY } from "./avalonMoney.ts";

describe("a place refused to a teammate", () => {
  it("names who keeps it and what to do, never 'whoever runs this Avalon Flow'", () => {
    for (const detail of [
      AVALON_MONEY.onlyOwner.detail,
      AVALON_LISTS.onlyOwner.detail,
      AVALON_COMPANY.onlyOwner.detail,
    ]) {
      expect(detail).not.toMatch(/whoever runs/);
      expect(detail).toMatch(/^Owners keep .+\. Ask one of them/);
    }
  });
});

describe("Money switched off for a teammate", () => {
  it("says it isn't on for them and who decides, as Clients does", () => {
    expect(AVALON_MONEY.onlyOwner.title).toBe("Money isn't on for you");
    expect(AVALON_MONEY.onlyOwner.detail).toMatch(/^Owners keep Money and decide who sees it\./);
  });
});
