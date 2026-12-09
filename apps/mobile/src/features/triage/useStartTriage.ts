import { executeStartTriage, TRIAGE_CLI_COMMAND } from "@t3tools/client-runtime/triage";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { m } from "../../i18n/messages";

import * as Dialog from "../../components/ui/Dialog";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  createNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { usePrepareTriage } from "./usePrepareTriage";

/**
 * In-app `t3 triage`, as on web: the server writes the session files and
 * clones the matching source, then a No project draft opens with the prompt.
 */
export function useStartTriage() {
  const navigation = useNavigation();
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const prepare = usePrepareTriage();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });

  const fail = (message: string) =>
    Dialog.alert(
      gt`Could not start triage`,
      gt`${{ message }} Run ${{ command: TRIAGE_CLI_COMMAND }} in a terminal on that machine instead.`,
      [
        {
          text: gt`Copy command`,
          onPress: () =>
            void Clipboard.setStringAsync(TRIAGE_CLI_COMMAND).catch(() =>
              Dialog.alert(
                gt`Could not copy`,
                gt`Type ${{ command: TRIAGE_CLI_COMMAND }} instead.`,
              ),
            ),
        },
        { text: gt`OK`, style: "cancel" },
      ],
    );

  const activeRoute = () => {
    const state = navigation.getState();
    return state?.routes[state.index];
  };

  return async (environmentId: EnvironmentId) => {
    // If the user goes elsewhere while this waits, the draft stays closed
    // instead of pulling them away. Split view changes params, not the route.
    const startRoute = activeRoute();
    const isRouteChanged = () => {
      const route = activeRoute();
      if (route === startRoute) return false;
      if (route === undefined || startRoute === undefined) return true;
      return route.key !== startRoute.key || route.params !== startRoute.params;
    };

    await executeStartTriage({
      prepareTriage: () => prepare(environmentId),
      openScratch: () => openScratch({ environmentId, input: {} }),
      beforeOpenDraft: waitForComposerDraftsLoaded,
      isRouteChanged,
      resolveMessage: m,
      prepareFailureMessage: gt`The server could not prepare it.`,
      openScratchFailureMessage: gt`This machine cannot start threads without a project.`,
      beforeOpenDraftFailureMessage: gt`Drafts could not be loaded.`,
      onFailure: fail,
      openDraft: ({ prepared, scratch }) => {
        const draftId = createNewTaskDraft({
          environmentId,
          projectId: scratch.id,
        });
        setComposerDraftText(draftId, prepared.prompt);
        selectDetail({
          name: "Thread",
          params: {
            draft: {
              environmentId,
              projectId: scratch.id,
              title: gt({ context: "draft thread title" })`Triage`,
              draftId,
            },
          },
        });
      },
    });
  };
}
