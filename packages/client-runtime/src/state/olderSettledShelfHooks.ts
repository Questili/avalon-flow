import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, OrchestrationV2ThreadFamily, ProjectId } from "@t3tools/contracts";
import type { Atom, AtomRegistry } from "effect/reactivity";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  isListedSettledThread,
  settledShelfFrontier,
  sortOlderSettledScopes,
  unloadedOlderSettledCount,
  wantedOlderSettledPages,
  type OlderSettled,
  type OlderSettledScope,
  type OlderSettledShelfEnvironment,
} from "./olderSettledThreads.ts";

const NO_PAGES: ReadonlyMap<EnvironmentId, number> = new Map();

/** What the shared older-settled shelf hooks take from the app that renders them. */
export interface OlderSettledShelfHooksApp {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly olderSettledThreads: {
    readonly olderSettledAtom: (environmentId: EnvironmentId) => Atom.Atom<OlderSettled | null>;
    readonly shelfAtom: (
      scopes: ReadonlyArray<{ readonly scope: OlderSettledScope; readonly pages: number }>,
    ) => Atom.Atom<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>;
    readonly retryPages: (
      registry: AtomRegistry.AtomRegistry,
      scope: OlderSettledScope,
      pages: number,
    ) => void;
    readonly pageRowsAtom: (
      scope: OlderSettledScope,
      pages: number,
    ) => Atom.Atom<ReadonlyArray<OrchestrationV2ThreadFamily>>;
    readonly rowsKey: (scope: OlderSettledScope, pages: number) => string;
  };
  readonly threadFamilies: {
    readonly mountRows: (
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
      key: string,
      rows: Atom.Atom<ReadonlyArray<OrchestrationV2ThreadFamily>>,
    ) => () => void;
  };
}

export interface OlderSettledShelfState {
  readonly environments: ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>;
  readonly visibleCount: number;
  readonly pages: ReadonlyMap<EnvironmentId, number>;
  readonly grow: (next: ReadonlyMap<EnvironmentId, number>) => void;
  readonly isListed: (thread: EnvironmentThreadShell) => boolean;
  /** Older settled threads in scope that are not local; add it to the local Settled rows. */
  readonly unloadedCount: (threads: ReadonlyArray<EnvironmentThreadShell>) => number;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly retry: () => void;
}

export function createOlderSettledShelfHooks(app: OlderSettledShelfHooksApp) {
  /**
   * The Settled shelf for one scope when shells leave older settled threads out: which rows it may
   * list, how many threads it holds in all, and the pages read below each environment's cut, whose
   * rows merge into the thread list. `useOlderSettledShelfGrowth` reads the next pages.
   */
  function useOlderSettledShelf(input: {
    readonly scopes: ReadonlyArray<OlderSettledScope>;
    /** A collapsed shelf mounts no pages, so a reconnect reads none; expanding restores them. */
    readonly expanded: boolean;
    /** Rows the shelf shows; pages are read until it lists that many. */
    readonly visibleCount: number;
  }): OlderSettledShelfState {
    const sortedScopes = useMemo(() => sortOlderSettledScopes(input.scopes), [input.scopes]);
    const scopeKey = JSON.stringify(sortedScopes);
    const scopes = useMemo(
      () => JSON.parse(scopeKey) as ReadonlyArray<OlderSettledScope>,
      [scopeKey],
    );
    const [requested, setRequested] = useState({ scopeKey, pages: NO_PAGES });
    const pages = requested.scopeKey === scopeKey && input.expanded ? requested.pages : NO_PAGES;
    const shelfScopes = scopes.map((scope) => ({
      scope,
      pages: pages.get(scope.environmentId) ?? 0,
    }));
    const shelfKey = JSON.stringify(shelfScopes);
    const shelf = useAtomValue(app.olderSettledThreads.shelfAtom(shelfScopes));
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the requested older settled pages into the thread family registry while shown
    useEffect(() => {
      const releases = (JSON.parse(shelfKey) as typeof shelfScopes).flatMap(({ scope, pages }) =>
        pages === 0
          ? []
          : [
              app.threadFamilies.mountRows(
                app.registry,
                scope.environmentId,
                app.olderSettledThreads.rowsKey(scope, pages),
                app.olderSettledThreads.pageRowsAtom(scope, pages),
              ),
            ],
      );
      return () => {
        for (const release of releases) release();
      };
    }, [shelfKey]);

    const grow = useCallback(
      (next: ReadonlyMap<EnvironmentId, number>) => setRequested({ scopeKey, pages: next }),
      [scopeKey],
    );
    const frontier = useMemo(() => settledShelfFrontier([...shelf.values()]), [shelf]);
    const isListed = useCallback(
      (thread: EnvironmentThreadShell) => isListedSettledThread(thread.source, frontier),
      [frontier],
    );
    const unloadedCount = useCallback(
      (threads: ReadonlyArray<EnvironmentThreadShell>) =>
        unloadedOlderSettledCount({
          olderSettled: (environmentId) => shelf.get(environmentId)?.older ?? null,
          scopes,
          threads,
        }),
      [shelf, scopes],
    );
    const retry = useCallback(() => {
      const currentLoaded = (JSON.parse(shelfKey) as typeof shelfScopes).filter(
        ({ pages }) => pages > 0,
      );
      for (const { scope, pages } of currentLoaded) {
        app.olderSettledThreads.retryPages(app.registry, scope, pages);
      }
    }, [shelfKey]);
    const pagesOf = (environmentId: EnvironmentId) => shelf.get(environmentId)?.pages;
    const loaded = shelfScopes.filter(({ pages }) => pages > 0);
    const visibleCount = input.expanded ? input.visibleCount : 0;
    const loading = loaded.some(({ scope }) => pagesOf(scope.environmentId)?.status === "pending");
    const failed = loaded.some(({ scope }) => pagesOf(scope.environmentId)?.status === "failed");
    return useMemo(
      () => ({
        environments: shelf,
        visibleCount,
        pages,
        grow,
        isListed,
        unloadedCount,
        loading,
        failed,
        retry,
      }),
      [shelf, visibleCount, pages, grow, isListed, unloadedCount, loading, failed, retry],
    );
  }

  /** Reads the next pages while the shelf lists fewer rows than it shows. */
  function useOlderSettledShelfGrowth(
    shelf: OlderSettledShelfState,
    listedSettledThreads: ReadonlyArray<EnvironmentThreadShell>,
  ) {
    const wanted = wantedOlderSettledPages({
      requested: shelf.pages,
      environments: shelf.environments,
      listedCount: listedSettledThreads.length,
      visibleCount: shelf.visibleCount,
    });
    const { grow, pages } = shelf;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests more older settled pages when the listed threads cannot fill the visible count
    useEffect(() => {
      if (wanted !== pages) grow(wanted);
    }, [wanted, pages, grow]);
  }

  /**
   * Threads of these projects that this client does not hold (older settled threads), for counts
   * shown outside the shelf, such as a removal confirm.
   */
  function readUnloadedThreadCount(
    members: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly id: ProjectId }>,
    threads: ReadonlyArray<EnvironmentThreadShell>,
  ): number {
    return unloadedOlderSettledCount({
      olderSettled: (environmentId) =>
        app.registry.get(app.olderSettledThreads.olderSettledAtom(environmentId)),
      scopes: [...new Set(members.map((member) => member.environmentId))].map((environmentId) => ({
        environmentId,
        projectIds: members.flatMap((member) =>
          member.environmentId === environmentId ? [member.id] : [],
        ),
      })),
      threads: threads.filter((thread) =>
        members.some(
          (member) =>
            member.environmentId === thread.environmentId && member.id === thread.projectId,
        ),
      ),
    });
  }

  return {
    useOlderSettledShelf,
    useOlderSettledShelfGrowth,
    readUnloadedThreadCount,
  };
}
