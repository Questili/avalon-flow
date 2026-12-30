import {
  avalonAlso,
  avalonUndoSays,
  type AvalonAdded,
} from "@t3tools/client-runtime/avalon/engine/added";
import type { useMessages } from "gt-react";

import type { AvalonUndoPlace } from "../avalonUndoToast";
import type { EngineHost } from "./engineHost";

export const ENGINE_UNDO_FOR = 10_000;

/** Whose company a save is made in, and as whom: read before it is sent, as either may change. */
export const engineUndoPlace = ({
  target,
  me,
}: Pick<EngineHost, "target" | "me">): AvalonUndoPlace => ({
  environmentId: target.environmentId,
  orgId: target.orgId,
  personId: me === "" ? undefined : me,
});

/** Takes back a record just added, and leaves its page when nothing of it is left. */
export const engineTakeBack = async (
  host: Pick<EngineHost, "act" | "leave">,
  { made, back, seq }: AvalonAdded,
  m: ReturnType<typeof useMessages>,
) => {
  const said = await host.act(back, undefined, seq);
  const why = avalonUndoSays(said, m);
  if (why === null) host.leave?.(made.id);
  return { gone: said._tag === "done", why, also: avalonAlso(said, m) };
};

/** How an Undo went, for its toast: why something is left, or what went along with it. */
export const engineUndoHow = (why: string | null, also: string | null) =>
  why ?? (also === null ? null : { detail: also });
