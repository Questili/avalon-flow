import type { AvalonEngineDraftView } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import type { AvalonWorkTarget } from "../useAvalonWork";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Settings opened this draft: the revision they just made, or 0. Its page leads back there. */
    avalonEngineDraftMade?: number;
    /** The Space opens with its settings beside it. */
    avalonEngineSettings?: boolean;
  }
}

/** Opens a draft from Settings. The revision they just made is then checked by itself. */
export function useOpenSettingsDraft({ environmentId, orgId }: AvalonWorkTarget) {
  const navigate = useNavigate();
  return (space: string, made: number) =>
    void navigate({
      to: "/avalon/$environmentId/$orgId/engine/$space/draft",
      params: { environmentId, orgId, space },
      state: (state) => ({ ...state, avalonEngineDraftMade: made }),
    });
}

/** Starts the check of a draft Settings made once, unless it has an answer or is under way. */
export function useCheckOnArrival(input: {
  readonly made: number | null;
  readonly draft: Pick<
    AvalonEngineDraftView,
    "rev" | "live" | "problems" | "report" | "card" | "checking"
  > | null;
  readonly online: boolean;
  readonly refresh: () => void;
  readonly check: () => void;
}) {
  const { made, draft, online, refresh, check } = input;
  const did = useRef<"nothing" | "read" | "checked">("nothing");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host's check starts once the draft that was just made arrives here
  useEffect(() => {
    if (made === null || draft === null || !online || did.current === "checked") return;
    if (draft.rev < made) {
      // What is on screen was read before the change was saved.
      if (did.current === "nothing") refresh();
      did.current = "read";
      return;
    }
    did.current = "checked";
    const settled =
      draft.rev !== made ||
      draft.live === true ||
      draft.problems.length > 0 ||
      draft.report !== undefined ||
      draft.card !== null ||
      draft.checking === true;
    if (!settled) check();
  }, [made, draft, online, refresh, check]);
}
