import {
  countViewedFiles,
  DISABLED_FILES_VIEWED_SCOPE,
  isFileViewed,
  isStaleViewedState,
  toFileViewedStates,
} from "@t3tools/client-runtime/pull-request-files-viewed";
import type { EnvironmentId, PullRequestRef } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useSyncExternalStore } from "react";

import { pullRequestEnvironment } from "~/state/pullRequests";
import { useEnvironmentQuery } from "~/state/query";

import { filesViewedScope } from "./filesViewedStore";

export interface PullRequestFilesViewedView {
  readonly enabled: boolean;
  readonly viewedCount: number;
  readonly isViewed: (path: string) => boolean;
  readonly isStale: (path: string) => boolean;
  readonly setViewed: (path: string, viewed: boolean, revision?: string) => void;
  readonly truncated: boolean;
  readonly error: string | null;
  readonly refresh: () => void;
}

export function usePullRequestFilesViewed(options: {
  readonly environmentId: EnvironmentId;
  readonly reference: PullRequestRef;
  readonly enabled: boolean;
}): PullRequestFilesViewedView {
  const { environmentId, reference, enabled } = options;
  const query = useEnvironmentQuery(
    enabled ? pullRequestEnvironment.filesViewed({ environmentId, input: reference }) : null,
    useMessages(),
  );
  const states = toFileViewedStates(query.data);
  // Stable per scope: `setViewed` is handed to every file header the viewer draws.
  const scope = enabled
    ? filesViewedScope({ environmentId, reference })
    : DISABLED_FILES_VIEWED_SCOPE;
  const overlay = useSyncExternalStore(scope.subscribe, scope.getSnapshot);

  return {
    enabled,
    viewedCount: countViewedFiles(states, overlay),
    isViewed: (path: string) => isFileViewed(path, states, overlay),
    isStale: (path: string) => !overlay.has(path) && isStaleViewedState(states?.get(path)),
    setViewed: scope.setViewed,
    truncated: query.data?.truncated === true,
    error: query.error,
    refresh: query.refresh,
  };
}
