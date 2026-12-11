import { describe, expect, it } from "vite-plus/test";

import { KIN_SENT_CLEAR_MS, kinUnsentChange, kinUnsentText } from "./kinUnsentText";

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

describe("kinUnsentChange", () => {
  // With the keyboard's word in progress the field also dropped the trimmed value, and the next
  // change brought the sent words back once the watch had ended: "Again 11", "Again 11Again 12".
  it("keeps watching while changes still carry the sent words, and stops at the first that doesn't", () => {
    const first = kinUnsentChange("Again 11A", { text: "Again 11", at: 1_000 }, true, 1_100);
    expect(first.text).toBe("A");
    // Past the first half second, yet still within one of the last trim.
    const second = kinUnsentChange("Again 11Ag", first.sent, true, 1_550);
    expect(second.text).toBe("Ag");
    const third = kinUnsentChange("Aga", second.sent, true, 1_600);
    expect(third).toEqual({ text: "Aga", sent: null });
  });
});
