import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_SIDE_EMPTY,
  avalonSideActive,
  avalonSideClose,
  avalonSideIdOf,
  avalonSideOpen,
  avalonSideScope,
  avalonSideShown,
  avalonSideSurface,
  type AvalonSideItem,
  type AvalonSideState,
} from "./avalonSidePanelState";

// Invented Ambermill records only.
const here = avalonSideScope("env-a", "ambermill");
const docAt = (key: string, title: string): AvalonSideItem => ({
  kind: "doc",
  key,
  title,
  where: { doc: key as never },
});
const invoice = docAt("D-1", "INV/26-27/004");
const task = docAt("D-2", "Onboarding copy");
const doc: AvalonSideItem = {
  kind: "doc",
  key: "D-7",
  title: "Winning customers",
  where: { doc: "D-7" as never },
};
const openAll = (items: ReadonlyArray<AvalonSideItem>, from: AvalonSideState = AVALON_SIDE_EMPTY) =>
  items.reduce((state, item) => avalonSideOpen(state, here, item), from);

describe("the panel beside a chat", () => {
  it("adds each record once, as the front tab, in the order opened", () => {
    const three = openAll([invoice, task, doc]);
    expect(three.items.map((one) => one.key)).toEqual(["D-1", "D-2", "D-7"]);
    expect(avalonSideActive(three)).toBe(doc);
    const again = avalonSideOpen(three, here, invoice);
    expect(again.items).toHaveLength(3);
    expect(avalonSideActive(again)).toBe(invoice);
  });

  it("keeps the front tab when another closes, and falls back to the last left", () => {
    const three = avalonSideOpen(openAll([invoice, task, doc]), here, task);
    expect(avalonSideActive(avalonSideClose(three, new Set(["doc:D-7"])))).toBe(task);
    expect(avalonSideActive(avalonSideClose(three, new Set(["doc:D-2"])))).toBe(doc);
    expect(avalonSideClose(three, new Set(["doc:D-1", "doc:D-2", "doc:D-7"])).items).toEqual([]);
  });

  it("shows another host's or company's tabs nowhere, and a new open there starts afresh", () => {
    const a = openAll([invoice, task]);
    const otherHost = avalonSideScope("env-b", "ambermill");
    const otherCompany = avalonSideScope("env-a", "juniper");
    expect(avalonSideShown(a, otherHost).items).toEqual([]);
    expect(avalonSideShown(a, otherCompany).items).toEqual([]);
    // The same key on host B is B's doc under B's own title, not A's.
    const b = avalonSideOpen(a, otherHost, docAt("D-1", "Their own"));
    expect(avalonSideShown(b, otherHost).items).toEqual([docAt("D-1", "Their own")]);
    expect(avalonSideShown(b, here).items).toEqual([]);
  });

  it("keeps a doc's history or changes in its own tab", () => {
    const history = { ...doc, where: { doc: "D-7" as never, history: true } } as AvalonSideItem;
    const state = avalonSideOpen(openAll([invoice, doc]), here, history);
    expect(state.items).toHaveLength(2);
    expect(avalonSideActive(state)).toEqual(history);
  });

  it("names a tab by its whole title, slashes kept, with no file path to copy", () => {
    const surface = avalonSideSurface(invoice);
    expect(surface.title).toBe("INV/26-27/004");
    expect(surface.attachment).toBeDefined();
    expect(avalonSideIdOf(surface)).toBe("doc:D-1");
  });
});
