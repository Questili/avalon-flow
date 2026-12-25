import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import { avalonUndoLeft } from "@t3tools/client-runtime/avalon/engine/copy";
import { avalonAddUndo } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonEngineCommand } from "@t3tools/contracts";
import type { useMessages } from "gt-react";

import type { EngineHost } from "./engineHost";

export const ENGINE_UNDO_FOR = 10_000;

/** What an Undo has to say: what it left behind, or why it wasn't done. Null when all of it is back. */
export const engineWentBack = (said: AvalonEngineAnswer, m: ReturnType<typeof useMessages>) => {
  if (said._tag === "done") return avalonUndoLeft(said, m);
  return said._tag === "same" ? null : said.say;
};

/** The record this save added, and the way to take it back; none when it added none. */
export const engineAdded = (
  host: Pick<EngineHost, "act" | "leave">,
  command: AvalonEngineCommand | undefined,
  answer: AvalonEngineAnswer,
  m: ReturnType<typeof useMessages>,
) => {
  if (command?.do !== "add" || answer._tag !== "done") return undefined;
  const made = answer.wrote.find((one) => one.kind === command.kind);
  if (made === undefined) return undefined;
  const takeBack = async () => {
    const said = await host.act(avalonAddUndo(command, answer), undefined, answer.seq);
    const why = engineWentBack(said, m);
    if (why === null) host.leave?.(made.id);
    return { gone: said._tag === "done", why };
  };
  return { made, takeBack, undo: async () => (await takeBack()).why };
};
export type EngineAdded = NonNullable<ReturnType<typeof engineAdded>>;
