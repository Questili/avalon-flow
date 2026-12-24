import { useNavigate } from "@tanstack/react-router";

import type { AvalonWorkTarget } from "../useAvalonWork";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Settings opened this draft: the revision they just made, or 0. Its page leads back there. */
    avalonEngineDraftMade?: number;
    /** The Space opens with its settings beside it. */
    avalonEngineSettings?: boolean;
    /** Spaces a tap just put live with nobody but owners in them: this page asks who should have them. */
    avalonEngineAsks?: ReadonlyArray<string> | undefined;
    /** What each open record under this one is called, outermost first. */
    avalonEngineUnder?: ReadonlyArray<string> | undefined;
  }
}

/** Opens a Space somebody's own tap just put live, which asks who should have it. */
export function useOpenPublished({ environmentId, orgId }: AvalonWorkTarget) {
  const navigate = useNavigate();
  return (space: string, asks: ReadonlyArray<string>) =>
    void navigate({
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { environmentId, orgId, space },
      state: { avalonEngineAsks: asks },
    });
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
