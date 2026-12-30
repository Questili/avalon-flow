import { describe, expect, it } from "vite-plus/test";

import { AVALON_COMPANY } from "./avalonCompanyProfile.ts";
import { AVALON_LISTS } from "./avalonLists.ts";

describe("a place refused to a teammate", () => {
  it("names who keeps it and what to do, never 'whoever runs this Avalon Flow'", () => {
    for (const detail of [AVALON_LISTS.onlyOwner.detail, AVALON_COMPANY.onlyOwner.detail]) {
      expect(detail).not.toMatch(/whoever runs/);
      expect(detail).toMatch(/^Owners keep .+\. Ask one of them/);
    }
  });
});
