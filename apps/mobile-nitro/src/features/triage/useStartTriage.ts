import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { executeStartTriage, TRIAGE_CLI_COMMAND } from "@t3tools/client-runtime/triage";
import type { AuthClientPresentationMetadata, EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { Platform } from "nitro-ui-core";

import { m as mNow } from "../../i18n/messages.ts";
import {
  type ActiveNavigationRoute,
  activeNavigationRouteAtom,
  openNewChatWithDraft,
  selectedSplitDetailsAtom,
} from "../../navigation/rootNavigation.ts";
import { t3Platform } from "../../platform/native.ts";
import { setComposerDraftText } from "../../state/composerDrafts.ts";
import { beginNewChat, newChatDraftAtom, selectNewChatProject } from "../../state/newChat.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { copyText, showAlert } from "../../ui/uikit.ts";

function nitroClientMetadata(): AuthClientPresentationMetadata {
  const build = t3Platform().getAppBuild();
  const osMajorVersion = Number.parseInt(build.systemVersion.split(".")[0] ?? "", 10);
  const deviceModel = build.deviceName.trim();
  return {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
    label: "T3 Code Mobile",
    deviceType: "mobile",
    ...(Platform.OS === "ios"
      ? { os: "iOS" as const }
      : Platform.OS === "android"
        ? { os: "Android" as const }
        : {}),
    ...(Number.isFinite(osMajorVersion) && osMajorVersion > 0 ? { osMajorVersion } : {}),
    ...(deviceModel ? { deviceModel } : {}),
    surface: "mobile",
    ...(build.version ? { appVersion: build.version } : {}),
  };
}

function showTriageFailure(message: string): void {
  void showAlert(
    mNow(msg("Could not start triage")),
    mNow(
      msg`${{ message }} Run ${{ command: TRIAGE_CLI_COMMAND }} in a terminal on that machine instead.`,
    ),
    [
      { title: mNow(msg("Copy command")), style: "default" },
      { title: mNow(msg("OK")), style: "cancel" },
    ],
  ).then((index) => {
    if (index === 0) copyText(TRIAGE_CLI_COMMAND);
  });
}

function isSameActiveRoute(left: ActiveNavigationRoute, right: ActiveNavigationRoute): boolean {
  return (
    left === right ||
    (left.name === right.name &&
      left.threadRef?.environmentId === right.threadRef?.environmentId &&
      left.threadRef?.threadId === right.threadRef?.threadId)
  );
}

/**
 * In-app `t3 triage`, matching apps/mobile's `useStartTriage`:
 * asks the server to prepare the triage session files and source checkout, opens the scratch
 * project, pre-fills a NewChat draft with the triage playbook prompt, and opens NewChat.
 */
export async function startTriage(environmentId: EnvironmentId): Promise<void> {
  const startActiveRoute = appAtomRegistry.get(activeNavigationRouteAtom);
  const startSplitDetails = appAtomRegistry.get(selectedSplitDetailsAtom);
  const isRouteChanged = () =>
    !isSameActiveRoute(appAtomRegistry.get(activeNavigationRouteAtom), startActiveRoute) ||
    appAtomRegistry.get(selectedSplitDetailsAtom) !== startSplitDetails;

  await executeStartTriage({
    prepareTriage: () =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.prepareTriage,
        { environmentId, input: { client: nitroClientMetadata() } },
        { reportFailure: false },
      ),
    openScratch: () =>
      runAtomCommand(
        appAtomRegistry,
        projectEnvironment.openScratch,
        { environmentId, input: {} },
        { reportFailure: false },
      ),
    isRouteChanged,
    resolveMessage: mNow,
    prepareFailureMessage: msg("The server could not prepare it."),
    openScratchFailureMessage: msg("This machine cannot start threads without a project."),
    onFailure: showTriageFailure,
    openDraft: ({ prepared, scratch }) => {
      beginNewChat();
      selectNewChatProject(environmentId, scratch.id);
      const draft = appAtomRegistry.get(newChatDraftAtom);
      if (draft !== null) {
        setComposerDraftText(`${environmentId}:${draft.threadId}`, prepared.prompt);
      }
      openNewChatWithDraft();
    },
  });
}

export function useStartTriage() {
  return startTriage;
}
