import {
  AvalonAgentId,
  type AvalonMessageLink,
  type AvalonTurnChange,
  type AvalonTurnChanges,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonTurnReceiptLine,
  avalonTurnReceiptRows,
  avalonTurnReceiptTarget,
} from "./avalonTurnReceipt.ts";

// Invented entries only.
const item = (
  key: string,
  seq: number,
  extra: Partial<AvalonTurnChange> = {},
): AvalonTurnChange => ({
  key,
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

  it.each([
    ["a task", "W-1", "task", undefined, { key: "W-1", kind: "task" }],
    ["a milestone", "M-1", "task", undefined, { key: "M-1", kind: "task" }],
    ["a client", "C-1", "client", undefined, { key: "C-1", kind: "client" }],
    ["a project", "P-1", "project", undefined, { key: "P-1", kind: "project" }],
    ["a doc", "D-1", "doc", undefined, { key: "D-1", kind: "doc" }],
    ["a deal", "DL-1", "entry", undefined, { key: "DL-1", kind: "entry" }],
    ["a list's entry", "INV-1", "entry", undefined, { key: "INV-1", kind: "entry" }],
    ["a contact, at its client", "CT-4", "entry", "C-2", { key: "C-2", kind: "client" }],
  ] as const)("opens %s where it lives", (_name, key, kind, party, opens) => {
    const [row] = avalonTurnReceiptRows(
      turn([item(key, 1, { kind, ...(party === undefined ? {} : { party }) })]),
    ).rows;
    expect(avalonTurnReceiptTarget(row!, undefined)).toEqual({ _tag: "record", ...opens });
  });

  it.each([
    ["the change's own kind", "client", "client"],
    ["the reply's link, from an older host", undefined, "project"],
  ] as const)("opens as %s", (_name, kind, opens) => {
    const links: ReadonlyArray<AvalonMessageLink> = [
      { text: "C-1", to: { _tag: "record", key: "C-1", kind: "project" }, note: null },
    ];
    expect(
      avalonTurnReceiptTarget(item("C-1", 1, kind === undefined ? {} : { kind }), links),
    ).toEqual({ _tag: "record", key: "C-1", kind: opens });
  });

  it("opens an entry nothing names in the task sheet", () => {
    expect(avalonTurnReceiptTarget(item("C-1", 1), undefined)).toEqual({
      _tag: "record",
      key: "C-1",
      kind: "task",
    });
  });
});
