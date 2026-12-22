import { describe, expect, it } from "vite-plus/test";

import { avalonRestoredDraft, avalonUnsentChange, type AvalonSentWords } from "./avalonUnsentText";

const sent = (text: string, at = 1_000): AvalonSentWords => ({ text, at, seen: text });

it("undoing a deletion keeps the original text and what was typed in the meantime", () => {
  const body = "  First\nsecond  ";
  expect(avalonRestoredDraft(body, "")).toBe(body);
  expect(avalonRestoredDraft(body, " New draft\n")).toBe("  First\nsecond  \n\n New draft\n");
  expect(avalonRestoredDraft(body, "  ")).toBe("  First\nsecond  \n\n  ");
});

describe("avalonUnsentChange", () => {
  // The Android walk: twenty quick sends merged drafts, sent one twice and lost letters, because
  // the field kept the sent words when its clearing was dropped.
  it("drops the sent words the field still holds just after the send, keeping what was typed", () => {
    expect(avalonUnsentChange("Rapid 8Rapid 9", sent("Rapid 8"), true, 1_200).text).toBe("Rapid 9");
  });

  it("leaves the field alone once its clearing landed", () => {
    expect(avalonUnsentChange("R", sent("Rapid 8"), true, 1_100)).toEqual({
      text: "R",
      sent: null,
    });
    expect(avalonUnsentChange("Rapid 9", null, true, 1_100).text).toBe("Rapid 9");
  });

  it("keeps the sent words typed again on their own", () => {
    expect(avalonUnsentChange("ok", sent("ok"), true, 1_100).text).toBe("ok");
  });

  it("keeps a whole word or paste that starts with the sent words once the moment has passed", () => {
    expect(avalonUnsentChange("Nothing", sent("No"), true, 1_500).text).toBe("Nothing");
    expect(avalonUnsentChange("ok great", sent("ok"), true, 3_000).text).toBe("ok great");
  });

  it("never trims on iOS, whose field hands its text over on Send", () => {
    expect(avalonUnsentChange("Nothing", sent("No"), false, 1_100).text).toBe("Nothing");
  });

  // With the keyboard's word in progress the field also dropped the trimmed value.
  it("follows a field that drops the trimmed value too, and stops when it takes one", () => {
    const first = avalonUnsentChange("Again 11A", sent("Again 11"), true, 1_100);
    expect(first.text).toBe("A");
    const second = avalonUnsentChange("Again 11Ag", first.sent, true, 1_200);
    expect(second.text).toBe("Ag");
    expect(avalonUnsentChange("Aga", second.sent, true, 1_300)).toEqual({
      text: "Aga",
      sent: null,
    });
  });

  // The round-two review: send "ha", a suggestion gives "haha", then "h" is typed.
  it("loses nothing past the first allowed trim when the field took it", () => {
    const first = avalonUnsentChange("haha", sent("ha", 0), true, 100);
    expect(first.text).toBe("ha");
    expect(avalonUnsentChange("hah", first.sent, true, 200)).toEqual({ text: "hah", sent: null });
  });

  it("trims nothing once 500 ms have passed since Send, however often it trimmed before", () => {
    const first = avalonUnsentChange("Again 11A", sent("Again 11", 0), true, 100);
    expect(first.text).toBe("A");
    expect(avalonUnsentChange("Again 11Ag", first.sent, true, 500).text).toBe("Again 11Ag");
  });

  // The review: a refused send's words put back in the box, then one more letter. The box ends
  // the watch whenever the app writes words into it, so the next change meets none.
  it("keeps a put-back draft and the letter typed after it", () => {
    expect(avalonUnsentChange("Rent for March!", null, true, 1_100).text).toBe("Rent for March!");
  });
});
