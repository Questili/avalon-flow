import type { AvalonEngineAdjustView } from "@t3tools/contracts/avalonEngineAdjust";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import { avalonAdjustCarried, avalonAdjustReplaces } from "./adjustCarry.ts";
import {
  avalonAddStep,
  avalonAdjustEdits,
  avalonAdjustPatch,
  avalonRemoveStep,
  avalonSetNumber,
  type AvalonAdjustKindEdits,
} from "./adjustEdit.ts";
import { avalonAppLinkCarried } from "./appLinkForm.ts";
import { avalonAdjustReplaceAsk } from "./manageCopy.ts";

const step = (id: string, label: string, records: number, done = false) => ({
  id,
  label,
  locks: false,
  records,
  pinned: done,
  done,
  canReceive: !done,
});
const view: AvalonEngineAdjustView = {
  space: "plants",
  name: "Plants",
  version: 1,
  draftWaits: false,
  kinds: [
    {
      kind: "plants",
      one: "Plant",
      many: "Plants",
      add: "New plant",
      posted: false,
      records: 3,
      stages: [step("seed", "Seed", 2), step("potted", "Potted", 1), step("sold", "Sold", 0, true)],
      fields: [],
      moves: [],
      numbers: [
        {
          id: "rule:tall:0",
          where: "rule",
          name: "tall",
          label: "At most 1.5 m tall.",
          say: "At most 1.5 m tall.",
          value: 1.5,
          formula: "height <= 1.5",
        },
      ],
    },
  ],
  screens: [],
};
const [kind] = view.kinds;

function patched(edit: (was: AvalonAdjustKindEdits) => AvalonAdjustKindEdits) {
  const edits = avalonAdjustEdits(view);
  return avalonAdjustPatch(view, { ...edits, kinds: { plants: edit(edits.kinds.plants!) } });
}

it("takes a blank line as no change, never as a step to remove or a zero", () => {
  expect(patched((was) => was)).toBeNull();
  expect(
    patched((was) => ({
      ...avalonSetNumber(kind!.numbers[0]!, was, ""),
      one: " ",
      stages: was.stages.map((one) => (one.id === "potted" ? { ...one, label: "" } : one)),
    })),
  ).toBeNull();
});

it("adds a step before the ones that finish, and sends a removed step's records on", () => {
  const typed = (was: AvalonAdjustKindEdits) => ({ ...was, newStep: " Shelf " });
  // One left in its box when the owner saves is added too.
  expect(patched((was) => avalonRemoveStep(kind!, typed(was), "id:seed"))).toEqual(
    patched((was) => avalonRemoveStep(kind!, avalonAddStep(kind!, typed(was)), "id:seed")),
  );
  expect(
    patched((was) => avalonRemoveStep(kind!, avalonAddStep(kind!, typed(was)), "id:seed")),
  ).toEqual({
    kinds: [
      {
        kind: "plants",
        stages: [
          { id: "potted", label: "Potted" },
          { label: "Shelf" },
          { id: "sold", label: "Sold" },
        ],
        stageMoves: [{ from: "seed", to: "potted" }],
      },
    ],
  });
});

it("says a rule's new number in its message, through every key typed, until that is rewritten", () => {
  const [number] = kind!.numbers;
  const typed = ["", "2", "2.", "2.7"].reduce(
    (was, value) => avalonSetNumber(number!, was, value),
    avalonAdjustEdits(view).kinds.plants!,
  );
  expect(typed.numbers[number!.id]).toEqual({ value: "2.7", say: "At most 2.7 m tall." });
  const mine = { ...typed, numbers: { [number!.id]: { value: "2.7", say: "Too tall." } } };
  expect(avalonSetNumber(number!, mine, "3").numbers[number!.id]?.say).toBe("Too tall.");
});

it("keeps what an owner typed when someone else's version goes live, with what that changed", () => {
  const was: AvalonEngineAdjustView = {
    ...view,
    screens: [
      {
        screen: "home",
        label: "Plants",
        blocks: [
          {
            id: "all",
            label: "All plants",
            kind: "plants",
            mode: "list",
            shown: ["name", "height"],
            available: ["name", "height", "soil", "sun"].map((name) => ({ name, label: name })),
          },
        ],
      },
    ],
  };
  const typed = avalonAdjustEdits(was);
  const mine = typed.kinds.plants!;
  const edits = {
    ...typed,
    name: "Greenhouse",
    kinds: {
      plants: {
        ...mine,
        one: "Seedling",
        newStep: "Shelf",
        stages: mine.stages.map((one) =>
          one.id === "seed"
            ? { ...one, label: "Sown" }
            : one.id === "potted"
              ? { ...one, label: "In a pot" }
              : one,
        ),
      },
    },
    blocks: { "home\0all": { label: "All plants", shown: ["name", "height", "soil"] } },
  };
  const now: AvalonEngineAdjustView = {
    ...was,
    name: "Garden",
    version: 2,
    icon: "truck",
    kinds: [
      {
        ...kind!,
        many: "All plants",
        // Potted is gone, and there is a step nobody here has seen.
        stages: [
          step("seed", "Seed", 2),
          step("rooted", "Rooted", 0),
          step("sold", "Sold", 0, true),
        ],
      },
    ],
    screens: [
      {
        ...was.screens[0]!,
        blocks: [{ ...was.screens[0]!.blocks[0]!, shown: ["name", "sun"] }],
      },
    ],
  };
  const carried = avalonAdjustCarried(was, edits, now);
  expect(avalonAdjustPatch(now, carried.edits)).toEqual({
    name: "Greenhouse",
    kinds: [
      {
        kind: "plants",
        one: "Seedling",
        stages: [
          { id: "seed", label: "Sown" },
          { id: "rooted", label: "Rooted" },
          { label: "Shelf" },
          { id: "sold", label: "Sold" },
        ],
      },
    ],
    blocks: [{ screen: "home", block: "all", shown: ["name", "soil", "sun"] }],
  });
  expect(carried.edits.icon).toBe("truck");
  // A space that a keyboard added is no change, so it never stands in the way of another owner's.
  const spaced = avalonAdjustCarried(
    was,
    { ...typed, name: `${was.name} `, kinds: { plants: { ...mine, many: " Plants" } } },
    now,
  );
  expect(avalonAdjustPatch(now, spaced.edits)).toBeNull();
  expect(spaced.edits.name).toBe("Garden");
  // Both renamed the Space, and what they called the step that is gone can't be kept.
  expect(carried.moved).toEqual({ theirs: { name: "Garden" }, gone: ["Potted"] });

  // Once they have typed what is live, a save replaces nothing.
  expect(avalonAdjustReplaces(carried.moved.theirs, carried.edits, now)).toEqual({
    name: "Garden",
  });
  expect(
    avalonAdjustReplaces(carried.moved.theirs, { ...carried.edits, name: "Garden" }, now),
  ).toEqual({});
  // Their own save coming back after they typed on is no other owner, and adds no step twice.
  const saved: AvalonEngineAdjustView = {
    ...was,
    version: 2,
    name: "Greenhouse",
    kinds: [
      {
        ...kind!,
        one: "Seedling",
        stages: [
          step("seed", "Sown", 2),
          step("potted", "In a pot", 1),
          step("shelf", "Shelf", 0),
          step("sold", "Sold", 0, true),
        ],
      },
    ],
  };
  const own = avalonAdjustCarried(was, { ...edits, name: "Greenhouse 2" }, saved, edits);
  expect(own.moved).toEqual({ theirs: {}, gone: [] });
  expect(avalonAdjustPatch(saved, own.edits)).toMatchObject({ name: "Greenhouse 2" });
  expect(avalonAdjustPatch(saved, own.edits)?.kinds).toBeUndefined();
});

it("says the number that is live when two owners changed the same rule", () => {
  const rule = { ...kind!.numbers[0]!, label: "Limit", say: "Ask an owner first", value: 50_000 };
  const at = (version: number, value: number) => ({
    ...view,
    version,
    kinds: [{ ...kind!, numbers: [{ ...rule, value }] }],
  });
  const typed = avalonAdjustEdits(at(1, 50_000));
  const { moved } = avalonAdjustCarried(
    at(1, 50_000),
    { ...typed, kinds: { plants: avalonSetNumber(rule, typed.kinds.plants!, "60000") } },
    at(2, 10_000),
  );
  expect(avalonAdjustReplaceAsk(moved.theirs, "Meera", "en", mSource)).toMatchObject({
    title: "Replace what Meera changed?",
    detail: "Live now: “Ask an owner first” (10,000). Saving puts yours in its place.",
  });
});

it("keeps an app link's name and address each on its own", () => {
  const from = { name: "Crates", url: "https://old.example" };
  const fixed = { ...from, url: "https://new.example" };
  // One owner names it, another mends the address: the save holds both.
  expect(avalonAppLinkCarried(from, { ...from, name: "Yard" }, fixed)).toEqual({
    name: "Yard",
    url: "https://new.example",
    moved: "beside",
  });
  const mine = { ...from, url: "https://mine.example" };
  expect(avalonAppLinkCarried(from, mine, fixed)).toEqual({ ...mine, moved: "both" });
  expect(avalonAppLinkCarried(from, mine, { name: "", url: "" })).toEqual({
    ...mine,
    moved: "both",
  });
});
