import { translatableError } from "@t3tools/client-runtime/errors";
import { EnvironmentId, type VcsListRefsInput, type VcsListRefsResult } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { msg } from "gt-react-native";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => {
  let states: Array<unknown> = [];
  let memos: Array<{ value: unknown; deps: ReadonlyArray<unknown> | undefined }> = [];
  let stateIndex = 0;
  let memoIndex = 0;

  const depsChanged = (
    prev: ReadonlyArray<unknown> | undefined,
    next: ReadonlyArray<unknown> | undefined,
  ) =>
    prev === undefined ||
    next === undefined ||
    prev.length !== next.length ||
    prev.some((item, index) => !Object.is(item, next[index]));

  return {
    registry: null as AtomRegistry.AtomRegistry | null,
    listRefs: vi.fn(),
    resetHooks() {
      states = [];
      memos = [];
      stateIndex = 0;
      memoIndex = 0;
    },
    beginRender() {
      stateIndex = 0;
      memoIndex = 0;
    },
    useState<A>(initial: A | (() => A)): [A, (next: A | ((prev: A) => A)) => void] {
      const index = stateIndex++;
      if (index >= states.length) {
        states.push(typeof initial === "function" ? (initial as () => A)() : initial);
      }
      return [
        states[index] as A,
        (next) => {
          const prev = states[index] as A;
          states[index] = typeof next === "function" ? (next as (prev: A) => A)(prev) : next;
        },
      ];
    },
    useMemo<A>(factory: () => A, deps?: ReadonlyArray<unknown>): A {
      const index = memoIndex++;
      const existing = memos[index];
      if (!existing || depsChanged(existing.deps, deps)) {
        const value = factory();
        memos[index] = { value, deps };
        return value;
      }
      return existing.value as A;
    },
    useCallback<A>(callback: A, deps?: ReadonlyArray<unknown>): A {
      return this.useMemo(() => callback, deps);
    },
  };
});

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useCallback: <A>(callback: A, deps?: ReadonlyArray<unknown>) => state.useCallback(callback, deps),
  useEffect: () => {},
  useMemo: <A>(factory: () => A, deps?: ReadonlyArray<unknown>) => state.useMemo(factory, deps),
  useState: <A>(value: A | (() => A)) => state.useState(value),
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const { AtomRegistry: Registry } = await import("effect/reactivity");
  state.registry ??= Registry.make();
  return {
    ...(await importOriginal<typeof import("@effect/atom-react")>()),
    useAtomValue: <A>(atom: Atom.Atom<A>) => state.registry!.get(atom),
  };
});
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("./session", () => ({
  environmentSession: {},
  useEnvironmentsWithScope: () => new Set(),
}));
vi.mock("./presentation", () => ({
  useEnvironmentPresentation: () => ({ isReady: true, presentation: null }),
}));
vi.mock("./pull-requests", () => ({ composerPullRequests: {} }));
vi.mock("./orchestration", () => ({ orchestrationEnvironment: {} }));
vi.mock("./threads", () => ({ olderSettledThreads: {}, threadFamilies: {} }));
vi.mock("./atom-registry", async () => {
  const { AtomRegistry: Registry } = await import("effect/reactivity");
  state.registry ??= Registry.make();
  return { appAtomRegistry: state.registry };
});
vi.mock("./projects", () => ({ projectEnvironment: {} }));
vi.mock("./vcs", () => ({
  vcsEnvironment: {
    listRefs: (target: { environmentId: EnvironmentId; input: VcsListRefsInput }) =>
      state.listRefs(target),
  },
}));
vi.mock("./query", () => ({ useEnvironmentQuery: vi.fn() }));

import { usePaginatedBranches } from "./queries";

const envId = EnvironmentId.make("mobile-branches-env");

beforeEach(() => {
  state.resetHooks();
  state.listRefs.mockReset();
});

it("reuses Atom.family pages across renders and supports refKind", () => {
  state.listRefs.mockImplementation(
    ({ input }: { environmentId: EnvironmentId; input: VcsListRefsInput }) =>
      Atom.make(
        AsyncResult.success<VcsListRefsResult>({
          refs: [
            {
              name: `${input.refKind ?? "branch"}:main`,
              current: true,
              isDefault: true,
              worktreePath: null,
            },
          ],
          isRepo: true,
          hasPrimaryRemote: true,
          nextCursor: null,
          totalCount: 1,
        }),
      ),
  );

  state.beginRender();
  const first = usePaginatedBranches({ environmentId: envId, cwd: "/repo", refKind: "local" });
  state.beginRender();
  const second = usePaginatedBranches({ environmentId: envId, cwd: "/repo", refKind: "local" });

  expect(state.listRefs).toHaveBeenCalledTimes(1);
  expect(state.listRefs).toHaveBeenCalledWith({
    environmentId: envId,
    input: { cwd: "/repo", refKind: "local", limit: 100 },
  });
  expect(second.data).toBe(first.data);
  expect(second.refs).toBe(first.refs);
  expect(second.isLoadingFirstPage).toBe(false);
});

it("formats failures with errorDisplayMessage and reports isLoadingFirstPage accurately", () => {
  const pendingAtom = Atom.make(AsyncResult.initial<VcsListRefsResult, Error>(true));
  const translatableFailureAtom = Atom.make(
    AsyncResult.failure<VcsListRefsResult, Error>(
      Cause.fail(translatableError(msg("Repository is unavailable."))),
    ),
  );
  const blankFailureAtom = Atom.make(
    AsyncResult.failure<VcsListRefsResult, Error>(Cause.fail(new Error("   "))),
  );

  state.listRefs.mockImplementation(
    ({ input }: { environmentId: EnvironmentId; input: VcsListRefsInput }) => {
      if (input.query === "pending") return pendingAtom;
      if (input.query === "translated") return translatableFailureAtom;
      return blankFailureAtom;
    },
  );

  state.beginRender();
  const loading = usePaginatedBranches({ environmentId: envId, cwd: "/repo-a", query: "pending" });
  expect(loading.isPending).toBe(true);
  expect(loading.isLoadingFirstPage).toBe(true);
  expect(loading.error).toBeNull();

  state.beginRender();
  const translated = usePaginatedBranches({
    environmentId: envId,
    cwd: "/repo-a",
    query: "translated",
  });
  expect(translated.isLoadingFirstPage).toBe(false);
  expect(translated.error).toBe("Repository is unavailable.");

  state.beginRender();
  const fallback = usePaginatedBranches({ environmentId: envId, cwd: "/repo-a", query: "blank" });
  expect(fallback.isLoadingFirstPage).toBe(false);
  expect(fallback.error).toBe("Failed to load refs.");
});
