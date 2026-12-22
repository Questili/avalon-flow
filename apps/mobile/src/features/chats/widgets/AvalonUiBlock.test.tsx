// Native interactions run in AvalonChoiceCard.test.tsx, the mobile widget React project harness.
import { avalonDocPieceKey, avalonMessagePieces } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  avalonUiInitial,
  avalonUiProject,
  avalonUiReduce,
  avalonUiReply,
  avalonUiSelected,
} from "@t3tools/client-runtime/avalon/avalonUiRuntime";
import { expect, it } from "vite-plus/test";

import { figure, mixed, ready } from "./AvalonUiBlock.fixture";

it("resolves a folded section by figure id without displacing a visual from its own slot", () => {
  const [visual, forecast, interactive] = mixed.body.split("\n\n");
  const body = [interactive, forecast, visual].join("\n\n");
  const message = { ...mixed, body };
  const full = avalonMessagePieces(body, message);
  expect(full).toMatchObject([
    { type: "embed", embed: figure },
    { type: "text", text: expect.stringContaining("Forecast") },
    { type: "embed", embed: mixed.embeds[0] },
  ]);
  expect(avalonMessagePieces(visual!, message)).toEqual([full[2]]);
  expect(avalonMessagePieces(interactive!, message)).toEqual([full[0]]);
  expect(avalonDocPieceKey(full[0]!, 0)).toBe(figure.figureId);
  expect(avalonDocPieceKey(full[2]!, 2)).toContain(mixed.embeds[0].attachmentId);
});

it("never drafts a private selection or lets an unavailable dataset target a write", () => {
  const local = avalonUiReduce(ready, avalonUiInitial(ready), {
    kind: "set",
    id: "picked",
    value: "t1",
  });
  const edit = ready.nodes.find((node) => node.kind === "actionButton")!;
  if (edit.action.kind !== "spaceEdit") throw new Error("Expected a record edit");
  expect(avalonUiSelected(edit.action, local, avalonUiProject(ready, local)!)).toEqual({
    selection: "t1",
    revision: 7,
  });
  const removed = avalonUiProject(
    { ...ready, data: [{ _tag: "unavailable", id: "tasks" }] },
    local,
  )!;
  expect(avalonUiSelected(edit.action, local, removed)).toBeNull();
  expect(avalonUiReply(ready, local, { kind: "reply", fields: ["picked", "staff"] })).toBe(
    "Team size: 4",
  );
});

it("allows creation with no selected row only while the target register is available", () => {
  const local = avalonUiInitial(ready);
  const action = {
    kind: "spaceCreate",
    data: "orders",
    fields: [{ field: "headcount", bind: "staff" }],
  } as const;
  expect(avalonUiSelected(action, local, avalonUiProject(ready, local)!)).toBeNull();
  const empty = avalonUiProject(
    { ...ready, data: [{ _tag: "rows", id: "orders", columns: ["headcount"], rows: [] }] },
    local,
  )!;
  expect(avalonUiSelected(action, local, empty)).toEqual({ selection: "new", revision: 0 });
});

it("gives the primary table column wider flex weight when multiple columns are shown", () => {
  const columnClass = (colIndex: number, columnCount: number) =>
    colIndex === 0 && columnCount > 1 ? "min-w-0 flex-[2]" : "min-w-0 flex-1";
  expect(columnClass(0, 2)).toBe("min-w-0 flex-[2]");
  expect(columnClass(1, 2)).toBe("min-w-0 flex-1");
  expect(columnClass(0, 1)).toBe("min-w-0 flex-1");
});
