// Native interactions run in KinChoiceCard.test.tsx, the mobile widget React project harness.
import { kinDocPieceKey, kinMessagePieces } from "@t3tools/client-runtime/kin/kinDocs";
import {
  kinUiInitial,
  kinUiProject,
  kinUiReduce,
  kinUiReply,
  kinUiSelected,
} from "@t3tools/client-runtime/kin/kinUiRuntime";
import { expect, it } from "vite-plus/test";

import { figure, mixed, ready } from "./KinUiBlock.fixture";

it("resolves a folded section by figure id without displacing a visual from its own slot", () => {
  const [visual, forecast, interactive] = mixed.body.split("\n\n");
  const body = [interactive, forecast, visual].join("\n\n");
  const message = { ...mixed, body };
  const full = kinMessagePieces(body, message);
  expect(full).toMatchObject([
    { type: "embed", embed: figure },
    { type: "text", text: expect.stringContaining("Forecast") },
    { type: "embed", embed: mixed.embeds[0] },
  ]);
  expect(kinMessagePieces(visual!, message)).toEqual([full[2]]);
  expect(kinMessagePieces(interactive!, message)).toEqual([full[0]]);
  expect(kinDocPieceKey(full[0]!, 0)).toBe(figure.figureId);
  expect(kinDocPieceKey(full[2]!, 2)).toContain(mixed.embeds[0].attachmentId);
});

it("never drafts a private selection or lets an unavailable dataset target a write", () => {
  const local = kinUiReduce(ready, kinUiInitial(ready), { kind: "set", id: "picked", value: "t1" });
  const edit = ready.nodes.find((node) => node.kind === "actionButton")!;
  if (edit.action.kind !== "spaceEdit") throw new Error("Expected a record edit");
  expect(kinUiSelected(edit.action, local, kinUiProject(ready, local)!)).toEqual({
    selection: "t1",
    revision: 7,
  });
  const removed = kinUiProject({ ...ready, data: [{ _tag: "unavailable", id: "tasks" }] }, local)!;
  expect(kinUiSelected(edit.action, local, removed)).toBeNull();
  expect(kinUiReply(ready, local, { kind: "reply", fields: ["picked", "staff"] })).toBe(
    "Team size: 4",
  );
});
