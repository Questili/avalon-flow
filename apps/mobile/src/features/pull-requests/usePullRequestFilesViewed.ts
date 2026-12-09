import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  countViewedFiles,
  createFilesViewedStore,
  DISABLED_FILES_VIEWED_SCOPE,
  filesViewedScopeKey,
  isFileViewed,
  isStaleViewedState,
  toFileViewedStates,
  type FilesViewedTarget,
} from "@t3tools/client-runtime/pull-request-files-viewed";
import { pullRequestReviewKey } from "@t3tools/client-runtime/pull-request-review-drafts";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { PullRequestDetail } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";

import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  composerPullRequests,
  subscribePullRequestFilesViewedAnswers,
} from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";

interface WriteErrorScopeHandle {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => string | null;
}

const DISABLED_WRITE_ERROR_SCOPE: WriteErrorScopeHandle = {
  subscribe: () => () => {},
  getSnapshot: () => null,
};

const writeErrors = new Map<string, string>();
const writeErrorListeners = new Map<string, Set<() => void>>();
const writeErrorScopes = new Map<string, WriteErrorScopeHandle>();

function setWriteError(key: string, message: string | null) {
  const current = writeErrors.get(key) ?? null;
  if (current === message) return;
  if (message === null) writeErrors.delete(key);
  else writeErrors.set(key, message);
  for (const listener of writeErrorListeners.get(key) ?? []) listener();
}

function writeErrorScope(key: string): WriteErrorScopeHandle {
  const cached = writeErrorScopes.get(key);
  if (cached !== undefined) return cached;
  const handle: WriteErrorScopeHandle = {
    subscribe: (listener) => {
      if (!writeErrorScopes.has(key)) writeErrorScopes.set(key, handle);
      let listeners = writeErrorListeners.get(key);
      if (listeners === undefined) writeErrorListeners.set(key, (listeners = new Set()));
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          writeErrorListeners.delete(key);
          writeErrorScopes.delete(key);
          writeErrors.delete(key);
        }
      };
    },
    getSnapshot: () => writeErrors.get(key) ?? null,
  };
  return handle;
}

const filesViewedAtom = ({ environmentId, reference }: FilesViewedTarget) =>
  composerPullRequests.filesViewed({ environmentId, input: reference });

const filesViewedStore = createFilesViewedStore({
  flushDelayMs: 400,
  subscribeAnswers: (target, onAnswer) => subscribePullRequestFilesViewedAnswers(target, onAnswer),
  send: ({ environmentId, reference }, files) =>
    runAtomCommand(
      appAtomRegistry,
      composerPullRequests.setFilesViewed,
      { environmentId, input: { ...reference, files } },
      { reportFailure: false },
    ),
  refresh: (target) => appAtomRegistry.refresh(filesViewedAtom(target)),
  reportFailure: ({ target, result }) => {
    const cause = squashAtomCommandFailure(result);
    setWriteError(
      filesViewedScopeKey(target),
      cause instanceof Error
        ? (errorDisplayMessage(cause, m) ?? cause.message)
        : m(msg("Could not update viewed files.")),
    );
  },
});

export function usePullRequestFilesViewed(params: PullRequestParams, pr: PullRequestDetail | null) {
  const target = pullRequestTarget(params);
  const storeTarget: FilesViewedTarget = {
    environmentId: target.environmentId,
    reference: target.input,
  };
  const scopeKey = pullRequestReviewKey(params);
  const supported = Boolean(pr?.capabilities.viewedFiles);
  const permission = useAtomValue(
    composerPullRequests.setFilesViewed.permissionAtom(target.environmentId),
  );
  const connected = usePullRequestConnected(params.environmentId);
  const allowed = connected && permission;
  const query = useEnvironmentQuery(supported ? composerPullRequests.filesViewed(target) : null);
  const states = toFileViewedStates(query.data);
  const scope = supported ? filesViewedStore.scope(storeTarget) : DISABLED_FILES_VIEWED_SCOPE;
  const overlay = useSyncExternalStore(scope.subscribe, scope.getSnapshot);
  const errorScopeKey = supported ? filesViewedScopeKey(storeTarget) : null;
  const errorScope =
    errorScopeKey === null ? DISABLED_WRITE_ERROR_SCOPE : writeErrorScope(errorScopeKey);
  const writeError = useSyncExternalStore(errorScope.subscribe, errorScope.getSnapshot);
  // Kept apart from the store's overlay, which a failed write clears, so a file marked here stays listed.
  const [marked, setMarked] = useState({ key: scopeKey, paths: new Set<string>() });
  const markedPaths = marked.key === scopeKey ? marked.paths : null;
  const canToggle = supported && allowed && Boolean(query.data);
  const isViewed = (path: string) => isFileViewed(path, states, overlay);
  const toggle = (path: string, revision?: string) => {
    if (!canToggle) return;
    const viewed = !isViewed(path);
    setMarked((current) => ({
      key: scopeKey,
      paths: new Set(current.key === scopeKey ? current.paths : []).add(path),
    }));
    if (errorScopeKey !== null) setWriteError(errorScopeKey, null);
    scope.setViewed(path, viewed, revision);
  };
  return {
    supported,
    canToggle,
    viewedCount: countViewedFiles(states, overlay),
    isViewed,
    isStale: (path: string) => !overlay.has(path) && isStaleViewedState(states?.get(path)),
    toggledHere: (path: string) => markedPaths?.has(path) === true,
    toggle,
    error: writeError ?? query.error,
    truncated: query.data?.truncated,
  };
}
