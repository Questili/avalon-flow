import { useNavigate } from "@tanstack/react-router";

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
