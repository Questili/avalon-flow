import { describe, expect, it } from "vite-plus/test";

import { KIN_COMPANY } from "./kinCompanyProfile.ts";
import { KIN_LISTS } from "./kinLists.ts";
import { KIN_MONEY } from "./kinMoney.ts";

describe("a place refused to a teammate", () => {
  it("names who keeps it and what to do, never 'whoever runs this Avalon Flow'", () => {
    for (const detail of [
      KIN_MONEY.onlyOwner.detail,
      KIN_LISTS.onlyOwner.detail,
      KIN_COMPANY.onlyOwner.detail,
    ]) {
      expect(detail).not.toMatch(/whoever runs/);
      expect(detail).toMatch(/^The owner and co-owners keep .+\. Ask one of them/);
    }
  });
});

describe("Money switched off for a teammate", () => {
  it("says it isn't on for them and who decides, as Clients does", () => {
    expect(KIN_MONEY.onlyOwner.title).toBe("Money isn't on for you");
    expect(KIN_MONEY.onlyOwner.detail).toMatch(
      /^The owner and co-owners keep Money and decide who sees it\./,
    );
  });
});
