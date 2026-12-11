import { describe, expect, it } from "vite-plus/test";

import { kinUnsentText } from "./kinUnsentText";

describe("kinUnsentText", () => {
  // The Android walk: twenty quick sends merged drafts, sent one twice and lost letters, because
  // the field kept the sent words when its clearing was dropped.
  it("drops the sent words the field still holds, keeping what was typed after", () => {
    expect(kinUnsentText("Rapid 8Rapid 9", "Rapid 8")).toBe("Rapid 9");
  });

  it("leaves the field alone once its clearing landed", () => {
    expect(kinUnsentText("R", "Rapid 8")).toBe("R");
    expect(kinUnsentText("Rapid 9", null)).toBe("Rapid 9");
  });

  it("keeps the sent words typed again on their own", () => {
    expect(kinUnsentText("ok", "ok")).toBe("ok");
  });
});
