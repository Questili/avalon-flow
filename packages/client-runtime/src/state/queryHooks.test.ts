import {
  AuthKinChatScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type AuthEnvironmentScope,
  type OrchestrationV2ThreadShell,
  type VcsListRefsInput,
  type VcsListRefsResult,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { mFallback, msg } from "gt-i18n";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { translatableError } from "../errors/index.ts";

// Minimal stateful React hook harness for running hooks in Node tests without react-dom.
const hookRuntime = vi.hoisted(() => {
  interface EffectSlot {
    deps: ReadonlyArray<unknown> | undefined;
    cleanup: (() => void) | void;
    effect: () => (() => void) | void;
    pending: boolean;
  }
  interface HookSession {
    registry: AtomRegistry.AtomRegistry;
    states: Array<unknown>;
    memos: Array<{ value: unknown; deps: ReadonlyArray<unknown> | undefined }>;
    effects: Array<EffectSlot>;
    stateIndex: number;
    memoIndex: number;
    effectIndex: number;
    dirty: boolean;
  }
  let current: HookSession | null = null;

  const depsChanged = (
    prev: ReadonlyArray<unknown> | undefined,
    next: ReadonlyArray<unknown> | undefined,
  ) =>
    prev === undefined ||
    next === undefined ||
    prev.length !== next.length ||
    prev.some((item, index) => !Object.is(item, next[index]));

  return {
    createSession(registry: AtomRegistry.AtomRegistry): HookSession {
      return {
        registry,
        states: [],
        memos: [],
        effects: [],
        stateIndex: 0,
        memoIndex: 0,
        effectIndex: 0,
        dirty: false,
      };
    },
    render<A>(session: HookSession, fn: () => A, options?: { readonly flushEffects?: boolean }): A {
      const prev = current;
      current = session;
      let result!: A;
      try {
        let passes = 0;
        do {
          session.dirty = false;
          session.stateIndex = 0;
          session.memoIndex = 0;
          session.effectIndex = 0;
          result = fn();
          passes += 1;
          if (passes > 20) throw new Error("Too many re-renders in hook test harness");
        } while (session.dirty);

        if (options?.flushEffects !== false) {
          for (const slot of session.effects) {
            if (!slot.pending) continue;
            slot.pending = false;
            slot.cleanup?.();
            slot.cleanup = slot.effect();
          }
          if (session.dirty) {
            return this.render(session, fn, options);
          }
        }
      } finally {
        current = prev;
      }
      return result;
    },
    flushEffects<A>(session: HookSession, fn: () => A): A {
      for (const slot of session.effects) {
        if (!slot.pending) continue;
        slot.pending = false;
        slot.cleanup?.();
        slot.cleanup = slot.effect();
      }
      return this.render(session, fn);
    },
    unmount(session: HookSession) {
      for (const slot of session.effects) {
        slot.cleanup?.();
        slot.cleanup = undefined;
      }
    },
    useState<A>(initial: A | (() => A)): [A, (next: A | ((prev: A) => A)) => void] {
      const session = current!;
      const index = session.stateIndex++;
      if (index >= session.states.length) {
        session.states.push(typeof initial === "function" ? (initial as () => A)() : initial);
      }
      const setState = (next: A | ((prev: A) => A)) => {
        const prev = session.states[index] as A;
        const resolved = typeof next === "function" ? (next as (prev: A) => A)(prev) : next;
        if (!Object.is(prev, resolved)) {
          session.states[index] = resolved;
          session.dirty = true;
        }
      };
      return [session.states[index] as A, setState];
    },
    useEffect(effect: () => (() => void) | void, deps?: ReadonlyArray<unknown>) {
      const session = current!;
      const index = session.effectIndex++;
      const existing = session.effects[index];
      if (!existing) {
        session.effects.push({ deps, cleanup: undefined, effect, pending: true });
      } else if (depsChanged(existing.deps, deps)) {
        existing.deps = deps;
        existing.effect = effect;
        existing.pending = true;
      }
    },
    useMemo<A>(factory: () => A, deps?: ReadonlyArray<unknown>): A {
      const session = current!;
      const index = session.memoIndex++;
      const existing = session.memos[index];
      if (!existing || depsChanged(existing.deps, deps)) {
        const value = factory();
        session.memos[index] = { value, deps };
        return value;
      }
      return existing.value as A;
    },
    useCallback<A>(callback: A, deps?: ReadonlyArray<unknown>): A {
      return this.useMemo(() => callback, deps);
    },
    useAtomValue<A>(atom: Atom.Atom<A>): A {
      return current!.registry.get(atom);
    },
  };
});

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: <A>(initial: A | (() => A)) => hookRuntime.useState(initial),
  useEffect: (effect: () => (() => void) | void, deps?: ReadonlyArray<unknown>) =>
    hookRuntime.useEffect(effect, deps),
  useMemo: <A>(factory: () => A, deps?: ReadonlyArray<unknown>) =>
    hookRuntime.useMemo(factory, deps),
  useCallback: <A>(callback: A, deps?: ReadonlyArray<unknown>) =>
    hookRuntime.useCallback(callback, deps),
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: <A>(atom: Atom.Atom<A>) => hookRuntime.useAtomValue(atom),
}));

import {
  createStateQueryHooks,
  isPaginatedBranchesNextPagePending,
  useDebouncedValue,
  type StateQueryHooksApp,
} from "./queryHooks.ts";

afterEach(() => {
  vi.useRealTimers();
});

const envA = EnvironmentId.make("env-a");
const envB = EnvironmentId.make("env-b");
const projectA = ProjectId.make("project-a");
const threadA = ThreadId.make("thread-a");

function makeOlderThreadShell(id: ThreadId): OrchestrationV2ThreadShell {
  return {
    id,
    projectId: projectA,
    title: "Older thread",
    modelSelection: { provider: "codex", model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    gitRoot: null,
    lineage: { kind: "root" },
    delegatedFrom: null,
    settledOverride: null,
    settledAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
    createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
    latestTurn: null,
    session: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingApprovalCount: 0,
    pendingUserInputCount: 0,
    archivedAt: null,
    lastVisitedAt: null,
    estimatedContextTokens: null,
    contextWindowTokens: null,
  } as unknown as OrchestrationV2ThreadShell;
}

function makeApp(
  registry: AtomRegistry.AtomRegistry,
  overrides: Partial<StateQueryHooksApp> = {},
): StateQueryHooksApp {
  return {
    registry,
    labelPrefix: "test",
    orchestrationEnvironment: {
      threadSearch: () => Atom.make(AsyncResult.success({ matches: [] })),
      fullThreadDiff: () => Atom.make(AsyncResult.initial()),
      turnDiff: () => Atom.make(AsyncResult.initial()),
    },
    olderSettledThreads: {
      olderSettledAtom: () => Atom.make(null),
      searchAtom: () => Atom.make(AsyncResult.success({ matches: [] })),
    },
    threadFamilies: {
      mountRows: () => () => {},
    },
    vcsEnvironment: {
      listRefs: () => Atom.make(AsyncResult.initial()),
    },
    projectEnvironment: {
      searchEntries: () => Atom.make(AsyncResult.initial()),
    },
    useEnvironmentsWithScope: (environments) => new Set(environments.map((e) => e.environmentId)),
    useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
    useEnvironmentQuery: (atom) => {
      if (atom === null) {
        return { data: null, error: null, isPending: false, isSuccess: false, refresh: () => {} };
      }
      const result = registry.get(atom);
      return {
        data: AsyncResult.getOrElse(result, () => null),
        error: result._tag === "Failure" ? "failed" : null,
        isPending: result.waiting,
        isSuccess: result._tag === "Success",
        refresh: () => {},
      };
    },
    defaultResolve: mFallback,
    ...overrides,
  };
}

describe("useDebouncedValue", () => {
  it("publishes the latest value after delayMs and cancels prior timers", () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    const session = hookRuntime.createSession(registry);

    expect(hookRuntime.render(session, () => useDebouncedValue("a", 120))).toBe("a");
    expect(hookRuntime.render(session, () => useDebouncedValue("ab", 120))).toBe("a");

    vi.advanceTimersByTime(100);
    expect(hookRuntime.render(session, () => useDebouncedValue("abc", 120))).toBe("a");

    vi.advanceTimersByTime(119);
    expect(hookRuntime.render(session, () => useDebouncedValue("abc", 120))).toBe("a");

    vi.advanceTimersByTime(1);
    expect(hookRuntime.render(session, () => useDebouncedValue("abc", 120))).toBe("abc");

    hookRuntime.unmount(session);
    registry.dispose();
  });
});

describe("createStateQueryHooks", () => {
  it("filters environments lacking AuthOrchestrationReadScope and tracks mountedKey pending state", () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    const searchRequests: Array<EnvironmentId> = [];
    const mountCalls: Array<{ environmentId: EnvironmentId; key: string }> = [];
    let grantedScopes: ReadonlyArray<AuthEnvironmentScope> = [AuthKinChatScope];

    const hooks = createStateQueryHooks(
      makeApp(registry, {
        useEnvironmentsWithScope: (environments, scope) =>
          new Set(grantedScopes.includes(scope) ? environments.map((e) => e.environmentId) : []),
        olderSettledThreads: {
          olderSettledAtom: () =>
            Atom.make({
              before: "2026-01-01T00:00:00.000Z",
              beforeMs: Date.parse("2026-01-01T00:00:00.000Z"),
              counts: new Map([[projectA, 1]]),
            }),
          searchAtom: (environmentId) => {
            searchRequests.push(environmentId);
            return Atom.make(
              AsyncResult.success({
                matches: [],
                threads: [makeOlderThreadShell(threadA)],
                snapshotSequence: 1,
              }),
            );
          },
        },
        threadFamilies: {
          mountRows: (_registry, environmentId, key) => {
            mountCalls.push({ environmentId, key });
            return () => {};
          },
        },
      }),
    );

    const session = hookRuntime.createSession(registry);
    // Without AuthOrchestrationReadScope, no search requests are sent.
    const blocked = hookRuntime.render(session, () => hooks.useThreadSearch([envA], "invoice"));
    expect(searchRequests).toHaveLength(0);
    expect(blocked.isPending).toBe(false);

    // With AuthOrchestrationReadScope, older rows keep isPending true until mounted.
    grantedScopes = [AuthOrchestrationReadScope];
    const beforeMount = hookRuntime.render(
      session,
      () => hooks.useThreadSearch([envA], "invoice"),
      { flushEffects: false },
    );
    expect(searchRequests).toEqual([envA]);
    expect(beforeMount.isPending).toBe(true);
    expect(mountCalls).toHaveLength(0);

    const afterMount = hookRuntime.flushEffects(session, () =>
      hooks.useThreadSearch([envA], "invoice"),
    );
    expect(mountCalls).toHaveLength(1);
    expect(afterMount.isPending).toBe(false);

    hookRuntime.unmount(session);
    registry.dispose();
  });

  it("caches paginated branch pages in factory-scoped Atom.family, supports refKind, and formats errors", () => {
    const registry = AtomRegistry.make();
    const listRefs = vi.fn(({ input }: { environmentId: EnvironmentId; input: VcsListRefsInput }) =>
      Atom.make(
        AsyncResult.success<VcsListRefsResult>({
          refs: [
            {
              name: `${input.refKind ?? "branch"}:${input.cursor ?? 0}`,
              current: false,
              isDefault: false,
              worktreePath: null,
            },
          ],
          isRepo: true,
          hasPrimaryRemote: true,
          nextCursor: input.cursor === undefined ? 100 : null,
          totalCount: 2,
        }),
      ),
    );
    const refreshSpy = vi.spyOn(registry, "refresh");

    const hooksA = createStateQueryHooks(
      makeApp(registry, { labelPrefix: "app-a", vcsEnvironment: { listRefs } }),
    );
    const hooksB = createStateQueryHooks(
      makeApp(registry, { labelPrefix: "app-b", vcsEnvironment: { listRefs } }),
    );

    const sessionA = hookRuntime.createSession(registry);
    const first = hookRuntime.render(sessionA, () =>
      hooksA.usePaginatedBranches({ environmentId: envA, cwd: "/repo", refKind: "local" }),
    );
    const second = hookRuntime.render(sessionA, () =>
      hooksA.usePaginatedBranches({ environmentId: envA, cwd: "/repo", refKind: "local" }),
    );
    expect(listRefs).toHaveBeenCalledTimes(1);
    expect(listRefs).toHaveBeenCalledWith({
      environmentId: envA,
      input: { cwd: "/repo", refKind: "local", limit: 100 },
    });
    expect(second.data).toBe(first.data);
    expect(second.refs).toBe(first.refs);
    expect(second.refresh).toBe(first.refresh);
    expect(second.loadNext).toBe(first.loadNext);
    expect(second.isLoadingFirstPage).toBe(false);

    // A second factory instance has its own Atom.family cache.
    const sessionB = hookRuntime.createSession(registry);
    hookRuntime.render(sessionB, () =>
      hooksB.usePaginatedBranches({ environmentId: envA, cwd: "/repo", refKind: "local" }),
    );
    expect(listRefs).toHaveBeenCalledTimes(2);

    // Pagination and refresh.
    second.loadNext();
    const page2 = hookRuntime.render(sessionA, () =>
      hooksA.usePaginatedBranches({ environmentId: envA, cwd: "/repo", refKind: "local" }),
    );
    expect(page2.refs.map((r) => r.name)).toEqual(["local:0", "local:100"]);

    page2.refresh();
    const afterRefresh = hookRuntime.render(sessionA, () =>
      hooksA.usePaginatedBranches({ environmentId: envA, cwd: "/repo", refKind: "local" }),
    );
    expect(afterRefresh.refs.map((r) => r.name)).toEqual(["local:0"]);
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    // Loading first page and errorDisplayMessage formatting.
    const pendingAtom = Atom.make(AsyncResult.initial<VcsListRefsResult, Error>(true));
    const failedAtom = Atom.make(
      AsyncResult.failure<VcsListRefsResult, Error>(
        Cause.fail(translatableError(msg("Custom branch error."))),
      ),
    );
    const errorHooks = createStateQueryHooks(
      makeApp(registry, {
        labelPrefix: "app-err",
        vcsEnvironment: {
          listRefs: ({ input }) => (input.query === "fail" ? failedAtom : pendingAtom),
        },
      }),
    );
    const errSession = hookRuntime.createSession(registry);
    const loading = hookRuntime.render(errSession, () =>
      errorHooks.usePaginatedBranches({ environmentId: envA, cwd: "/repo", query: "wait" }),
    );
    expect(loading.isLoadingFirstPage).toBe(true);
    expect(loading.error).toBeNull();

    const failed = hookRuntime.render(errSession, () =>
      errorHooks.usePaginatedBranches({ environmentId: envA, cwd: "/repo", query: "fail" }),
    );
    expect(failed.isLoadingFirstPage).toBe(false);
    expect(failed.error).toBe("Custom branch error.");

    hookRuntime.unmount(sessionA);
    hookRuntime.unmount(sessionB);
    hookRuntime.unmount(errSession);
    registry.dispose();
  });

  it("detects next-page pending state via isPaginatedBranchesNextPagePending", () => {
    const page1 = AsyncResult.success<VcsListRefsResult>({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: true,
      nextCursor: 100,
      totalCount: 200,
    });
    expect(isPaginatedBranchesNextPagePending([page1])).toBe(false);
    expect(isPaginatedBranchesNextPagePending([page1, AsyncResult.initial(true)])).toBe(true);
    expect(
      isPaginatedBranchesNextPagePending([
        page1,
        AsyncResult.success(page1.value, { waiting: true }),
      ]),
    ).toBe(false);
  });

  it("protects against stale checkouts and applies per-client debounce/limit defaults in path search", () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    const searchEntriesAtom = Atom.make(
      AsyncResult.success({
        entries: [{ path: "src/index.ts", kind: "file" as const }],
        truncated: true,
      }),
    );
    const searchEntries = vi.fn(() => searchEntriesAtom);
    const hooks = createStateQueryHooks(
      makeApp(registry, {
        projectEnvironment: { searchEntries },
        projectPathSearchDebounceMs: 200,
        composerPathSearchLimit: 20,
      }),
    );

    const session = hookRuntime.createSession(registry);
    const initial = hookRuntime.render(session, () =>
      hooks.useComposerPathSearch({ environmentId: envA, cwd: "/repo-a", query: " src " }),
    );
    expect(initial.entries).toEqual([{ path: "src/index.ts", kind: "file" }]);
    expect(initial.searchedQuery).toBe("src");
    expect(initial.searchedTarget).toMatchObject({
      environmentId: envA,
      cwd: "/repo-a",
      query: "src",
    });
    expect(initial.truncated).toBe(true);
    expect(searchEntries).toHaveBeenLastCalledWith({
      environmentId: envA,
      input: { cwd: "/repo-a", query: "src", limit: 20 },
    });

    // Switching checkout hides stale entries immediately while debouncing.
    const switching = hookRuntime.render(session, () =>
      hooks.useComposerPathSearch({ environmentId: envB, cwd: "/repo-b", query: "src" }),
    );
    expect(switching.entries).toEqual([]);
    expect(switching.isPending).toBe(true);

    vi.advanceTimersByTime(200);
    const settled = hookRuntime.render(session, () =>
      hooks.useComposerPathSearch({ environmentId: envB, cwd: "/repo-b", query: "src" }),
    );
    expect(settled.entries).toEqual([{ path: "src/index.ts", kind: "file" }]);
    expect(settled.isPending).toBe(false);

    hookRuntime.unmount(session);
    registry.dispose();
  });

  it("delegates useCheckpointDiff to buildCheckpointDiffTargets and respects enabled guard", () => {
    const registry = AtomRegistry.make();
    const fullThreadDiff = vi.fn(() => Atom.make(AsyncResult.success({ diff: "full" } as never)));
    const turnDiff = vi.fn(() => Atom.make(AsyncResult.success({ diff: "turn" } as never)));
    const hooks = createStateQueryHooks(
      makeApp(registry, {
        orchestrationEnvironment: {
          threadSearch: () => Atom.make(AsyncResult.success({ matches: [] })),
          fullThreadDiff,
          turnDiff,
        },
      }),
    );

    const session = hookRuntime.createSession(registry);
    const full = hookRuntime.render(session, () =>
      hooks.useCheckpointDiff({
        environmentId: envA,
        threadId: threadA,
        fromTurnCount: 0,
        toTurnCount: 3,
        ignoreWhitespace: false,
      }),
    );
    expect(fullThreadDiff).toHaveBeenCalledExactlyOnceWith({
      environmentId: envA,
      input: { threadId: threadA, toTurnCount: 3, ignoreWhitespace: false },
    });
    expect(turnDiff).not.toHaveBeenCalled();
    expect(full.data).toEqual({ diff: "full" });

    const turn = hookRuntime.render(session, () =>
      hooks.useCheckpointDiff({
        environmentId: envA,
        threadId: threadA,
        fromTurnCount: 1,
        toTurnCount: 3,
        ignoreWhitespace: true,
      }),
    );
    expect(turnDiff).toHaveBeenCalledExactlyOnceWith({
      environmentId: envA,
      input: { threadId: threadA, fromTurnCount: 1, toTurnCount: 3, ignoreWhitespace: true },
    });
    expect(turn.data).toEqual({ diff: "turn" });

    fullThreadDiff.mockClear();
    turnDiff.mockClear();
    const disabled = hookRuntime.render(session, () =>
      hooks.useCheckpointDiff(
        {
          environmentId: envA,
          threadId: threadA,
          fromTurnCount: 0,
          toTurnCount: 3,
          ignoreWhitespace: false,
        },
        { enabled: false },
      ),
    );
    expect(fullThreadDiff).not.toHaveBeenCalled();
    expect(turnDiff).not.toHaveBeenCalled();
    expect(disabled.data).toBeNull();

    hookRuntime.unmount(session);
    registry.dispose();
  });
});
