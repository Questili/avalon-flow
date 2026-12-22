import {
  AVALON_SPACE_HOME_SLOTS,
  AVALON_SPACE_NATIVE_SLOTS,
  AvalonSpaceBody,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceOp,
  type AvalonSpaceSlot,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  blankSpace,
  composeHome,
  nativeSlots,
  ownerSlot,
  projectSlots,
  protectedSlots,
} from "./composition.ts";
import { applyOps } from "./patch.ts";
import { AVALON_SPACE_PRESETS } from "./presets.ts";

const BUILTIN_IDS = ["prospects", "tasks", "projects", "clients", "money"] as const;
const HOME_KINDS = ["tasks", "projects", "clients", "money"] as const;

const FIELDS: Record<string, ReadonlyArray<AvalonSpaceField>> = {
  clients: [
    { name: "title", label: "Name", kind: "text", writes: true },
    { name: "kind", label: "Kind", kind: "choice", options: [], writes: true },
    { name: "source", label: "Source", kind: "text", writes: true },
    { name: "owner", label: "Owner", kind: "person", writes: true },
    { name: "notes", label: "Notes", kind: "text", writes: true },
    { name: "updated", label: "Updated", kind: "date", writes: false },
  ],
  deals: [
    { name: "title", label: "Deal", kind: "text", writes: true },
    { name: "stage", label: "Stage", kind: "choice", options: [], writes: true },
    { name: "value", label: "Value", kind: "money", writes: true },
    { name: "expected", label: "Expected", kind: "date", writes: true },
    { name: "party", label: "Company", kind: "link", writes: true },
    { name: "owner", label: "Owner", kind: "person", writes: true },
  ],
  work: [
    { name: "title", label: "Title", kind: "text", writes: true },
    { name: "owner", label: "Owner", kind: "person", writes: true },
    { name: "state", label: "State", kind: "choice", options: [], writes: true },
    { name: "due", label: "Due", kind: "date", writes: true },
    { name: "updated", label: "Updated", kind: "date", writes: false },
  ],
  projects: [
    { name: "title", label: "Title", kind: "text", writes: true },
    { name: "owner", label: "Owner", kind: "person", writes: true },
    { name: "state", label: "State", kind: "choice", options: [], writes: true },
    { name: "due", label: "Due", kind: "date", writes: true },
    { name: "updated", label: "Updated", kind: "date", writes: false },
  ],
  invoices: [
    { name: "title", label: "Title", kind: "text", writes: true },
    { name: "state", label: "State", kind: "choice", options: [], writes: true },
    { name: "due", label: "Due", kind: "date", writes: true },
    { name: "amount", label: "Amount", kind: "money", writes: true },
    { name: "owner", label: "Owner", kind: "person", writes: true },
    { name: "updated", label: "Updated", kind: "date", writes: false },
  ],
};

const fieldsOf = (list: AvalonSpaceList) => FIELDS[list];
const decodeBody = Schema.decodeUnknownSync(AvalonSpaceBody);

// The ops Chief would send to build a definition on a blank space.
const rebuildOps = (body: AvalonSpaceBody): ReadonlyArray<AvalonSpaceOp> =>
  body.pages.flatMap(({ id, blocks, ...rest }) => [
    ...(id === "home" ? [] : [{ op: "page.add" as const, page: { id, ...rest } }]),
    ...blocks.map((part) => ({ op: "add" as const, into: id, part: { ...part } })),
  ]);

describe("built-in homes", () => {
  it("places every native slot once and gates only Money's owner slots", () => {
    const slots = HOME_KINDS.flatMap((kind) =>
      AVALON_SPACE_HOME_SLOTS[kind].map(({ slot }) => slot),
    );
    expect(slots.toSorted()).toEqual(Object.keys(AVALON_SPACE_NATIVE_SLOTS).toSorted());
    expect(slots.filter(ownerSlot)).toEqual([
      "moneyBank",
      "bankAlerts",
      "bankStatement",
      "moneyRecent",
      "moneyPartners",
    ]);
  });

  it("rebuilds all five shipped spaces from a blank space with Chief's ops", () => {
    expect(Object.keys(AVALON_SPACE_PRESETS)).toEqual(BUILTIN_IDS);
    for (const id of BUILTIN_IDS) {
      const preset = AVALON_SPACE_PRESETS[id]!;
      // Revision 0 stays the uncomposed preset, so reading it never rewrites anything.
      expect(preset.composed).toBeUndefined();
      expect(decodeBody(preset)).toEqual(preset);

      const expanded = composeHome(id, preset);
      expect(composeHome(id, expanded)).toBe(expanded);
      const rebuilt = applyOps(blankSpace(preset.name), rebuildOps(expanded), fieldsOf);
      expect(rebuilt.ok).toBe(true);
      if (!rebuilt.ok) continue;
      expect(rebuilt.body.pages).toEqual(expanded.pages);

      if (id === "prospects") {
        expect(expanded).toBe(preset);
        expect(rebuilt.body.pages.map((page) => page.id)).toEqual(["home", "prospect", "deal"]);
        continue;
      }
      expect(rebuilt.body).toEqual(expanded);
      const home = rebuilt.body.pages.find((page) => page.id === "home")!;
      // The starter list stays hidden so it never doubles the native slot.
      expect(home.blocks.find((block) => block.id === "entries")?.hidden).toBe(true);
      expect(
        home.blocks
          .filter((block): block is AvalonSpaceSlot => block.type === "slot" && !block.hidden)
          .map((block) => block.slot),
      ).toEqual(AVALON_SPACE_HOME_SLOTS[id].map(({ slot }) => slot));
      expect(rebuilt.body.pages.some((page) => page.id === "entry" && page.param === "key")).toBe(
        true,
      );
    }
  });

  it("carries hidden parts, titles, id collisions and team copies into the composed home", () => {
    const money = composeHome("money", {
      ...AVALON_SPACE_PRESETS.money!,
      hiddenParts: ["bank", "owed", "entries"],
    });
    expect(money.hiddenParts).toBeUndefined();
    const moneyHome = money.pages[0]!.blocks;
    expect(moneyHome.filter((block) => block.hidden).map((block) => block.id)).toEqual([
      "entries",
      "money-bank",
      "bank-alerts",
      "bank-statement",
      "money-owed",
    ]);
    expect(
      moneyHome.flatMap((block) => (block.type === "slot" && block.when ? [block.id] : [])),
    ).toEqual(["bank-alerts", "bank-statement"]);
    expect(moneyHome.some((block) => block.type === "slot" && block.title)).toBe(false);

    const tasks = composeHome("tasks", { ...AVALON_SPACE_PRESETS.tasks!, hiddenParts: [] });
    expect(
      tasks.pages[0]!.blocks.map((block) => [block.id, block.title ?? null, block.hidden]),
    ).toEqual([
      ["entries", "Tasks", undefined],
      ["task-queue", "Task queue", undefined],
    ]);

    const colliding = composeHome("tasks", {
      ...AVALON_SPACE_PRESETS.tasks!,
      pages: [
        {
          id: "home",
          blocks: [
            ...AVALON_SPACE_PRESETS.tasks!.pages[0]!.blocks,
            { type: "figure", id: "task-queue", source: { list: "work" }, agg: { op: "count" } },
          ],
        },
        AVALON_SPACE_PRESETS.tasks!.pages[1]!,
      ],
    });
    expect(colliding.pages[0]!.blocks.map((block) => block.id)).toEqual([
      "entries",
      "task-queue",
      "task-queue-2",
    ]);

    // A team copy is known by its record page, not its id or title.
    const team = composeHome("team-finance1234567890", {
      ...AVALON_SPACE_PRESETS.money!,
      name: "Finance Team",
    });
    expect(nativeSlots(team)).toEqual(AVALON_SPACE_HOME_SLOTS.money.map(({ slot }) => slot));
  });

  it("keeps owner slots out of a non-owner's Money and protects them on edits", () => {
    const expanded = composeHome("money", AVALON_SPACE_PRESETS.money!);
    const allowed = new Set(nativeSlots(expanded).filter((slot) => !ownerSlot(slot)));
    const projected = projectSlots(expanded, allowed);
    expect(nativeSlots(projected)).toEqual([
      "moneyActions",
      "moneyLedgers",
      "moneyOwed",
      "moneyLook",
      "moneyFolds",
    ]);
    expect(protectedSlots(expanded)).not.toEqual(protectedSlots(projected));
    expect(protectedSlots({ ...expanded, name: "Company Money" })).toEqual(
      protectedSlots(expanded),
    );
  });
});
