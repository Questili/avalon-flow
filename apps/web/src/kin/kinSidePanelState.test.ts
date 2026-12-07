import { describe, expect, it } from "vite-plus/test";

import {
  KIN_SIDE_EMPTY,
  kinSideActive,
  kinSideClose,
  kinSideIdOf,
  kinSideOpen,
  kinSideScope,
  kinSideShown,
  kinSideSurface,
  type KinSideItem,
  type KinSideState,
} from "./kinSidePanelState";

// Invented Ambermill records only.
const here = kinSideScope("env-a", "ambermill");
const invoice: KinSideItem = { kind: "record", key: "INV-1", title: "INV/26-27/004" };
const task: KinSideItem = { kind: "record", key: "W-2", title: "Onboarding copy" };
const doc: KinSideItem = {
  kind: "doc",
  key: "D-7",
  title: "Winning customers",
  where: { doc: "D-7" as never },
};
const openAll = (items: ReadonlyArray<KinSideItem>, from: KinSideState = KIN_SIDE_EMPTY) =>
  items.reduce((state, item) => kinSideOpen(state, here, item), from);

describe("the panel beside a chat", () => {
  it("adds each record once, as the front tab, in the order opened", () => {
    const three = openAll([invoice, task, doc]);
    expect(three.items.map((one) => one.key)).toEqual(["INV-1", "W-2", "D-7"]);
    expect(kinSideActive(three)).toBe(doc);
    const again = kinSideOpen(three, here, invoice);
    expect(again.items).toHaveLength(3);
    expect(kinSideActive(again)).toBe(invoice);
  });

  it("keeps the front tab when another closes, and falls back to the last left", () => {
    const three = kinSideOpen(openAll([invoice, task, doc]), here, task);
    expect(kinSideActive(kinSideClose(three, new Set(["doc:D-7"])))).toBe(task);
    expect(kinSideActive(kinSideClose(three, new Set(["record:W-2"])))).toBe(doc);
    expect(kinSideClose(three, new Set(["record:INV-1", "record:W-2", "doc:D-7"])).items).toEqual(
      [],
    );
  });

  it("shows another host's or company's tabs nowhere, and a new open there starts afresh", () => {
    const a = openAll([invoice, task]);
    const otherHost = kinSideScope("env-b", "ambermill");
    const otherCompany = kinSideScope("env-a", "juniper");
    expect(kinSideShown(a, otherHost).items).toEqual([]);
    expect(kinSideShown(a, otherCompany).items).toEqual([]);
    // The same key on host B is B's record under B's own title, not A's.
    const b = kinSideOpen(a, otherHost, { kind: "record", key: "INV-1", title: "INV-1" });
    expect(kinSideShown(b, otherHost).items).toEqual([
      { kind: "record", key: "INV-1", title: "INV-1" },
    ]);
    expect(kinSideShown(b, here).items).toEqual([]);
  });

  it("keeps a doc's history or changes in its own tab", () => {
    const history = { ...doc, where: { doc: "D-7" as never, history: true } } as KinSideItem;
    const state = kinSideOpen(openAll([invoice, doc]), here, history);
    expect(state.items).toHaveLength(2);
    expect(kinSideActive(state)).toEqual(history);
  });

  it("names a tab by its whole title, slashes kept, with no file path to copy", () => {
    const surface = kinSideSurface(invoice);
    expect(surface.title).toBe("INV/26-27/004");
    expect(surface.attachment).toBeDefined();
    expect(kinSideIdOf(surface)).toBe("record:INV-1");
  });
});
