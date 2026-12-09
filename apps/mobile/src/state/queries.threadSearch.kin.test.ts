import {
  AuthKinChatScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type AuthEnvironmentScope,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => {
  let states: Array<unknown> = [];
  let stateIndex = 0;
  let pendingEffects: Array<() => (() => void) | void> = [];

  return {
    registry: null as AtomRegistry.AtomRegistry | null,
    scopes: [] as ReadonlyArray<AuthEnvironmentScope>,
    refused: false,
    olderRows: [] as ReadonlyArray<OrchestrationV2ThreadShell>,
    searchRequests: [] as Array<unknown>,
    mountedKeys: [] as Array<string>,
    resetHooks() {
      states = [];
      stateIndex = 0;
      pendingEffects = [];
    },
    beginRender() {
      stateIndex = 0;
      pendingEffects = [];
    },
    flushEffects() {
      const effects = pendingEffects;
      pendingEffects = [];
      for (const effect of effects) effect();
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
    useEffect(effect: () => (() => void) | void) {
      pendingEffects.push(effect);
    },
  };
});

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useEffect: (effect: () => (() => void) | void) => state.useEffect(effect),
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
vi.mock("./session", () => ({
  environmentSession: {},
  useEnvironmentsWithScope: (
    environments: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
    scope: AuthEnvironmentScope,
  ) => new Set(state.scopes.includes(scope) ? environments.map((e) => e.environmentId) : []),
}));
vi.mock("./presentation", () => ({
  useEnvironmentPresentation: () => ({ isReady: true, presentation: null }),
}));
vi.mock("./pull-requests", () => ({ composerPullRequests: {} }));
vi.mock("./orchestration", () => ({
  orchestrationEnvironment: {
    threadSearch: (target: unknown) => {
      state.searchRequests.push(target);
      return Atom.make(
        state.refused
          ? AsyncResult.failure(
              Cause.fail(
                new EnvironmentAuthorizationError({
                  message: "Refused",
                  requiredScope: "orchestration:read",
                }),
              ),
            )
          : AsyncResult.success({ matches: [] }),
      );
    },
  },
}));
vi.mock("./threads", () => ({
  olderSettledThreads: {
    olderSettledAtom: () =>
      Atom.make(
        state.olderRows.length > 0
          ? {
              before: "2026-01-01T00:00:00.000Z",
              beforeMs: Date.parse("2026-01-01T00:00:00.000Z"),
              counts: new Map([[ProjectId.make("project-1"), state.olderRows.length]]),
            }
          : null,
      ),
    searchAtom: (environmentId: EnvironmentId, input: unknown) => {
      state.searchRequests.push({ environmentId, input });
      return Atom.make(
        AsyncResult.success({
          matches: [],
          threads: state.olderRows,
          snapshotSequence: 1,
        }),
      );
    },
  },
  threadFamilies: {
    mountRows: (_registry: unknown, _environmentId: EnvironmentId, key: string) => {
      state.mountedKeys.push(key);
      return () => {};
    },
  },
}));
vi.mock("./atom-registry", async () => {
  const { AtomRegistry: Registry } = await import("effect/reactivity");
  state.registry ??= Registry.make();
  return { appAtomRegistry: state.registry };
});
vi.mock("./projects", () => ({ projectEnvironment: {} }));
vi.mock("./vcs", () => ({ vcsEnvironment: {} }));
vi.mock("./query", () => ({ useEnvironmentQuery: vi.fn() }));

import { useThreadSearch } from "./queries";

const environmentId = EnvironmentId.make("mobile-test-environment");

beforeEach(() => {
  state.resetHooks();
  state.scopes = [];
  state.refused = false;
  state.olderRows = [];
  state.searchRequests = [];
  state.mountedKeys = [];
});

it.each([
  { who: "a teammate", scopes: [AuthKinChatScope], refused: true, asked: 0, failed: false },
  {
    who: "the owner",
    scopes: [AuthOrchestrationReadScope],
    refused: false,
    asked: 1,
    failed: false,
  },
  {
    who: "the owner, refused",
    scopes: [AuthOrchestrationReadScope],
    refused: true,
    asked: 1,
    failed: true,
  },
])(
  "searches thread messages only where the session may read threads: $who",
  ({ who, scopes, refused, asked, failed }) => {
    state.scopes = scopes;
    state.refused = refused;
    state.beginRender();
    const result = useThreadSearch([environmentId], `invoice for ${who}`);

    expect(state.searchRequests).toHaveLength(asked);
    expect(result.failed).toBe(failed);
    expect(result.isPending).toBe(false);
  },
);

it("keeps isPending true until mounted older-settled rows register", () => {
  const olderEnvironmentId = EnvironmentId.make("mobile-older-settled-environment");
  state.scopes = [AuthOrchestrationReadScope];
  state.olderRows = [
    {
      id: ThreadId.make("older-1"),
      projectId: ProjectId.make("project-1"),
      title: "Older invoice",
      settledAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
      createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
      updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
    } as unknown as OrchestrationV2ThreadShell,
  ];

  state.beginRender();
  const beforeMount = useThreadSearch([olderEnvironmentId], "older invoice");
  expect(beforeMount.isPending).toBe(true);
  expect(state.mountedKeys).toHaveLength(0);

  state.flushEffects();
  expect(state.mountedKeys).toHaveLength(1);

  state.beginRender();
  const afterMount = useThreadSearch([olderEnvironmentId], "older invoice");
  expect(afterMount.isPending).toBe(false);
});
