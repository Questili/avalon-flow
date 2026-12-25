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
