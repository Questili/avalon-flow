import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type OrchestrationV2ThreadFamily,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import type {
  OlderSettled,
  OlderSettledScope,
  OlderSettledShelfEnvironment,
} from "./olderSettledThreads.ts";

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
    render<A>(session: HookSession, fn: () => A): A {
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

        for (const slot of session.effects) {
          if (!slot.pending) continue;
          slot.pending = false;
          slot.cleanup?.();
          slot.cleanup = slot.effect();
        }
        if (session.dirty) {
          return this.render(session, fn);
        }
      } finally {
        current = prev;
      }
      return result;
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

import { createOlderSettledShelfHooks } from "./olderSettledShelfHooks.ts";

const envA = EnvironmentId.make("env-a");
const projectA = ProjectId.make("project-a");
const projectB = ProjectId.make("project-b");

function makeThread(
  id: string,
  projectId: ProjectId,
  settledAtIso: string,
): EnvironmentThreadShell {
  const source = {
    id: ThreadId.make(id),
    projectId,
    lineage: { kind: "root" },
    delegatedFrom: null,
    settledOverride: "settled",
    settledAt: DateTime.makeUnsafe(settledAtIso),
  } as unknown as OrchestrationV2ThreadShell;
  return {
    environmentId: envA,
    projectId,
    source,
  } as unknown as EnvironmentThreadShell;
}

describe("createOlderSettledShelfHooks", () => {
  it("keeps pages across reordered scopes, mounts pages when expanded, and grows on demand", () => {
    const registry = AtomRegistry.make();
    const older: OlderSettled = {
      before: "2026-05-01T00:00:00.000Z",
      beforeMs: Date.parse("2026-05-01T00:00:00.000Z"),
      counts: new Map([
        [projectA, 3],
        [projectB, 2],
      ]),
    };
    const mounted = new Set<string>();
    const retryPages = vi.fn();
    let pageStatus: "ready" | "pending" | "failed" = "ready";

    const hooks = createOlderSettledShelfHooks({
      registry,
      olderSettledThreads: {
        olderSettledAtom: () => Atom.make<OlderSettled | null>(older),
        shelfAtom: (scopes) =>
          Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(
            new Map(
              scopes.map(({ scope, pages }) => [
                scope.environmentId,
                {
                  older,
                  pages: {
                    reads: [],
                    frontier: pages >= 1 ? null : { settledAt: "2026-05-01T00:00:00.000Z" },
                    status: pageStatus,
                  },
                },
              ]),
            ),
          ),
        retryPages,
        pageRowsAtom: () => Atom.make<ReadonlyArray<OrchestrationV2ThreadFamily>>([]),
        rowsKey: (scope, pages) => `rows:${scope.environmentId}:${pages}`,
      },
      threadFamilies: {
        mountRows: (_registry, _environmentId, key) => {
          mounted.add(key);
          return () => {
            mounted.delete(key);
          };
        },
      },
    });

    const session = hookRuntime.createSession(registry);
    const scopes1: ReadonlyArray<OlderSettledScope> = [
      { environmentId: envA, projectIds: [projectB, projectA] },
    ];
    const shelf = hookRuntime.render(session, () => {
      const next = hooks.useOlderSettledShelf({
        scopes: scopes1,
        expanded: true,
        visibleCount: 5,
      });
      hooks.useOlderSettledShelfGrowth(next, []);
      return next;
    });

    expect(shelf.pages.get(envA)).toBe(1);
    expect([...mounted]).toEqual([`rows:${envA}:1`]);

    // Reordering projectIds preserves the requested pages.
    const scopes2: ReadonlyArray<OlderSettledScope> = [
      { environmentId: envA, projectIds: [projectA, projectB] },
    ];
    const reordered = hookRuntime.render(session, () =>
      hooks.useOlderSettledShelf({
        scopes: scopes2,
        expanded: true,
        visibleCount: 5,
      }),
    );
    expect(reordered.pages.get(envA)).toBe(1);

    // Retry delegates to olderSettledThreads.retryPages.
    pageStatus = "failed";
    const failedShelf = hookRuntime.render(session, () =>
      hooks.useOlderSettledShelf({
        scopes: scopes2,
        expanded: true,
        visibleCount: 5,
      }),
    );
    expect(failedShelf.failed).toBe(true);
    failedShelf.retry();
    expect(retryPages).toHaveBeenCalledTimes(1);

    // Collapsing unmounts all pages.
    hookRuntime.render(session, () =>
      hooks.useOlderSettledShelf({
        scopes: scopes2,
        expanded: false,
        visibleCount: 5,
      }),
    );
    expect([...mounted]).toEqual([]);

    // readUnloadedThreadCount subtracts loaded older rows from server counts.
    const loadedOlder = makeThread("t-1", projectA, "2026-04-01T00:00:00.000Z");
    const unloaded = hooks.readUnloadedThreadCount(
      [
        { environmentId: envA, id: projectA },
        { environmentId: envA, id: projectB },
      ],
      [loadedOlder],
    );
    expect(unloaded).toBe(4);

    hookRuntime.unmount(session);
    registry.dispose();
  });

  it("preserves callback and state identities across re-renders when shelf inputs are unchanged", () => {
    const registry = AtomRegistry.make();
    const shelfMap: ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment> = new Map();
    const sharedShelfAtom = Atom.make(shelfMap);

    const hooks = createOlderSettledShelfHooks({
      registry,
      olderSettledThreads: {
        olderSettledAtom: () => Atom.make<OlderSettled | null>(null),
        shelfAtom: () => sharedShelfAtom,
        retryPages: vi.fn(),
        pageRowsAtom: () => Atom.make<ReadonlyArray<OrchestrationV2ThreadFamily>>([]),
        rowsKey: (scope, pages) => `rows:${scope.environmentId}:${pages}`,
      },
      threadFamilies: {
        mountRows: () => () => {},
      },
    });

    const session = hookRuntime.createSession(registry);
    const first = hookRuntime.render(session, () =>
      hooks.useOlderSettledShelf({
        scopes: [{ environmentId: envA, projectIds: [projectB, projectA] }],
        expanded: true,
        visibleCount: 10,
      }),
    );
    const second = hookRuntime.render(session, () =>
      hooks.useOlderSettledShelf({
        scopes: [{ environmentId: envA, projectIds: [projectA, projectB] }],
        expanded: true,
        visibleCount: 10,
      }),
    );

    expect(second).toBe(first);
    expect(second.isListed).toBe(first.isListed);
    expect(second.unloadedCount).toBe(first.unloadedCount);
    expect(second.grow).toBe(first.grow);
    expect(second.retry).toBe(first.retry);

    hookRuntime.unmount(session);
    registry.dispose();
  });
});
