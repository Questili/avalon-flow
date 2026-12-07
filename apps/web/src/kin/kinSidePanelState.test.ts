import { KinRecordKey } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_SIDE_EMPTY,
  kinSideClose,
  kinSideKeyOf,
  kinSideOpen,
  kinSideSurface,
} from "./kinSidePanelState";

// Invented Ambermill records only.
const invoice = {
  kind: "record" as const,
  key: KinRecordKey.make("INV-1"),
  title: "INV/26-27/004",
};
const task = { kind: "record" as const, key: KinRecordKey.make("W-2"), title: "Onboarding copy" };
const doc = { kind: "doc" as const, key: KinRecordKey.make("D-7"), title: "Winning customers" };

describe("the panel beside a chat", () => {
  it("adds each record once, as the front tab, in the order opened", () => {
    const three = [invoice, task, doc].reduce(kinSideOpen, KIN_SIDE_EMPTY);
    expect(three.items.map((one) => one.key)).toEqual(["INV-1", "W-2", "D-7"]);
    expect(three.active).toBe("D-7");
    const again = kinSideOpen(three, invoice);
    expect(again.items).toHaveLength(3);
    expect(again.active).toBe("INV-1");
  });

  it("keeps the front tab when another closes, and falls back to the last left", () => {
    const three = kinSideOpen([invoice, task, doc].reduce(kinSideOpen, KIN_SIDE_EMPTY), task);
    expect(kinSideClose(three, new Set(["D-7"])).active).toBe("W-2");
    expect(kinSideClose(three, new Set(["W-2"])).active).toBe("D-7");
    expect(kinSideClose(three, new Set(["INV-1", "W-2", "D-7"]))).toEqual(KIN_SIDE_EMPTY);
  });

  it("names a tab by its whole title, a number's slashes included, and reads its key back", () => {
    const surface = kinSideSurface(invoice);
    expect(surface.relativePath.split(/[/\\]/).at(-1)).toBe("INV∕26-27∕004");
    expect(kinSideKeyOf(surface)).toBe("INV-1");
  });
});
