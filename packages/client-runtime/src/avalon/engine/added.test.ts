import { expect, it } from "vite-plus/test";

import {
  AVALON_ADD_ROUNDS,
  avalonAddNext,
  avalonAddTakenBack,
  avalonAdded,
  type AvalonAdded,
} from "./added.ts";

const add = (id: string, seq: number): AvalonAdded =>
  avalonAdded(
    { do: "add", kind: "items", with: {} },
    { _tag: "done", seq, wrote: [{ id, kind: "items", rev: 1 }] },
  )!;

it("has no way back where any of what was added is there to stay", () => {
  const command = { do: "add", kind: "items", with: {}, paid: true } as const;
  const wrote = (final?: true) => [
    { id: "items:1", kind: "items", rev: 1 },
    { id: "payments:1", kind: "payments", rev: 1, ...(final && { final }) },
  ];
  expect(avalonAdded(command, { _tag: "done", seq: 1, wrote: wrote() })?.back).toHaveLength(2);
  const stays = avalonAdded(command, { _tag: "done", seq: 1, wrote: wrote(true) });
  expect(stays).toBeUndefined();

  // Counted, and never leaves the Undo of the one before it standing in its place.
  const first = add("items:1", 401);
  const last = add("items:3", 403);
  const two = avalonAddNext(avalonAddNext(AVALON_ADD_ROUNDS, first), stays);
  expect(two.added).toHaveLength(2);
  expect(two.added.at(-1)).toBeUndefined();
  const three = avalonAddNext(two, last);
  expect(three.added).toHaveLength(3);
  expect(three.added.at(-1)).toBe(last);
  expect(avalonAddTakenBack(three, last).added).toEqual([first, undefined]);
});

it("starts the fields over for the next add only, and takes back the last one first", () => {
  const blue = add("items:1", 401);
  const red = add("items:2", 402);
  const both = avalonAddNext(avalonAddNext(AVALON_ADD_ROUNDS, blue), red);
  expect(both.round).toBe(2);
  expect(both.added.at(-1)).toEqual({
    made: { id: "items:2", kind: "items", rev: 1 },
    back: [{ do: "reverse", id: "items:2" }],
    seq: 402,
  });
  // Undo may come halfway through typing the next one, which keeps its fields.
  const one = avalonAddTakenBack(both, red);
  expect(one).toEqual({ round: 2, added: [blue] });
  expect(avalonAddTakenBack(one, blue).added).toEqual([]);
});
