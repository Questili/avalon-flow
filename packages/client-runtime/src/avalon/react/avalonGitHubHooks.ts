import { useAtomRefresh } from "@effect/atom-react";
import { useState } from "react";

import { createAvalonGitHubGuardActions, type AvalonGitHubGuardOutcome } from "../avalonGitHub.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

export function makeAvalonGitHubHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  /** Protect or Remove Avalon's protection one run at a time, reading repos and status again after. */
  function useAvalonGitHubGuard({ environmentId, orgId }: AvalonScreenTarget) {
    const reloadRepos = useAtomRefresh(
      app.avalonClient.githubRepos({ environmentId, input: { orgId } }),
    );
    const reloadStatus = useAtomRefresh(
      app.avalonClient.github({ environmentId, input: { orgId } }),
    );
    const set = app.useAtomCommand(app.avalonClient.githubGuardSet, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [outcome, setOutcome] = useState<AvalonGitHubGuardOutcome | null>(null);
    const change = createAvalonGitHubGuardActions({
      orgId,
      set: (input) => set({ environmentId, input }),
      refresh: () => {
        reloadRepos();
        reloadStatus();
      },
    });
    const run = (repos: ReadonlyArray<string>, on: boolean, all = false) => {
      if (busy || repos.length === 0) return;
      setBusy(true);
      setOutcome(null);
      void change(repos, on, all).then((answer) => {
        setBusy(false);
        setOutcome(answer);
      });
    };
    return { busy, outcome, run };
  }

  return { useAvalonGitHubGuard };
}
