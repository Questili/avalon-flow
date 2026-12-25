import { avalonUndoSays, type AvalonAdded } from "@t3tools/client-runtime/avalon/engine/added";
import type { useMessages } from "gt-react";

import type { EngineHost } from "./engineHost";

export const ENGINE_UNDO_FOR = 10_000;

/** Takes back a record just added, and leaves its page when nothing of it is left. */
export const engineTakeBack = async (
  host: Pick<EngineHost, "act" | "leave">,
  { made, back, seq }: AvalonAdded,
  m: ReturnType<typeof useMessages>,
) => {
  const said = await host.act(back, undefined, seq);
  const why = avalonUndoSays(said, m);
  if (why === null) host.leave?.(made.id);
  return { gone: said._tag === "done", why };
};
