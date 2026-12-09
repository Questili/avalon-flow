import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { executeStartTriage, TRIAGE_CLI_COMMAND } from "@t3tools/client-runtime/triage";
import type { EnvironmentId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { currentClientMetadata } from "~/connection/platform";
import { m } from "~/i18n/messages";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { writeTextToClipboard } from "./useCopyToClipboard";
import { useNewThreadHandler } from "./useHandleNewThread";
import { useScratchProject } from "./useScratchProject";

export { TRIAGE_CLI_COMMAND };

const copyTriageCliCommand = () =>
  writeTextToClipboard(TRIAGE_CLI_COMMAND, {
    target: "command",
    unavailableMessage: msg("Clipboard API is unavailable while copying command."),
    failureMessage: msg("Failed to copy command to the clipboard."),
  }).catch(() =>
    toastManager.add({
      type: "error",
      title: m(msg`Could not copy. Type ${{ command: TRIAGE_CLI_COMMAND }} instead.`),
    }),
  );

/**
 * In-app `t3 triage`: the server writes the session files and starts cloning
 * the matching source, then a No project draft opens with the playbook linked.
 * The draft hero explains the rest; the user picks a provider and describes
 * the problem.
 */
export function useStartTriage() {
  const router = useRouter();
  const { scratchWorkspaceRootFor } = useScratchProject();
  const handleNewThread = useNewThreadHandler();
  const prepare = useAtomCommand(serverEnvironment.prepareTriage, { reportFailure: false });
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });

  // With no draft to show, a toast is the only place to point at the CLI.
  const fail = (description: string) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Could not start triage")),
        description: m(
          msg`${{ description }} Run ${{ command: TRIAGE_CLI_COMMAND }} in a terminal on that machine instead.`,
        ),
        timeout: 0,
        actionProps: {
          children: m(msg("Copy command")),
          onClick: () => void copyTriageCliCommand(),
        },
        // "Copy command" is the copy that helps here, not the error text.
        data: { hideCopyButton: true },
      }),
    );

  return async (environmentId: EnvironmentId) => {
    if (scratchWorkspaceRootFor(environmentId) === null) {
      fail(m(msg("This machine cannot start threads without a project.")));
      return;
    }
    const requestingRouteHref = router.state.location.href;
    // The palette is already closed, and a slow network can hold up the source
    // lookup, so say something when the draft does not open at once.
    let pendingToastId: ReturnType<typeof toastManager.add> | undefined;
    const pendingTimer = setTimeout(() => {
      pendingToastId = toastManager.add({
        type: "loading",
        title: m(msg("Starting triage…")),
        timeout: 0,
      });
    }, 400);
    await executeStartTriage({
      prepareTriage: () =>
        prepare({
          environmentId,
          input: { client: currentClientMetadata() },
        }),
      openScratch: () => openScratch({ environmentId, input: {} }),
      isRouteChanged: () => router.state.location.href !== requestingRouteHref,
      resolveMessage: m,
      prepareFailureMessage: msg("An error occurred."),
      openScratchFailureMessage: msg("An error occurred."),
      onFailure: fail,
      // A null result means the user went elsewhere; only a throw is a failure.
      openDraft: ({ prepared, scratch }) =>
        handleNewThread(scopeProjectRef(scratch.environmentId, scratch.id), {
          prompt: prepared.prompt,
        }).catch(() => {
          fail(m(msg("T3 Code could not open a new thread.")));
        }),
    }).finally(() => {
      clearTimeout(pendingTimer);
      if (pendingToastId !== undefined) toastManager.close(pendingToastId);
    });
  };
}
