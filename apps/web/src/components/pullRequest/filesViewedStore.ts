import {
  createFilesViewedStore,
  type FilesViewedScopeHandle,
  type FilesViewedTarget,
} from "@t3tools/client-runtime/pull-request-files-viewed";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  pullRequestEnvironment,
  subscribePullRequestFilesViewedAnswers,
} from "~/state/pullRequests";

import { toastManager } from "../ui/toast";

const filesViewedAtom = ({ environmentId, reference }: FilesViewedTarget) =>
  pullRequestEnvironment.filesViewed({ environmentId, input: reference });

const filesViewedStore = createFilesViewedStore({
  flushDelayMs: 400,
  subscribeAnswers: ({ environmentId, reference }, onAnswer) =>
    subscribePullRequestFilesViewedAnswers({ environmentId, input: reference }, onAnswer),
  send: ({ environmentId, reference }, files) =>
    runAtomCommand(
      appAtomRegistry,
      pullRequestEnvironment.setFilesViewed,
      { environmentId, input: { ...reference, files } },
      { reportFailure: false },
    ),
  refresh: (target) => appAtomRegistry.refresh(filesViewedAtom(target)),
  reportFailure: () =>
    toastManager.add({ type: "error", title: m(msg("Could not update viewed files")) }),
});

export function filesViewedScope(target: FilesViewedTarget): FilesViewedScopeHandle {
  return filesViewedStore.scope(target);
}
