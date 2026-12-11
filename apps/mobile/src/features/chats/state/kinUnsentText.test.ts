import { describe, expect, it } from "vite-plus/test";

import { KIN_SENT_CLEAR_MS, kinUnsentText } from "./kinUnsentText";

const sent = (text: string) => ({ text, at: 1_000 });

describe("kinUnsentText", () => {
  // The Android walk: twenty quick sends merged drafts, sent one twice and lost letters, because
  // the field kept the sent words when its clearing was dropped.
  it("drops the sent words the field still holds just after the send, keeping what was typed", () => {
    expect(kinUnsentText("Rapid 8Rapid 9", sent("Rapid 8"), 1_200, true)).toBe("Rapid 9");
  });

  it("leaves the field alone once its clearing landed", () => {
    expect(kinUnsentText("R", sent("Rapid 8"), 1_100, true)).toBe("R");
    expect(kinUnsentText("Rapid 9", null, 1_100, true)).toBe("Rapid 9");
  });

  it("keeps the sent words typed again on their own", () => {
    expect(kinUnsentText("ok", sent("ok"), 1_100, true)).toBe("ok");
  });

  // The review: a suggested word or a paste arrives in one change; sent "No", then "Nothing".
  it("keeps a whole word or paste that starts with the sent words once the moment has passed", () => {
    expect(kinUnsentText("Nothing", sent("No"), 1_000 + KIN_SENT_CLEAR_MS, true)).toBe("Nothing");
    expect(kinUnsentText("ok great", sent("ok"), 3_000, true)).toBe("ok great");
  });

  it("never trims on iOS, whose field hands its text over on Send", () => {
    expect(kinUnsentText("Nothing", sent("No"), 1_100, false)).toBe("Nothing");
  });
});
