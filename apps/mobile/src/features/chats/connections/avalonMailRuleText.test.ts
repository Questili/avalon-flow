import { describe, expect, it } from "vite-plus/test";

import { avalonPhoneBreakable } from "./avalonMailRuleText";

const ZWSP = String.fromCharCode(0x200b);

describe("the phone's mail rule text", () => {
  it("marks the only places an address may wrap: after @ and after a dot inside a word", () => {
    expect(avalonPhoneBreakable("From orders@junipercold.example, with a file")).toBe(
      `From orders@${ZWSP}junipercold.${ZWSP}example, with a file`,
    );
    expect(avalonPhoneBreakable("Paused by an owner.")).toBe("Paused by an owner.");
  });
});
