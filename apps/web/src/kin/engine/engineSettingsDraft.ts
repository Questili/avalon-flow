import { useNavigate } from "@tanstack/react-router";

import type { KinWorkTarget } from "../useKinWork";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Settings opened this draft: the revision they just made, or 0. Its page leads back there. */
    kinEngineDraftMade?: number;
    /** The Space opens with its settings beside it. */
    kinEngineSettings?: boolean;
    /** Spaces a tap just put live with nobody but owners in them: this page asks who should have them. */
    kinEngineAsks?: ReadonlyArray<string> | undefined;
    /** What each open record under this one is called, outermost first. */
    kinEngineUnder?: ReadonlyArray<string> | undefined;
  }
}

/** Opens a Space somebody's own tap just put live, which asks who should have it. */
export function useOpenPublished({ environmentId, orgId }: KinWorkTarget) {
  const navigate = useNavigate();
  return (space: string, asks: ReadonlyArray<string>) =>
    void navigate({
      to: "/kin/$environmentId/$orgId/engine/$space",
      params: { environmentId, orgId, space },
      state: { kinEngineAsks: asks },
    });
}

/** Opens a draft from Settings. The revision they just made is then checked by itself. */
export function useOpenSettingsDraft({ environmentId, orgId }: KinWorkTarget) {
  const navigate = useNavigate();
  return (space: string, made: number) =>
    void navigate({
      to: "/kin/$environmentId/$orgId/engine/$space/draft",
      params: { environmentId, orgId, space },
      state: (state) => ({ ...state, kinEngineDraftMade: made }),
    });
}
