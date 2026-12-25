import { useNavigate } from "@tanstack/react-router";

import type { AvalonWorkTarget } from "../useAvalonWork";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The change waiting for this Space is open on it: when Settings just saved it, or 0. */
    avalonEngineChange?: number | undefined;
    /** Spaces a tap just put live with nobody but owners in them: this page asks who should have them. */
    avalonEngineAsks?: ReadonlyArray<string> | undefined;
    /** The version that just went live here and can read mail once a sender is chosen. */
    avalonEngineMail?: number | undefined;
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

/** Opens the change that waits for a live Space, on the Space itself. */
export function useOpenEngineChange({ environmentId, orgId }: AvalonWorkTarget) {
  const navigate = useNavigate();
  return (space: string, made = 0) =>
    void navigate({
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { environmentId, orgId, space },
      state: { avalonEngineChange: made },
    });
}

/** Opens a Space nobody uses yet, where it is tried and put live. */
export function useOpenEngineDraft({ environmentId, orgId }: AvalonWorkTarget) {
  const navigate = useNavigate();
  return (space: string) =>
    void navigate({
      to: "/avalon/$environmentId/$orgId/engine/$space/draft",
      params: { environmentId, orgId, space },
    });
}
