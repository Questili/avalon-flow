import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationReadScope,
  THREAD_SEARCH_QUERY_MAX_LENGTH,
  trimAsciiWhitespace,
  type AuthEnvironmentScope,
  type EnvironmentId,
  type OrchestrationGetFullThreadDiffInput,
  type OrchestrationGetFullThreadDiffResult,
  type OrchestrationGetTurnDiffInput,
  type OrchestrationGetTurnDiffResult,
  type OrchestrationSearchThreadsResult,
  type OrchestrationV2SearchThreadsInput,
  type OrchestrationV2ThreadFamily,
  type ProjectEntry,
  type ProjectEntryKind,
  type ProjectSearchEntriesInput,
  type ProjectSearchEntriesResult,
  type VcsListRefsInput,
  type VcsListRefsResult,
  type VcsRef,
} from "@t3tools/contracts";
import { messageSearchTokens } from "@t3tools/shared/paletteSearch";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { mFallback, msg, type M } from "gt-i18n";
import { useCallback, useEffect, useMemo, useState } from "react";

import { errorDisplayMessage } from "../errors/index.ts";
import { buildCheckpointDiffTargets, type CheckpointDiffTarget } from "./checkpointDiff.ts";
import type { ComposerPathSearchTarget } from "./composerPathSearch.ts";
import type { OlderSettled } from "./olderSettledThreads.ts";
import {
  createThreadSearchResultsAtomFamily,
  makeThreadSearchKey,
  THREAD_SEARCH_SETTLE_MS,
  visibleThreadSearch,
  type EnvironmentThreadSearchMatch,
  type SettledThreadSearch,
  type ThreadSearchResultsState,
  type ThreadSearchScope,
} from "./threadSearch.ts";
import { useDebouncedValue } from "./useDebouncedValue.ts";
import { mergeBranchRefPages, type VcsRefTarget } from "./vcsRef.ts";

export { useDebouncedValue } from "./useDebouncedValue.ts";
export type { CheckpointDiffTarget } from "./checkpointDiff.ts";
export type { ComposerPathSearchTarget } from "./composerPathSearch.ts";

const DEFAULT_PROJECT_PATH_SEARCH_DEBOUNCE_MS = 120;
const DEFAULT_COMPOSER_PATH_SEARCH_LIMIT = 80;
const THREAD_SEARCH_DEBOUNCE_MS = 120;
const THREAD_SEARCH_MULTI_ENV_DEBOUNCE_MS = 180;
const VCS_REF_LIST_LIMIT = 100;
const EMPTY_REFS: ReadonlyArray<VcsRef> = [];
const EMPTY_PROJECT_ENTRIES: ReadonlyArray<ProjectEntry> = [];
const INITIAL_BRANCH_CURSORS = [undefined] as const;
const EMPTY_THREAD_SEARCH_MATCHES: ReadonlyArray<EnvironmentThreadSearchMatch> = Object.freeze([]);

export interface StateQueryView<A> {
  readonly data: A | null;
  readonly error: string | null;
  readonly isPending: boolean;
  readonly isSuccess?: boolean;
  readonly refresh: () => void;
}

export interface FilesystemReadAccessView {
  readonly canReadFiles: boolean;
  readonly isPending: boolean;
  readonly error: string | null;
}

export type PaginatedBranchesTarget = VcsRefTarget & {
  readonly refKind?: VcsListRefsInput["refKind"];
};

export type ProjectPathSearchTarget = ComposerPathSearchTarget & {
  readonly kind?: ProjectEntryKind | undefined;
  readonly imageOnly?: boolean | undefined;
};

/** What the shared state query hooks take from the app that renders them. */
export interface StateQueryHooksApp {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly labelPrefix: string;
  readonly orchestrationEnvironment: {
    readonly threadSearch: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: OrchestrationV2SearchThreadsInput;
    }) => Atom.Atom<AsyncResult.AsyncResult<OrchestrationSearchThreadsResult, unknown>>;
    readonly fullThreadDiff: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: OrchestrationGetFullThreadDiffInput;
    }) => Atom.Atom<AsyncResult.AsyncResult<OrchestrationGetFullThreadDiffResult, unknown>>;
    readonly turnDiff: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: OrchestrationGetTurnDiffInput;
    }) => Atom.Atom<AsyncResult.AsyncResult<OrchestrationGetTurnDiffResult, unknown>>;
  };
  readonly olderSettledThreads: {
    readonly olderSettledAtom: (environmentId: EnvironmentId) => Atom.Atom<OlderSettled | null>;
    readonly searchAtom: (
      environmentId: EnvironmentId,
      search: OrchestrationV2SearchThreadsInput,
    ) => Atom.Atom<AsyncResult.AsyncResult<OrchestrationSearchThreadsResult, unknown>>;
  };
  readonly threadFamilies: {
    readonly mountRows: (
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
      key: string,
      rows: Atom.Atom<ReadonlyArray<OrchestrationV2ThreadFamily>>,
    ) => () => void;
  };
  readonly vcsEnvironment: {
    readonly listRefs: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: VcsListRefsInput;
    }) => Atom.Atom<AsyncResult.AsyncResult<VcsListRefsResult, unknown>>;
  };
  readonly projectEnvironment: {
    readonly searchEntries: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: ProjectSearchEntriesInput;
    }) => Atom.Atom<AsyncResult.AsyncResult<ProjectSearchEntriesResult, unknown>>;
  };
  readonly useEnvironmentsWithScope: (
    environments: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
    scope: AuthEnvironmentScope,
  ) => ReadonlySet<EnvironmentId>;
  readonly useFilesystemReadAccess: (
    environmentId: EnvironmentId | null,
    resolve?: M,
  ) => FilesystemReadAccessView;
  readonly useEnvironmentQuery: <A, E>(
    atom: Atom.Atom<AsyncResult.AsyncResult<A, E>> | null,
    resolve?: M,
  ) => StateQueryView<A>;
  readonly defaultResolve?: M;
  readonly useMessageResolver?: () => M;
  readonly projectPathSearchDebounceMs?: number;
  readonly composerPathSearchLimit?: number;
}

export function isPaginatedBranchesNextPagePending<E>(
  results: ReadonlyArray<AsyncResult.AsyncResult<VcsListRefsResult, E>>,
): boolean {
  const lastResult = results.at(-1);
  return (
    results.length > 1 &&
    lastResult?.waiting === true &&
    Option.isNone(AsyncResult.value(lastResult))
  );
}

function areProjectPathSearchTargetsEqual(
  left: ProjectPathSearchTarget,
  right: ProjectPathSearchTarget,
): boolean {
  return (
    left.environmentId === right.environmentId &&
    left.cwd === right.cwd &&
    left.query === right.query &&
    left.kind === right.kind &&
    left.imageOnly === right.imageOnly
  );
}

export function createStateQueryHooks(app: StateQueryHooksApp) {
  const { labelPrefix } = app;
  const defaultResolve: M = app.defaultResolve ?? mFallback;
  const useDefaultResolve = app.useMessageResolver ?? (() => defaultResolve);
  const projectPathSearchDebounceMs =
    app.projectPathSearchDebounceMs ?? DEFAULT_PROJECT_PATH_SEARCH_DEBOUNCE_MS;
  const composerPathSearchLimit = app.composerPathSearchLimit ?? DEFAULT_COMPOSER_PATH_SEARCH_LIMIT;

  const EMPTY_THREAD_SEARCH_ATOM = Atom.make<ThreadSearchResultsState>({
    matches: EMPTY_THREAD_SEARCH_MATCHES,
    isLoading: false,
    failed: false,
    rows: [],
  }).pipe(Atom.withLabel(`${labelPrefix}:thread-search:empty`));

  const olderSettledBeforeAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) => get(app.olderSettledThreads.olderSettledAtom(environmentId))?.before ?? null,
    ).pipe(Atom.withLabel(`${labelPrefix}:older-settled-before:${environmentId}`)),
  );

  // Whether any of these environments leaves older settled threads out, so short queries matter.
  const anyOlderSettledAtom = Atom.family((environmentIdsKey: string) =>
    Atom.make((get) =>
      (JSON.parse(environmentIdsKey) as ReadonlyArray<EnvironmentId>).some(
        (environmentId) => get(olderSettledBeforeAtom(environmentId)) !== null,
      ),
    ).pipe(Atom.withLabel(`${labelPrefix}:any-older-settled:${environmentIdsKey}`)),
  );

  const threadSearch = createThreadSearchResultsAtomFamily({
    getSearchAtom: (environmentId, input) =>
      input.olderSettledBefore === undefined
        ? app.orchestrationEnvironment.threadSearch({ environmentId, input })
        : app.olderSettledThreads.searchAtom(environmentId, input),
    olderSettledBefore: olderSettledBeforeAtom,
    labelPrefix: `${labelPrefix}:thread-search`,
  });

  /**
   * Server matches for a thread search: message hits, and on environments that leave older settled
   * threads out of the shell, the rows of the best older matches, mounted into the thread list
   * while they show so the caller's own ranking finds them.
   */
  function useThreadSearch(
    connectedEnvironmentIds: ReadonlyArray<EnvironmentId>,
    query: string,
    scope: ThreadSearchScope = {},
  ): {
    readonly matches: ReadonlyArray<EnvironmentThreadSearchMatch>;
    /** The query `matches` are for, which lags the typed one while a search runs. */
    readonly query: string;
    readonly isPending: boolean;
    /** False until the final response (or settle window) has rendered once, so all timely environments rank fairly. */
    readonly isSettled: boolean;
    /** No environment could run the search for the current query, so an empty result is not "no matches". */
    readonly failed: boolean;
  } {
    // A pasted wall of text searches by its start rather than failing the request.
    const normalizedQuery = query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_LENGTH).trim();
    const readable = app.useEnvironmentsWithScope(
      connectedEnvironmentIds.map((environmentId) => ({ environmentId })),
      AuthOrchestrationReadScope,
    );
    const environmentIds = connectedEnvironmentIds.filter((id) => readable.has(id));
    const scopedEnvironmentIds =
      scope.projectIdsByEnvironment === undefined
        ? environmentIds
        : environmentIds.filter(
            (environmentId) => (scope.projectIdsByEnvironment?.[environmentId]?.length ?? 0) > 0,
          );
    const debouncedQuery = useDebouncedValue(
      normalizedQuery,
      scopedEnvironmentIds.length > 1
        ? THREAD_SEARCH_MULTI_ENV_DEBOUNCE_MS
        : THREAD_SEARCH_DEBOUNCE_MS,
    );
    const anyOlderSettled = useAtomValue(anyOlderSettledAtom(JSON.stringify(scopedEnvironmentIds)));
    // Messages need a word of three or more letters; older settled titles match from two.
    const canSearch =
      scopedEnvironmentIds.length > 0 &&
      ((scope.titlesOnly !== true && messageSearchTokens(normalizedQuery).long.length > 0) ||
        (anyOlderSettled && normalizedQuery.length >= 2));
    const settledQuery = canSearch && normalizedQuery === debouncedQuery ? debouncedQuery : null;
    const searchKeyOf = (searchQuery: string) =>
      makeThreadSearchKey(environmentIds, searchQuery, scope);
    const searchKey = settledQuery === null ? null : searchKeyOf(settledQuery);
    const result = useAtomValue(
      searchKey === null ? EMPTY_THREAD_SEARCH_ATOM : threadSearch.results(searchKey),
    );
    const failed = settledQuery !== null && !result.isLoading && result.failed;
    // What fast environments returned shows without waiting for a slow one;
    // callers keep shown rows in place with `nextShownOrder`.
    const ready =
      settledQuery !== null &&
      (!result.isLoading || result.matches.length > 0 || result.rows.length > 0)
        ? { query: settledQuery, matches: result.matches }
        : null;
    // Kept from earlier renders: React's pattern for information from previous renders.
    const [previous, setPrevious] = useState<SettledThreadSearch | null>(null);
    if (ready !== null && previous?.matches !== ready.matches) setPrevious(ready);
    const visible = canSearch
      ? visibleThreadSearch(normalizedQuery, ready, previous)
      : { query: "", matches: EMPTY_THREAD_SEARCH_MATCHES };
    // The shown results' rows stay mounted until newer results replace them.
    const shownKey = visible.query === "" ? null : searchKeyOf(visible.query);
    const [mountedKey, setMountedKey] = useState<string | null>(null);
    // Rows reach callers' shells only once mounted, so the search stays pending until then.
    const isPending =
      canSearch &&
      (normalizedQuery !== debouncedQuery ||
        result.isLoading ||
        (result.rows.length > 0 && mountedKey !== searchKey));
    const [settledKey, setSettledKey] = useState<string | null>(null);
    if (settledKey !== null && settledKey !== shownKey) {
      setSettledKey(null);
    }
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the shown search results' rows into the thread family registry until newer results replace them
    useEffect(() => {
      if (shownKey === null) return;
      const environments = (JSON.parse(shownKey) as [ReadonlyArray<EnvironmentId>])[0];
      const releases = environments.map((environmentId) =>
        app.threadFamilies.mountRows(
          app.registry,
          environmentId,
          `search:${shownKey}`,
          threadSearch.rows(shownKey, environmentId),
        ),
      );
      setMountedKey(shownKey);
      return () => {
        for (const release of releases) release();
      };
    }, [shownKey]);
    const isShowingCurrentSearch = shownKey !== null && shownKey === searchKey;
    // Lock lags by one macrotask after loading ends (so the final environment and
    // any mounted older-settled rows rank unlocked first) or after the settle window.
    const settleDelayMs =
      !isShowingCurrentSearch || settledKey === shownKey
        ? null
        : result.isLoading
          ? THREAD_SEARCH_SETTLE_MS
          : 0;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- locks multi-environment result order after the final response renders or the settle window expires
    useEffect(() => {
      if (settleDelayMs === null || shownKey === null) return;
      // @effect-diagnostics-next-line globalTimers:off - React settle timer runs outside an Effect runtime.
      const timer = setTimeout(() => {
        setSettledKey(shownKey);
      }, settleDelayMs);
      return () => {
        clearTimeout(timer);
      };
    }, [settleDelayMs, shownKey]);
    const isSettled = shownKey !== null && settledKey === shownKey;
    return {
      matches: visible.matches,
      query: visible.query,
      isPending,
      isSettled,
      failed,
    };
  }

  function vcsRefPageAtom(targetKey: string, cursor: number | undefined) {
    const [environmentId, cwd, query, refKind] = JSON.parse(targetKey) as [
      EnvironmentId,
      string,
      string,
      VcsListRefsInput["refKind"] | null,
    ];
    return app.vcsEnvironment.listRefs({
      environmentId,
      input: {
        cwd,
        ...(query.length > 0 ? { query } : {}),
        ...(cursor === undefined ? {} : { cursor }),
        ...(refKind ? { refKind } : {}),
        limit: VCS_REF_LIST_LIMIT,
      },
    });
  }

  const EMPTY_VCS_REF_PAGES_ATOM = Atom.make<
    ReadonlyArray<Atom.Type<ReturnType<typeof vcsRefPageAtom>>>
  >([]).pipe(Atom.withLabel(`${labelPrefix}:vcs-ref-pages:empty`));

  const vcsRefPagesAtom = Atom.family((pagesKey: string) => {
    const [targetKey, cursors] = JSON.parse(pagesKey) as [string, Array<number | null>];
    const pageAtoms = cursors.map((cursor) => vcsRefPageAtom(targetKey, cursor ?? undefined));
    return Atom.make((get) => pageAtoms.map((atom) => get(atom))).pipe(
      Atom.withLabel(`${labelPrefix}:vcs-ref-pages:${pagesKey}`),
    );
  });

  function usePaginatedBranches(target: PaginatedBranchesTarget, resolve?: M) {
    const fallbackResolve = useDefaultResolve();
    const activeResolve = resolve ?? fallbackResolve;
    // Leave unkeyed; mismatches already reset cursors, and a seeded key would break caching across the hook.
    const [pagination, setPagination] = useState<{
      readonly targetKey: string | null;
      readonly cursors: ReadonlyArray<number | undefined>;
    }>({
      targetKey: null,
      cursors: INITIAL_BRANCH_CURSORS,
    });
    const { environmentId, cwd, refKind } = target;
    const query = trimAsciiWhitespace(target.query ?? "");
    const targetKey =
      environmentId !== null && cwd !== null
        ? JSON.stringify([environmentId, cwd, query, refKind ?? null])
        : null;
    const cursors =
      pagination.targetKey === targetKey ? pagination.cursors : INITIAL_BRANCH_CURSORS;
    const pagesKey = targetKey === null ? null : JSON.stringify([targetKey, cursors]);
    const results = useAtomValue(
      pagesKey === null ? EMPTY_VCS_REF_PAGES_ATOM : vcsRefPagesAtom(pagesKey),
    );
    const data = useMemo<VcsListRefsResult | null>(() => {
      const values = results.flatMap((result) => {
        const value = AsyncResult.getOrElse(result, () => null);
        return value === null ? [] : [value];
      });
      const first = values[0] ?? null;
      const last = values.at(-1) ?? null;
      return first === null || last === null
        ? null
        : {
            refs: mergeBranchRefPages(values),
            isRepo: first.isRepo,
            hasPrimaryRemote: first.hasPrimaryRemote,
            nextCursor: last.nextCursor,
            totalCount: Math.max(...values.map((value) => value.totalCount)),
          };
    }, [results]);
    const failed = results.find((result) => result._tag === "Failure");
    const isPending = results.some((result) => result.waiting);
    const isLoadingFirstPage = data === null && isPending && failed === undefined;
    // A new search keeps showing the last refs from the same checkout until its first page arrives.
    const sourceKey = targetKey === null ? null : JSON.stringify([environmentId, cwd]);
    const [settled, setSettled] = useState<{
      readonly sourceKey: string;
      readonly results: typeof results;
      readonly data: VcsListRefsResult;
    } | null>(null);
    if (data !== null && sourceKey !== null && settled?.results !== results) {
      setSettled({ sourceKey, results, data });
    }
    const shownData = isLoadingFirstPage && settled?.sourceKey === sourceKey ? settled.data : data;
    const isFetchingNextPage = isPaginatedBranchesNextPagePending(results);
    const error =
      failed?._tag === "Failure"
        ? (() => {
            const cause = Cause.squash(failed.cause);
            return (
              (cause instanceof Error ? errorDisplayMessage(cause, activeResolve) : null) ??
              activeResolve(msg("Failed to load refs."))
            );
          })()
        : null;
    const refresh = useCallback(() => {
      setPagination({ targetKey, cursors: INITIAL_BRANCH_CURSORS });
      if (targetKey !== null) {
        app.registry.refresh(vcsRefPageAtom(targetKey, undefined));
      }
    }, [targetKey]);
    const nextCursor = data?.nextCursor;
    const loadNext = useCallback(() => {
      if (targetKey === null || nextCursor === null || nextCursor === undefined) {
        return;
      }
      setPagination((current) => {
        const currentCursors =
          current.targetKey === targetKey ? current.cursors : INITIAL_BRANCH_CURSORS;
        return currentCursors.includes(nextCursor)
          ? { targetKey, cursors: currentCursors }
          : { targetKey, cursors: [...currentCursors, nextCursor] };
      });
    }, [targetKey, nextCursor]);

    return {
      data: shownData,
      refs: shownData?.refs ?? EMPTY_REFS,
      error,
      isPending,
      isLoadingFirstPage,
      isFetchingNextPage,
      refresh,
      loadNext,
    };
  }

  function useProjectPathSearch(
    target: ProjectPathSearchTarget,
    limit: number,
    options?: { readonly allowEmptyQuery?: boolean },
    resolve?: M,
  ) {
    const fallbackResolve = useDefaultResolve();
    const activeResolve = resolve ?? fallbackResolve;
    const allowEmptyQuery = options?.allowEmptyQuery === true;
    const normalizedQuery = target.query == null ? null : target.query.trim();
    const normalizedTarget = useMemo<ProjectPathSearchTarget>(
      () => ({
        environmentId: target.environmentId,
        cwd: target.cwd,
        query: normalizedQuery,
        kind: target.kind,
        imageOnly: target.imageOnly,
      }),
      [target.environmentId, target.cwd, normalizedQuery, target.kind, target.imageOnly],
    );
    const debouncedTarget = useDebouncedValue(normalizedTarget, projectPathSearchDebounceMs);
    const fileAccess = app.useFilesystemReadAccess(debouncedTarget.environmentId, activeResolve);
    const { canReadFiles } = fileAccess;
    const searchTarget =
      debouncedTarget.environmentId !== null &&
      debouncedTarget.cwd !== null &&
      debouncedTarget.query !== null &&
      (allowEmptyQuery || debouncedTarget.query.length > 0)
        ? {
            environmentId: debouncedTarget.environmentId,
            input: {
              cwd: debouncedTarget.cwd,
              query: debouncedTarget.query.slice(0, 256).replace(/[\uD800-\uDBFF]$/, ""),
              limit,
              ...(debouncedTarget.kind ? { kind: debouncedTarget.kind } : {}),
              ...(debouncedTarget.imageOnly ? { imageOnly: true } : {}),
            },
          }
        : null;
    const result = app.useEnvironmentQuery(
      canReadFiles && searchTarget !== null
        ? app.projectEnvironment.searchEntries(searchTarget)
        : null,
      activeResolve,
    );
    const hasTarget = searchTarget !== null;
    const isSameCheckout =
      normalizedTarget.environmentId === debouncedTarget.environmentId &&
      normalizedTarget.cwd === debouncedTarget.cwd;
    // A new query keeps showing the last entries from the same folder until its answer arrives.
    const sourceKey =
      searchTarget === null
        ? null
        : JSON.stringify([
            searchTarget.environmentId,
            searchTarget.input.cwd,
            debouncedTarget.kind ?? null,
            debouncedTarget.imageOnly === true,
          ]);
    const [settled, setSettled] = useState<{
      readonly sourceKey: string;
      readonly data: NonNullable<typeof result.data>;
      readonly target: typeof debouncedTarget;
    } | null>(null);
    if (result.data !== null && sourceKey !== null && settled?.data !== result.data) {
      setSettled({ sourceKey, data: result.data, target: debouncedTarget });
    }
    const kept =
      result.data === null && result.isPending && !result.error && settled?.sourceKey === sourceKey
        ? settled
        : null;
    const shownData = kept?.data ?? result.data;
    // Kept entries answer the earlier query, so stale picks stay rejectable by their target.
    const shownTarget = kept?.target ?? debouncedTarget;

    return {
      // Entries from another checkout must not be offered while the new one is debounced.
      entries: isSameCheckout
        ? (shownData?.entries ?? EMPTY_PROJECT_ENTRIES)
        : EMPTY_PROJECT_ENTRIES,
      error:
        !hasTarget || fileAccess.isPending
          ? null
          : canReadFiles
            ? result.error
            : (fileAccess.error ?? activeResolve(msg("This connection cannot search host files."))),
      isPending:
        !areProjectPathSearchTargetsEqual(normalizedTarget, debouncedTarget) ||
        (hasTarget && (fileAccess.isPending || result.isPending)),
      searchedTarget: shownTarget,
      searchedQuery: shownTarget.query ?? "",
      truncated: shownData?.truncated ?? false,
      refresh: result.refresh,
    };
  }

  function useComposerPathSearch(target: ComposerPathSearchTarget, resolve?: M) {
    return useProjectPathSearch(
      target,
      composerPathSearchLimit,
      { allowEmptyQuery: true },
      resolve,
    );
  }

  function useCheckpointDiff(
    target: CheckpointDiffTarget,
    options?: { readonly enabled?: boolean },
  ) {
    const targets =
      options?.enabled === false
        ? { fullThread: null, turn: null }
        : buildCheckpointDiffTargets(target);
    const fullThread = app.useEnvironmentQuery(
      targets.fullThread === null
        ? null
        : app.orchestrationEnvironment.fullThreadDiff(targets.fullThread),
    );
    const turn = app.useEnvironmentQuery(
      targets.turn === null ? null : app.orchestrationEnvironment.turnDiff(targets.turn),
    );
    return targets.fullThread === null ? turn : fullThread;
  }

  return {
    useDebouncedValue,
    useThreadSearch,
    usePaginatedBranches,
    useProjectPathSearch,
    useComposerPathSearch,
    useCheckpointDiff,
  };
}
