import { avalonJoinReadProblem } from "@t3tools/client-runtime/avalon/avalonJoin";
import type { AvalonJoinLinkRead } from "@t3tools/shared/avalonJoinLink";
import { getMessages, msg } from "gt-react-native";
import { AppState } from "react-native";

import * as Dialog from "../components/ui/Dialog";
import { whenRootNavigationReady } from "./rootNavigation";

type Problem = Exclude<AvalonJoinLinkRead["_tag"], "Link">;

/**
 * Alerts once for each link the app is given. Navigation reads the launch link at start and may
 * read it again once (through the link listener, or a repeated start), which is the same open.
 * Leaving the app ends that: the same link opened again later is a new open and alerts again.
 */
export function avalonJoinRefusalAlerts(alert: (problem: Problem) => void) {
  let launch: { readonly url: string; reads: number } | null = null;
  AppState.addEventListener("change", (state) => {
    if (state === "background") launch = null;
  });
  return {
    launched: (url: string | null) => {
      if (url !== null && launch?.url !== url) launch = { url, reads: 0 };
      return url;
    },
    refused: (url: string, problem: Problem) => {
      if (launch?.url === url && ++launch.reads > 1) {
        launch = null;
        return;
      }
      alert(problem);
    },
  };
}

export const joinRefusals = avalonJoinRefusalAlerts((problem) =>
  whenRootNavigationReady(
    () =>
      void getMessages().then((m) =>
        Dialog.alert(m(msg("Could not open link")), m(avalonJoinReadProblem(problem))),
      ),
  ),
);
