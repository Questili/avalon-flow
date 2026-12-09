import { resolveFilesystemReadAccess } from "@t3tools/client-runtime/state/filesystem";
import {
  createStateQueryHooks,
  type ComposerPathSearchTarget,
} from "@t3tools/client-runtime/state/query-hooks";
import {
  legacyThreadPullRequestKey,
  threadPullRequestKeyOf,
} from "@t3tools/client-runtime/thread-pull-requests";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import {
  trimAsciiWhitespace,
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  type ProjectId,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import {
  composerPullRequestsFromLinks,
  filterComposerPullRequestMatches,
  withLinkedComposerPullRequestsFirst,
} from "@t3tools/shared/composerPullRequestMatches";
import { foldPullRequestCompletionSearch } from "@t3tools/shared/pullRequestComposerTrigger";
import { useMessages } from "gt-react-native";

import { m, type MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "./atom-registry";
import { orchestrationEnvironment } from "./orchestration";
import { useEnvironmentPresentation } from "./presentation";
import { projectEnvironment } from "./projects";
import { composerPullRequests } from "./pull-requests";
import { useEnvironmentQuery } from "./query";
import { environmentSession, useEnvironmentsWithScope } from "./session";
import { olderSettledThreads, threadFamilies } from "./threads";
import { vcsEnvironment } from "./vcs";

export type { ComposerPathSearchTarget };

const COMPOSER_PATH_SEARCH_DEBOUNCE_MS = 200;
const COMPOSER_PATH_SEARCH_LIMIT = 20;
const VCS_REF_LIST_LIMIT = 100;

function useFilesystemReadAccess(environmentId: EnvironmentId | null, resolve?: MessageResolver) {
  const defaultResolve = useMessages();
  const fileAccessSession = useEnvironmentQuery(
    environmentId === null ? null : environmentSession.sessionStateAtom(environmentId),
  );
  const fileEnvironment = useEnvironmentPresentation(environmentId);
  return resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.presentation?.connection ?? null,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    resolve ?? defaultResolve,
  );
}

export const {
  useDebouncedValue,
  useThreadSearch,
  usePaginatedBranches,
  useProjectPathSearch,
  useComposerPathSearch,
  useCheckpointDiff,
} = createStateQueryHooks({
  registry: appAtomRegistry,
  labelPrefix: "mobile",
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
  useMessageResolver: useMessages,
  projectPathSearchDebounceMs: COMPOSER_PATH_SEARCH_DEBOUNCE_MS,
  composerPathSearchLimit: COMPOSER_PATH_SEARCH_LIMIT,
});

export function useComposerPullRequestSearch(input: {
  environmentId: EnvironmentId | null;
  projectId: ProjectId | null;
  repository: string | null;
  threadPullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
  query: string | null;
}) {
  const query = useDebouncedValue(input.query, 180);
  const linked =
    input.projectId === null
      ? []
      : composerPullRequestsFromLinks(input.threadPullRequests ?? [], input.projectId);
  const ready =
    query === input.query &&
    query !== null &&
    input.environmentId !== null &&
    input.projectId !== null &&
    input.repository !== null;
  const numeric = query !== null && /^\d*$/.test(query);
  const list = useEnvironmentQuery(
    ready
      ? composerPullRequests.list({
          environmentId: input.environmentId!,
          input: {
            projectId: input.projectId!,
            state: "all",
            limit: 200,
            ...(!numeric && query ? { query } : {}),
          },
        })
      : null,
  );
  const number = numeric && query ? Number(query) : null;
  const hasExact = list.data?.entries.some(
    (entry) =>
      entry.number === number && entry.repository.toLowerCase() === input.repository?.toLowerCase(),
  );
  const exact = useEnvironmentQuery(
    ready && number !== null && Number.isSafeInteger(number) && number > 0 && !hasExact
      ? composerPullRequests.detail({
          environmentId: input.environmentId!,
          input: { projectId: input.projectId!, repository: input.repository!, number },
        })
      : null,
  );
  // Only the host: the URL's full repository path would not match the project's selector.
  const exactEntry = exact.data
    ? { ...exact.data, host: legacyThreadPullRequestKey(exact.data).host }
    : null;
  const entries = (() => {
    if (input.query === null || input.projectId === null || input.repository === null) return [];
    if (/^\d*$/.test(input.query)) {
      return filterComposerPullRequestMatches({
        keyOf: threadPullRequestKeyOf,
        entries: ready ? [...(exactEntry ? [exactEntry] : []), ...(list.data?.entries ?? [])] : [],
        linked,
        projectId: input.projectId,
        repository: input.repository,
        query: input.query,
        limit: 20,
      });
    }
    if (!ready) {
      return withLinkedComposerPullRequestsFirst({
        keyOf: threadPullRequestKeyOf,
        matches: [],
        linked,
        query: input.query,
        limit: 20,
      });
    }
    const words = foldPullRequestCompletionSearch(query ?? "")
      .split(/\s+/)
      .filter(Boolean);
    const found = [...(exactEntry ? [exactEntry] : []), ...(list.data?.entries ?? [])].filter(
      (entry) =>
        entry.projectId === input.projectId &&
        entry.repository.toLowerCase() === input.repository?.toLowerCase() &&
        words.every((word) =>
          foldPullRequestCompletionSearch(
            `${entry.title} ${entry.headBranch} ${entry.baseBranch}`,
          ).includes(word),
        ),
    );
    const unique = new Map<string, (typeof found)[number]>();
    for (const entry of found) {
      const key = threadPullRequestKeyOf(entry);
      if (!unique.has(key)) unique.set(key, entry);
    }
    return withLinkedComposerPullRequestsFirst({
      keyOf: threadPullRequestKeyOf,
      matches: [...unique.values()].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt),
      ),
      linked,
      query: query ?? "",
      limit: 20,
    });
  })();
  return {
    entries,
    isPending: input.query !== null && (query !== input.query || list.isPending || exact.isPending),
    error: list.error ?? list.data?.errors[0]?.message ?? exact.error,
  };
}

export function useBranches(input: {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly query?: string | null;
}) {
  const query = trimAsciiWhitespace(input.query ?? "");
  return useEnvironmentQuery(
    input.environmentId !== null && input.cwd !== null
      ? vcsEnvironment.listRefs({
          environmentId: input.environmentId,
          input: {
            cwd: input.cwd,
            ...(query.length > 0 ? { query } : {}),
            limit: VCS_REF_LIST_LIMIT,
          },
        })
      : null,
  );
}

export function useTurnItemDetail(
  target: {
    readonly environmentId: EnvironmentId;
    readonly row: OrchestrationV2ProjectedTurnItem;
  } | null,
) {
  return useEnvironmentQuery(
    target === null
      ? null
      : orchestrationEnvironment.turnItem({
          environmentId: target.environmentId,
          input: {
            threadId: target.row.sourceThreadId,
            itemId: target.row.sourceItemId,
            revision: turnItemDetailRevision(target.row.item),
          },
        }),
  );
}
