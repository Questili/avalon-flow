import { createStateQueryHooks } from "@t3tools/client-runtime/state/query-hooks";
import {
  ProjectSearchContentsError,
  PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH,
} from "@t3tools/contracts";
import type {
  EnvironmentId,
  OrchestrationV2GetTurnItemResult,
  ProjectContentMatch,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-react";
import { useEffect, useState } from "react";

import { m, type MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useFilesystemReadAccess } from "./filesystem";
import { orchestrationEnvironment } from "./orchestration";
import { projectContentSearch, projectEnvironment } from "./projects";
import { useEnvironmentQuery } from "./query";
import { useEnvironmentsWithScope } from "./session";
import { olderSettledThreads, threadFamilies } from "./threads";
import { vcsEnvironment } from "./vcs";

const PROJECT_PATH_SEARCH_DEBOUNCE_MS = 120;
const COMPOSER_PATH_SEARCH_LIMIT = 80;
const PROJECT_CONTENT_SEARCH_DEBOUNCE_MS = 120;
const PROJECT_CONTENT_SEARCH_LIMIT = 500;
const PROJECT_CONTENT_SEARCH_SCAN_RETRY_MS = 30_000;
const isProjectSearchContentsError = Schema.is(ProjectSearchContentsError);
const EMPTY_CONTENT_MATCHES: ReadonlyArray<ProjectContentMatch> = [];

export const {
  useDebouncedValue,
  useThreadSearch,
  usePaginatedBranches,
  useProjectPathSearch,
  useComposerPathSearch,
  useCheckpointDiff,
} = createStateQueryHooks({
  registry: appAtomRegistry,
  labelPrefix: "web",
  orchestrationEnvironment,
  olderSettledThreads: {
    olderSettledAtom: (environmentId) => olderSettledThreads.olderSettledAtom(environmentId),
    searchAtom: (environmentId, search) => olderSettledThreads.searchAtom(environmentId, search),
  },
  threadFamilies: {
    mountRows: (registry, environmentId, key, rows) =>
      threadFamilies.mountRows(registry, environmentId, key, rows),
  },
  vcsEnvironment,
  projectEnvironment,
  useEnvironmentsWithScope: (environments, scope) => useEnvironmentsWithScope(environments, scope),
  useFilesystemReadAccess,
  useEnvironmentQuery,
  defaultResolve: m,
  projectPathSearchDebounceMs: PROJECT_PATH_SEARCH_DEBOUNCE_MS,
  composerPathSearchLimit: COMPOSER_PATH_SEARCH_LIMIT,
});

interface ProjectContentSearchTarget {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly query: string;
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly useRegex: boolean;
}

export function useProjectContentSearch(
  target: ProjectContentSearchTarget,
  resolve: MessageResolver = m,
) {
  const hasTarget = target.environmentId !== null && target.cwd !== null;
  const fileAccess = useFilesystemReadAccess(target.environmentId, resolve);
  const canReadFiles = hasTarget && fileAccess.canReadFiles;
  const isCheckingAccess = hasTarget && fileAccess.isPending;
  // Preserve query whitespace; trim only to detect blank input.
  const query = target.query;
  const hasQuery = query.trim().length > 0;
  const queryTooLong = query.length > PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH;
  const debouncedQuery = useDebouncedValue(query, PROJECT_CONTENT_SEARCH_DEBOUNCE_MS);
  const result = useEnvironmentQuery(
    canReadFiles &&
      target.environmentId !== null &&
      target.cwd !== null &&
      hasQuery &&
      !queryTooLong &&
      debouncedQuery.trim().length > 0 &&
      debouncedQuery.length <= PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH
      ? projectContentSearch({
          environmentId: target.environmentId,
          input: {
            cwd: target.cwd,
            query: debouncedQuery,
            limit: PROJECT_CONTENT_SEARCH_LIMIT,
            caseSensitive: target.caseSensitive,
            wholeWord: target.wholeWord,
            useRegex: target.useRegex,
          },
        })
      : null,
    resolve,
  );
  // A longer query keeps showing the last matches for the same folder and options until it answers.
  const sourceKey = JSON.stringify([
    target.environmentId,
    target.cwd,
    target.caseSensitive,
    target.wholeWord,
    target.useRegex,
  ]);
  const [settled, setSettled] = useState<{
    readonly sourceKey: string;
    readonly data: NonNullable<typeof result.data>;
  } | null>(null);
  if (result.data !== null && settled?.data !== result.data) {
    setSettled({ sourceKey, data: result.data });
  }
  const shownData =
    result.data ??
    (result.isPending && !result.error && settled?.sourceKey === sourceKey ? settled.data : null);
  // Only once the timeout has come back: a refresh restarts a search still in flight.
  const settledScanTimeout =
    !result.isPending &&
    isProjectSearchContentsError(result.failure) &&
    result.failure.failure === "search_index_scan_timed_out"
      ? result.failure
      : null;
  const { refresh } = result;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retry timer: nothing tells the client when the server's first scan ends
  useEffect(() => {
    if (settledScanTimeout === null) return;
    const timer = window.setTimeout(refresh, PROJECT_CONTENT_SEARCH_SCAN_RETRY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [refresh, settledScanTimeout]);

  return {
    canReadFiles,
    isCheckingAccess,
    matches: shownData?.matches ?? EMPTY_CONTENT_MATCHES,
    error:
      !hasTarget || isCheckingAccess
        ? null
        : !canReadFiles
          ? (fileAccess.error ?? resolve(msg("This connection cannot search host files.")))
          : queryTooLong
            ? resolve(
                msg`Search is limited to ${{ count: PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH }} characters.`,
              )
            : result.error,
    isPending:
      isCheckingAccess ||
      (canReadFiles && hasQuery && !queryTooLong && (query !== debouncedQuery || result.isPending)),
    hasQuery,
    truncated: shownData?.truncated ?? false,
    invalidRegex: target.useRegex && shownData?.regexFallbackError !== undefined,
  };
}

/** Reads one item's detail from somewhere other than the environment, as the guest page does. */
export type TurnItemDetailSource = (input: {
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly revision: string;
}) => Atom.Atom<AsyncResult.AsyncResult<OrchestrationV2GetTurnItemResult, unknown>>;

export function useTurnItemDetail(
  target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
    readonly revision: string;
  } | null,
  source?: TurnItemDetailSource,
) {
  const input =
    target === null
      ? null
      : { threadId: target.threadId, itemId: target.itemId, revision: target.revision };
  return useEnvironmentQuery<OrchestrationV2GetTurnItemResult, unknown>(
    target === null || input === null
      ? null
      : source
        ? source(input)
        : orchestrationEnvironment.turnItem({ environmentId: target.environmentId, input }),
  );
}
