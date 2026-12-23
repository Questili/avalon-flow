import { AvalonAgentId, type AvalonTurnChange, type AvalonTurnChanges } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonTurnReceiptLine, avalonTurnReceiptRows } from "./avalonTurnReceipt.ts";

// Invented entries only.
const item = (
  key: string,
  seq: number,
  extra: Partial<AvalonTurnChange> = {},
): AvalonTurnChange => ({
  key,
  kind: "doc",
  title: `Invented ${key}`,
  what: "created",
  change: { agentId: AvalonAgentId.make("finance"), seq },
  undoable: true,
  undone: false,
  ...extra,
});
const turn = (items: ReadonlyArray<AvalonTurnChange>, count = items.length): AvalonTurnChanges => ({
  count,
  items,
  more: count - items.length,
});

describe("a turn's receipt", () => {
  it.each([
    ["an older host", undefined, null],
    ["nothing changed", turn([]), null],
    ["one entry", turn([item("W-25", 1)]), "Changed Invented W-25"],
    ["one entry twice", turn([item("W-25", 1), item("W-25", 2)]), "Changed Invented W-25"],
    [
      "two entries",
      turn([item("W-25", 1), item("W-26", 2)]),
      "Changed Invented W-25 and Invented W-26",
    ],
    [
      "three entries",
      turn([item("W-25", 1), item("W-26", 2), item("W-27", 3)]),
      "Changed Invented W-25, Invented W-26 and 1 more",
    ],
    [
      "more than it lists",
      turn(
        [1, 2, 3, 4, 5].map((seq) => item(`W-${seq}`, seq)),
        7,
      ),
      "Changed Invented W-1, Invented W-2 and 5 more",
    ],
    [
      "falls back to key when title is blank",
      turn([item("W-9", 1, { title: "  " })]),
      "Changed W-9",
    ],
  ])("%s", (_name, receipt, line) => {
    expect(avalonTurnReceiptLine(receipt)).toBe(line);
  });

  it("lists each change with whether it can still be put back", () => {
    const receipt = turn(
      [
        item("W-25", 1),
        item("W-26", 2, { what: "given to Finance", undoable: false, undone: true }),
        item("W-27", 3, { what: "notes changed", undoable: false }),
      ],
      5,
    );
    const { rows, more } = avalonTurnReceiptRows(receipt);
    expect(rows.map((row) => [row.key, row.what, row.undo])).toEqual([
      ["W-25", "created", "undo"],
      ["W-26", "given to Finance", "undone"],
      ["W-27", "notes changed", "none"],
    ]);
    expect(rows[0]!.change).toEqual({ agentId: "finance", seq: 1 });
    expect(more).toBe("2 more changes");
    expect(avalonTurnReceiptRows(turn([item("W-1", 1)], 2)).more).toBe("1 more change");
    expect(avalonTurnReceiptRows(undefined)).toEqual({ rows: [], more: null });
  });

  it("says where each change opens: a record in its Space, a doc in Files", () => {
    const { rows } = avalonTurnReceiptRows(
      turn([item("tasks:1", 1, { kind: "record", space: "tasks" }), item("D-1", 2)]),
    );
    expect(rows.map(({ key, kind, space }) => [key, kind, space])).toEqual([
      ["tasks:1", "record", "tasks"],
      ["D-1", "doc", undefined],
    ]);
  });
});
