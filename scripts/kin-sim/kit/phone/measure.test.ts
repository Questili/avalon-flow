import { describe, expect, it } from "vite-plus/test";
import { measurePhone } from "./measure.ts";
import { motionAction } from "./record.ts";

describe("phone measuring kit", () => {
  it("requires a bound agent-device launcher and local Metro port", async () => {
    await expect(
      measurePhone(["--out", "/private/tmp/invalid", "--agent-device", "agent-device"]),
    ).rejects.toThrow("absolute bound launcher");
  });

  it("passes a tokenized action to the device, not a shell command", () => {
    expect(motionAction("press @e4", "keyboard-open")).toEqual({
      args: ["press", "@e4"],
      kind: "keyboard-open",
    });
    expect(() => motionAction("record start elsewhere")).toThrow("one device action");
  });
});
