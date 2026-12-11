import {
  AuthKinChatScope,
  EnvironmentId,
  KinListId,
  KinOrgId,
  KinPersonId,
  KinRecordId,
  KinRecordKey,
  type AuthSessionState,
  type KinAccessMeResult,
  type KinBillBatchSummary,
  type KinDateRow,
  type KinDocVersion,
  type KinListDefinition,
  type KinMineCalendarResult,
  type KinRecord,
  type KinWorkFile,
  type KinWorkHistoryItem,
  type KinWorkListResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "@effect/vitest";
import { afterEach, vi } from "vite-plus/test";

// Minimal deterministic React hook runtime for Node tests of shared client-runtime hooks.
type EffectSlot = {
  deps: ReadonlyArray<unknown> | undefined;
  cleanup: (() => void) | undefined;
  pending: (() => void | (() => void)) | undefined;
};

type HookInstance = {
  registry: AtomRegistry.AtomRegistry;
  states: Array<unknown>;
  refs: Array<{ current: unknown }>;
  effects: Array<EffectSlot>;
  atomSubs: Map<number, { atom: Atom.Atom<unknown>; unsub: () => void }>;
  stateCursor: number;
  refCursor: number;
  effectCursor: number;
  atomCursor: number;
  mounted: boolean;
  rendering: boolean;
  dirty: boolean;
  render: () => void;
};

let activeInstance: HookInstance | null = null;

function depsEqual(a: ReadonlyArray<unknown> | undefined, b: ReadonlyArray<unknown> | undefined) {
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

vi.mock("react", () => ({
  useState: <T>(init: T | (() => T)) => {
    const inst = activeInstance!;
    const idx = inst.stateCursor++;
    if (!(idx in inst.states)) {
      inst.states[idx] = typeof init === "function" ? (init as () => T)() : init;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = inst.states[idx] as T;
      const value = typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
      if (Object.is(prev, value)) return;
      inst.states[idx] = value;
      if (!inst.mounted) return;
      if (inst.rendering) {
        inst.dirty = true;
      } else {
        inst.render();
      }
    };
    return [inst.states[idx] as T, setState] as const;
  },
  useRef: <T>(init: T) => {
    const inst = activeInstance!;
    const idx = inst.refCursor++;
    if (!(idx in inst.refs)) inst.refs[idx] = { current: init };
    return inst.refs[idx] as { current: T };
  },
  useEffect: (fn: () => void | (() => void), deps?: ReadonlyArray<unknown>) => {
    const inst = activeInstance!;
    const idx = inst.effectCursor++;
    const prev = inst.effects[idx];
    if (prev === undefined) {
      inst.effects[idx] = { deps, cleanup: undefined, pending: fn };
    } else if (!depsEqual(prev.deps, deps)) {
      prev.deps = deps;
      prev.pending = fn;
    }
  },
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: <T>(atom: Atom.Atom<T>): T => {
    const inst = activeInstance!;
    const idx = inst.atomCursor++;
    const existing = inst.atomSubs.get(idx);
    if (existing?.atom !== atom) {
      existing?.unsub();
      const unsub = inst.registry.subscribe(atom, () => {
        if (!inst.mounted) return;
        if (inst.rendering) inst.dirty = true;
        else inst.render();
      });
      inst.atomSubs.set(idx, { atom, unsub });
    }
    return inst.registry.get(atom);
  },
}));

const grantedSession = Atom.make<AsyncResult.AsyncResult<AuthSessionState, string>>(
  AsyncResult.success<AuthSessionState>({
    authenticated: true,
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    scopes: [AuthKinChatScope],
    permissions: [AuthKinChatScope],
  }),
);

vi.mock("../../state/session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: () => grantedSession }),
}));

const viewerAtom = Atom.make<KinAccessMeResult | null>(null).pipe(Atom.keepAlive);

vi.mock("../kinAccess.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../kinAccess.ts")>();
  return {
    ...real,
    kinAccessMeAtom: () => viewerAtom,
    kinAccessAtom: () => Atom.make("owner" as const),
  };
});

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../../connection/model.ts";
import * as EnvironmentRegistry from "../../connection/registry.ts";
import * as EnvironmentSupervisor from "../../connection/supervisor.ts";
import type { WsRpcProtocolClient } from "../../rpc/protocol.ts";
import type * as RpcSession from "../../rpc/session.ts";
import { makeKinClient } from "../kinClient.ts";
import { KIN_LIST_DEFAULT_FILTER } from "../kinLists.ts";
import { noteKinDirectoryOrgs } from "../kinRefresh.ts";
import { makeKinScreenReads } from "../kinScreenReads.ts";
import { kinSessionEnds } from "../kinSessionEnd.ts";
import { createKinPagedList } from "../kinWorkList.ts";
import { makeKinBillsHooks } from "./kinBillsHooks.ts";
import { makeKinDocsHooks } from "./kinDocsHooks.ts";
import type { KinHookApp } from "./kinHookApp.ts";
import { makeKinMoneyHooks } from "./kinMoneyHooks.ts";
import { kinPagedKeeper, makeKinWorkHooks } from "./kinWorkHooks.ts";

const env = EnvironmentId.make("kin-host");
const org = KinOrgId.make("org-ambermill");
const target = { environmentId: env, orgId: org } as const;

const connected: SupervisorConnectionState = {
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "connected",
  attempt: 1,
  generation: 1,
};

function mountHook<Props, Result>(
  registry: AtomRegistry.AtomRegistry,
  hook: (props: Props) => Result,
  initialProps: NoInfer<Props>,
) {
  let props = initialProps;
  let current!: Result;
  const inst: HookInstance = {
    registry,
    states: [],
    refs: [],
    effects: [],
    atomSubs: new Map(),
    stateCursor: 0,
    refCursor: 0,
    effectCursor: 0,
    atomCursor: 0,
    mounted: true,
    rendering: false,
    dirty: false,
    render: () => {
      if (!inst.mounted) return;
      inst.rendering = true;
      inst.dirty = false;
      inst.stateCursor = 0;
      inst.refCursor = 0;
      inst.effectCursor = 0;
      inst.atomCursor = 0;
      const prev = activeInstance;
      activeInstance = inst;
      try {
        current = hook(props);
      } finally {
        activeInstance = prev;
        inst.rendering = false;
      }
      // Flush pending effects in declaration order without synchronous re-entrant renders.
      inst.rendering = true;
      try {
        for (const slot of inst.effects) {
          if (slot.pending !== undefined) {
            const fn = slot.pending;
            slot.pending = undefined;
            slot.cleanup?.();
            slot.cleanup = undefined;
            const cleanup = fn();
            slot.cleanup = typeof cleanup === "function" ? cleanup : undefined;
          }
        }
      } finally {
        inst.rendering = false;
      }
      if (inst.dirty && inst.mounted) {
        inst.render();
      }
    },
  };
  inst.render();
  return {
    get current() {
      return current;
    },
    rerender: (nextProps: Props) => {
      props = nextProps;
      inst.render();
    },
    unmount: () => {
      if (!inst.mounted) return;
      inst.mounted = false;
      for (const slot of inst.effects) {
        slot.cleanup?.();
        slot.cleanup = undefined;
      }
      for (const sub of inst.atomSubs.values()) sub.unsub();
      inst.atomSubs.clear();
    },
  };
}

type Answers = Record<string, (input: never) => Effect.Effect<unknown, never>>;

const createHarness = Effect.fn("KinReadHooksTest.createHarness")(function* (answers: Answers) {
  const calls: Array<{ readonly tag: string; readonly input: unknown }> = [];
  const client = new Proxy({} as WsRpcProtocolClient, {
    get: (_target, tag: string) => (input: never) => {
      if (tag === "kin.access.me") {
        return Effect.succeed({
          personId: KinPersonId.make("person-rhea"),
          access: "owner",
        });
      }
      if (
        (tag === "kin.work.subscribe" || tag === "kin.refreshes.subscribe") &&
        answers[tag] === undefined
      ) {
        return Stream.never;
      }
      calls.push({ tag, input });
      return answers[tag]?.(input) ?? Effect.never;
    },
  });
  const session: RpcSession.RpcSession = {
    client,
    initialConfig: Effect.never,
    subscribeServerConfig: () => Stream.never,
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.succeed(0),
    awaitingReply: Effect.succeed(false),
    closed: Effect.never,
  };
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: new PrimaryConnectionTarget({
      environmentId: env,
      label: "Ambermill host",
      httpBaseUrl: "https://host.example.test",
      wsBaseUrl: "wss://host.example.test",
    }),
    state: yield* SubscriptionRef.make(connected),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);

  const registryService = {
    run: (_id: EnvironmentId, effect: Effect.Effect<unknown, never, never>) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_id: EnvironmentId, stream: Stream.Stream<unknown, never, never>) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    stateChanges: () => SubscriptionRef.changes(supervisor.state),
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];

  const runtime = Atom.runtime(
    Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registryService),
  );
  const registry = AtomRegistry.make();
  noteKinDirectoryOrgs(registry, env, [org]);
  const { kinClient } = makeKinClient(runtime, registry);
  const kinReads = makeKinScreenReads(kinClient, registry);
  const app: KinHookApp<never, never> = {
    kinClient,
    kinReads,
    registry,
    runtime,
    useAtomCommand: () => async () => AsyncResult.initial() as never,
    kinHostConnected: () => true,
    newId: () => "id-1",
  };
  const catalogAtom = Atom.make({ isReady: true, entries: new Set([env]) });
  const workHooks = makeKinWorkHooks(app, {
    useKinHostAt: () => ({ _tag: "missing" }) as never,
    catalogValueAtom: catalogAtom,
  });
  const docsHooks = makeKinDocsHooks(app, {
    useKinOpenChat: () => () => {},
    useKinPagedList: workHooks.useKinPagedList,
    files: {
      rev: () => Atom.make(null),
      list: () => Atom.make(AsyncResult.initial()),
    } as never,
  });
  const billsHooks = makeKinBillsHooks(app, {
    useKinPagedList: workHooks.useKinPagedList,
  });
  const moneyHooks = makeKinMoneyHooks(app, {
    useNowMinuteMs: () => Date.parse("2026-11-11T08:00:00.000Z"),
    useKinOpenChat: () => () => {},
    useKinMoneyLive: () => null,
    kinWorkLiveAtom: workHooks.kinWorkLiveAtom,
    kinWorkChoicesAtom: workHooks.kinWorkChoicesAtom,
  });
  const setViewerMe = (me: KinAccessMeResult | null) => {
    registry.set(viewerAtom, me);
  };
  const setViewer = (personId: string | null) => {
    setViewerMe(
      personId === null
        ? null
        : ({
            personId: KinPersonId.make(personId),
            access: "owner",
          } as unknown as KinAccessMeResult),
    );
  };
  return {
    calls,
    registry,
    kinClient,
    workHooks,
    docsHooks,
    billsHooks,
    moneyHooks,
    setViewer,
    setViewerMe,
  };
});

const makeRecord = (n: number, key = `INV-${n}`): KinRecord => ({
  recordId: KinRecordId.make(`rec-${n}`),
  orgId: org,
  key,
  title: `Entry ${n}`,
  state: "open",
  waitingOn: null,
  owner: { _tag: "person", personId: KinPersonId.make("person-rhea") },
  category: null,
  side: "ours",
  dueAt: null,
  dueAllDay: false,
  late: false,
  confirmed: true,
  sensitive: false,
  working: false,
  pullRequest: null,
  rev: 1,
  createdAt: "2026-11-10T08:00:00.000Z",
  updatedAt: "2026-11-10T08:00:00.000Z",
  closedAt: null,
});

const flush = Effect.promise(async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useKinPagedList null-viewer adoption and viewer isolation", () => {
  it.live("adopts a resolved viewer after a null-viewer mount and never leaks across viewers", () =>
    Effect.gen(function* () {
      const h = yield* createHarness({});
      const keeper = kinPagedKeeper<{ readonly text: string }, { readonly id: string }>();
      let reads = 0;

      const useTestList = (viewer: string | null) =>
        h.workHooks.useKinPagedList<{ readonly text: string }, { readonly id: string }>(
          { text: "" },
          (onChange) =>
            createKinPagedList({
              initial: { text: "" },
              sameFilter: () => true,
              idOf: (row) => row.id,
              onChange,
              schedule: () => () => {},
              read: async () => {
                reads += 1;
                return AsyncResult.success({
                  rows: [{ id: `row-${reads}` }],
                  total: 1,
                  nextCursor: null,
                  seq: 1,
                });
              },
            }),
          null,
          { keeper, key: "shared-list", viewer },
        );

      // 1. Cold mount while viewer is null, then viewer resolves to rhea.
      const first = mountHook(h.registry, useTestList, null);
      yield* flush;
      expect(first.current.state.records).toEqual([{ id: "row-1" }]);
      first.rerender("person-rhea");
      first.unmount();

      // 2. Remount as rhea while viewer starts null -> resolves to rhea -> adopts row-1!
      const second = mountHook(h.registry, useTestList, null);
      second.rerender("person-rhea");
      expect(second.current.state.records).toEqual([{ id: "row-1" }]);
      second.unmount();

      // 3. Remount as arjun -> never sees rhea's row-1.
      const arjun = mountHook(h.registry, useTestList, "person-arjun");
      expect(arjun.current.state.records).toEqual([]);
      yield* flush;
      expect(arjun.current.state.records).not.toEqual([{ id: "row-1" }]);
      arjun.unmount();
    }),
  );
});

describe("kept paged history and bills hooks", () => {
  it.live(
    "restores cached rows on remount for useKinWorkHistory, useKinDocHistory, and useKinBillBatchesList",
    () =>
      Effect.gen(function* () {
        const historyItem: KinWorkHistoryItem = {
          seq: 10,
          at: "2026-11-11T08:00:00.000Z",
          summary: "Created",
        } as unknown as KinWorkHistoryItem;
        const docVersion: KinDocVersion = {
          version: 3,
          createdAt: "2026-11-11T08:00:00.000Z",
        } as unknown as KinDocVersion;
        const billBatch: KinBillBatchSummary = {
          batchId: "batch-1",
          addedAt: "2026-11-11T08:00:00.000Z",
        } as unknown as KinBillBatchSummary;

        const h = yield* createHarness({
          "kin.work.history": () =>
            Effect.succeed({ items: [historyItem], nextCursor: null, seq: 10 }),
          "kin.docs.history": () =>
            Effect.succeed({ versions: [docVersion], nextCursor: null, seq: 3 }),
          "kin.bills.list": () => Effect.succeed({ batches: [billBatch], bills: [] }),
        });
        h.setViewer("person-rhea");

        // useKinWorkHistory
        const wh1 = mountHook(
          h.registry,
          () => h.workHooks.useKinWorkHistory(target, KinRecordKey.make("C-1"), 10),
          undefined,
        );
        yield* flush;
        expect(wh1.current.state.records).toEqual([historyItem]);
        wh1.unmount();

        const wh2 = mountHook(
          h.registry,
          () => h.workHooks.useKinWorkHistory(target, KinRecordKey.make("C-1"), 10),
          undefined,
        );
        expect(wh2.current.state.loading).toBe(false);
        expect(wh2.current.state.records).toEqual([historyItem]);
        wh2.unmount();

        // useKinDocHistory
        const dh1 = mountHook(
          h.registry,
          () => h.docsHooks.useKinDocHistory(target, KinRecordKey.make("D-1"), 3),
          undefined,
        );
        yield* flush;
        expect(dh1.current.state.records).toEqual([docVersion]);
        dh1.unmount();

        const dh2 = mountHook(
          h.registry,
          () => h.docsHooks.useKinDocHistory(target, KinRecordKey.make("D-1"), 3),
          undefined,
        );
        expect(dh2.current.state.loading).toBe(false);
        expect(dh2.current.state.records).toEqual([docVersion]);
        dh2.unmount();

        // useKinBillBatchesList
        const bb1 = mountHook(
          h.registry,
          () => h.billsHooks.useKinBillBatchesList(target),
          undefined,
        );
        yield* flush;
        yield* flush;
        expect(bb1.current.allowed).toBe(true);
        expect(bb1.current.state.records).toEqual([billBatch]);
        bb1.unmount();

        const bb2 = mountHook(
          h.registry,
          () => h.billsHooks.useKinBillBatchesList(target),
          undefined,
        );
        expect(bb2.current.state.loading).toBe(false);
        expect(bb2.current.state.records).toEqual([billBatch]);
        bb2.unmount();

        // Viewer switch isolates cached history
        h.setViewer("person-arjun");
        const whArjun = mountHook(
          h.registry,
          () => h.workHooks.useKinWorkHistory(target, KinRecordKey.make("C-1"), 10),
          undefined,
        );
        expect(whArjun.current.state.records).toEqual([]);
        whArjun.unmount();
      }),
  );
});

describe("useKinListEntries and useKinSubscriptions keeper", () => {
  it.live("restores cached rows, totals, and beside metadata immediately on remount", () =>
    Effect.gen(function* () {
      const row = makeRecord(1, "INV-1");
      const result: KinWorkListResult = {
        records: [row],
        total: 1,
        nextCursor: null,
        seq: 5,
        asOf: "2026-11-11T08:00:00.000Z",
        totals: {
          count: 1,
          byCurrency: [{ currency: "USD", amount: 5000 }],
        } as unknown as KinWorkListResult["totals"],
        days: [{ key: "INV-1", paidOn: "2026-11-02" }],
      };
      const h = yield* createHarness({
        "kin.work.list": () => Effect.succeed(result),
      });
      h.setViewer("person-rhea");

      const first = mountHook(
        h.registry,
        () =>
          h.moneyHooks.useKinListEntries(
            target,
            KinListId.make("invoices"),
            KIN_LIST_DEFAULT_FILTER,
            5,
          ),
        undefined,
      );
      yield* flush;
      expect(first.current.state.records).toEqual([row]);
      expect(first.current.totals).toEqual(result.totals);
      expect(first.current.beside.days.get("INV-1")).toEqual({
        key: "INV-1",
        paidOn: "2026-11-02",
      });
      first.unmount();

      // Remount within 5 minutes: rows, totals, and beside are present on the very first render.
      const second = mountHook(
        h.registry,
        () =>
          h.moneyHooks.useKinListEntries(
            target,
            KinListId.make("invoices"),
            KIN_LIST_DEFAULT_FILTER,
            5,
          ),
        undefined,
      );
      expect(second.current.state.loading).toBe(false);
      expect(second.current.state.records).toEqual([row]);
      expect(second.current.totals).toEqual(result.totals);
      expect(second.current.beside.days.get("INV-1")).toEqual({
        key: "INV-1",
        paidOn: "2026-11-02",
      });
      second.unmount();

      // useKinSubscriptions uses useKinListEntries and restores cached rows on remount.
      const subDef = {
        list: KinListId.make("subscriptions"),
        name: "Subscriptions",
        singular: "Subscription",
        kind: "subscriptions",
        fields: [],
        states: [],
      } as unknown as KinListDefinition;
      const directory = {
        names: { people: new Map(), agents: new Map(), me: "person-rhea", zone: "UTC" },
      };
      const sub1 = mountHook(
        h.registry,
        () => h.moneyHooks.useKinSubscriptions(target, subDef, directory as never, 5, null),
        undefined,
      );
      yield* flush;
      expect(sub1.current.state.records).toEqual([row]);
      sub1.unmount();

      const sub2 = mountHook(
        h.registry,
        () => h.moneyHooks.useKinSubscriptions(target, subDef, directory as never, 5, null),
        undefined,
      );
      expect(sub2.current.state.loading).toBe(false);
      expect(sub2.current.state.records).toEqual([row]);
      sub2.unmount();

      // Viewer switch never shows rhea's rows or totals to arjun.
      h.setViewer("person-arjun");
      const arjun = mountHook(
        h.registry,
        () =>
          h.moneyHooks.useKinListEntries(
            target,
            KinListId.make("invoices"),
            KIN_LIST_DEFAULT_FILTER,
            5,
          ),
        undefined,
      );
      expect(arjun.current.state.records).toEqual([]);
      expect(arjun.current.totals).toBe(null);
      arjun.unmount();
    }),
  );
});

describe("query-atom-backed Dates, Calendar, and WorkFiles hooks", () => {
  const windowA = { from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" };

  it.live(
    "caches useKinDates across remounts, revalidates after 30s, and refreshes on Work seq changes",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ now: Date.parse("2026-11-11T08:00:00.000Z") });
        let version = 0;
        const makeDateRow = (v: number): KinDateRow => ({
          record: makeRecord(v, `W-${v}`),
          listName: "Work",
          stateLabel: "Open",
          kind: "due",
          label: "Due",
          at: "2026-11-15T00:00:00.000Z",
          allDay: true,
        });
        const h = yield* createHarness({
          "kin.work.dates": () => {
            version += 1;
            return Effect.succeed({ rows: [makeDateRow(version)], nextCursor: null });
          },
        });
        h.setViewer("person-rhea");

        const first = mountHook(
          h.registry,
          (seq: number) => h.moneyHooks.useKinDates(target, windowA, true, seq),
          1,
        );
        yield* flush;
        expect(first.current.state).toMatchObject({ _tag: "ready", refreshing: false });
        expect(
          first.current.state._tag === "ready" ? first.current.state.rows[0]?.record.key : null,
        ).toBe("W-1");
        expect(h.calls).toHaveLength(1);
        first.unmount();

        // Remount within 30s with same seq: served from cache with zero new RPCs.
        vi.advanceTimersByTime(10_000);
        const second = mountHook(
          h.registry,
          (seq: number) => h.moneyHooks.useKinDates(target, windowA, true, seq),
          1,
        );
        expect(second.current.state._tag).toBe("ready");
        expect(h.calls).toHaveLength(1);

        // Work seq advances while mounted: refreshes in background.
        second.rerender(2);
        yield* flush;
        expect(h.calls).toHaveLength(2);
        expect(
          second.current.state._tag === "ready" ? second.current.state.rows[0]?.record.key : null,
        ).toBe("W-2");
        second.unmount();

        // Remount after 31s (within 5-minute idle TTL): serves cached rows immediately and revalidates.
        vi.advanceTimersByTime(31_000);
        const third = mountHook(
          h.registry,
          (seq: number) => h.moneyHooks.useKinDates(target, windowA, true, seq),
          2,
        );
        expect(third.current.state._tag).toBe("ready");
        vi.advanceTimersByTime(0);
        yield* flush;
        expect(h.calls).toHaveLength(3);
        third.unmount();

        // Viewer switch never serves rhea's cached dates to arjun.
        h.setViewer("person-arjun");
        const arjun = mountHook(
          h.registry,
          (seq: number) => h.moneyHooks.useKinDates(target, windowA, true, seq),
          2,
        );
        yield* flush;
        expect(h.calls).toHaveLength(4);
        arjun.unmount();
      }),
  );

  it.live(
    "gates useKinCalendar on `on`, reads live on every mount (never kept), and passes fresh: true on retry",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ now: Date.parse("2026-11-11T08:00:00.000Z") });
        const calendarResult: KinMineCalendarResult = {
          sources: [],
          events: [],
          more: false,
        };
        const h = yield* createHarness({
          "kin.connections.mineCalendar": () => Effect.succeed(calendarResult),
        });
        h.setViewer("person-rhea");

        // on === false makes zero RPC calls.
        const off = mountHook(
          h.registry,
          () => h.moneyHooks.useKinCalendar(target, windowA, false),
          undefined,
        );
        yield* flush;
        expect(off.current.state).toEqual({ _tag: "off" });
        expect(h.calls).toHaveLength(0);
        off.unmount();

        // on === true reads live from the host.
        const first = mountHook(
          h.registry,
          () => h.moneyHooks.useKinCalendar(target, windowA, true),
          undefined,
        );
        yield* flush;
        expect(first.current.state).toMatchObject({ _tag: "ready", calendar: calendarResult });
        expect(h.calls).toHaveLength(1);
        expect((h.calls[0]?.input as { fresh?: boolean } | undefined)?.fresh).toBeUndefined();

        // retry() passes fresh: true.
        first.current.retry();
        yield* flush;
        expect(h.calls).toHaveLength(2);
        expect((h.calls[1]?.input as { fresh?: boolean } | undefined)?.fresh).toBe(true);
        first.unmount();

        // Remount immediately does NOT serve a cached copy: calendar is read live, never kept.
        const second = mountHook(
          h.registry,
          () => h.moneyHooks.useKinCalendar(target, windowA, true),
          undefined,
        );
        expect(second.current.state._tag).toBe("loading");
        yield* flush;
        expect(second.current.state).toMatchObject({ _tag: "ready", calendar: calendarResult });
        expect(h.calls).toHaveLength(3);
        expect((h.calls[2]?.input as { fresh?: boolean } | undefined)?.fresh).toBeUndefined();
        second.unmount();
      }),
  );

  it.live(
    "caches useKinWorkFiles across remounts, revalidates after 30s, and preserves 250ms debounce",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ now: Date.parse("2026-11-11T08:00:00.000Z") });
        const file = {
          attachmentId: "att-1",
          name: "invoice.pdf",
          mimeType: "application/pdf",
          sentAt: "2026-11-11T08:00:00.000Z",
        } as KinWorkFile;
        const h = yield* createHarness({
          "kin.work.files": () => Effect.succeed({ files: [file], nextCursor: null }),
        });
        h.setViewer("person-rhea");

        const first = mountHook(
          h.registry,
          (text: string) => h.moneyHooks.useKinWorkFiles(target, text),
          "",
        );
        yield* flush;
        expect(first.current.state).toEqual({ _tag: "ready", files: [file] });
        expect(h.calls).toHaveLength(1);

        // Typing debounces by 250ms: rapid keystrokes produce only one RPC.
        first.rerender("inv");
        vi.advanceTimersByTime(100);
        first.rerender("invoice");
        expect(first.current.state).toEqual({ _tag: "loading" });
        expect(h.calls).toHaveLength(1);

        vi.advanceTimersByTime(249);
        expect(h.calls).toHaveLength(1);
        vi.advanceTimersByTime(1);
        yield* flush;
        expect(h.calls).toHaveLength(2);
        expect(h.calls[1]?.input).toEqual({ orgId: org, limit: 50, text: "invoice" });
        expect(first.current.state).toEqual({ _tag: "ready", files: [file] });
        first.unmount();

        // Remount within 30s serves cached files immediately with zero new RPCs.
        vi.advanceTimersByTime(10_000);
        const second = mountHook(
          h.registry,
          (text: string) => h.moneyHooks.useKinWorkFiles(target, text),
          "",
        );
        expect(second.current.state).toEqual({ _tag: "ready", files: [file] });
        expect(h.calls).toHaveLength(2);
        second.unmount();

        // Remount after 31s serves cached files and revalidates in background.
        vi.advanceTimersByTime(31_000);
        const third = mountHook(
          h.registry,
          (text: string) => h.moneyHooks.useKinWorkFiles(target, text),
          "",
        );
        expect(third.current.state).toEqual({ _tag: "ready", files: [file] });
        vi.advanceTimersByTime(0);
        yield* flush;
        expect(h.calls).toHaveLength(3);
        third.unmount();
      }),
  );

  it.live(
    "evicts kept lists and cached queries on destructive SessionEvictor ends while preserving session_lapsed",
    () =>
      Effect.gen(function* () {
        const listId = KinListId.make("invoices");
        const record = makeRecord(1);
        const file = {
          attachmentId: "att-1",
          name: "receipt.pdf",
          mimeType: "application/pdf",
          sentAt: "2026-11-11T08:00:00.000Z",
        } as KinWorkFile;
        const dateRow = {
          record,
          listName: "Invoices",
          stateLabel: "Open",
          kind: "due",
          label: "Due",
          at: "2026-11-15T00:00:00.000Z",
          allDay: true,
        } as KinDateRow;
        let removed = false;
        const h = yield* createHarness({
          "kin.work.list": () =>
            Effect.succeed({
              records: removed ? [] : [record],
              total: removed ? 0 : 1,
              nextCursor: null,
              seq: 1,
              asOf: "2026-11-11T08:00:00.000Z",
            } satisfies KinWorkListResult),
          "kin.work.dates": () =>
            Effect.succeed({ rows: removed ? [] : [dateRow], nextCursor: null }),
          "kin.work.files": () =>
            Effect.succeed({ files: removed ? [] : [file], nextCursor: null }),
        });
        h.setViewer("person-rhea");

        const listFirst = mountHook(
          h.registry,
          () => h.moneyHooks.useKinListEntries(target, listId, KIN_LIST_DEFAULT_FILTER, 1),
          undefined,
        );
        const datesFirst = mountHook(
          h.registry,
          () => h.moneyHooks.useKinDates(target, windowA, true, 1),
          undefined,
        );
        const filesFirst = mountHook(
          h.registry,
          () => h.moneyHooks.useKinWorkFiles(target, ""),
          undefined,
        );
        const readCalls = () =>
          h.calls.filter(
            (c) =>
              c.tag === "kin.work.list" || c.tag === "kin.work.dates" || c.tag === "kin.work.files",
          );
        yield* flush;
        expect(listFirst.current.state.records).toHaveLength(1);
        expect(datesFirst.current.state._tag).toBe("ready");
        expect(filesFirst.current.state._tag).toBe("ready");
        expect(readCalls().map((c) => c.tag)).toEqual([
          "kin.work.list",
          "kin.work.dates",
          "kin.work.files",
        ]);
        listFirst.unmount();
        datesFirst.unmount();
        filesFirst.unmount();

        // session_lapsed keeps cached state for the same person's return.
        yield* Effect.promise(() => kinSessionEnds.end(env, "session_lapsed"));
        const listLapsed = mountHook(
          h.registry,
          () => h.moneyHooks.useKinListEntries(target, listId, KIN_LIST_DEFAULT_FILTER, 1),
          undefined,
        );
        const datesLapsed = mountHook(
          h.registry,
          () => h.moneyHooks.useKinDates(target, windowA, true, 1),
          undefined,
        );
        const filesLapsed = mountHook(
          h.registry,
          () => h.moneyHooks.useKinWorkFiles(target, ""),
          undefined,
        );
        expect(listLapsed.current.state.records).toHaveLength(1);
        expect(datesLapsed.current.state._tag).toBe("ready");
        expect(filesLapsed.current.state._tag).toBe("ready");
        expect(readCalls()).toHaveLength(3);
        listLapsed.unmount();
        datesLapsed.unmount();
        filesLapsed.unmount();

        // Destructive SessionEvictor removal purges all kept lists and invalidates query atoms.
        removed = true;
        yield* Effect.promise(() => kinSessionEnds.end(env, "removed"));
        const listAfter = mountHook(
          h.registry,
          () => h.moneyHooks.useKinListEntries(target, listId, KIN_LIST_DEFAULT_FILTER, 1),
          undefined,
        );
        const datesAfter = mountHook(
          h.registry,
          () => h.moneyHooks.useKinDates(target, windowA, true, 1),
          undefined,
        );
        const filesAfter = mountHook(
          h.registry,
          () => h.moneyHooks.useKinWorkFiles(target, ""),
          undefined,
        );
        expect(listAfter.current.state.loading).toBe(true);
        expect(listAfter.current.state.records).toEqual([]);
        expect(
          datesAfter.current.state._tag === "ready" ? datesAfter.current.state.rows : [],
        ).toEqual([]);
        expect(
          filesAfter.current.state._tag === "ready" ? filesAfter.current.state.files : [],
        ).toEqual([]);
        yield* flush;
        expect(readCalls()).toHaveLength(6);
        listAfter.unmount();
        datesAfter.unmount();
        filesAfter.unmount();
      }),
  );

  it.live(
    "evicts kept lists and invalidates query atoms when KinScopes reach is revoked for the same viewer",
    () =>
      Effect.gen(function* () {
        const listId = KinListId.make("invoices");
        const record = makeRecord(1);
        const dateRow = {
          record,
          listName: "Invoices",
          stateLabel: "Open",
          kind: "due",
          label: "Due",
          at: "2026-11-15T00:00:00.000Z",
          allDay: true,
        } as KinDateRow;
        const file = {
          attachmentId: "att-1",
          name: "secret.pdf",
          mimeType: "application/pdf",
          sentAt: "2026-11-11T08:00:00.000Z",
        } as KinWorkFile;
        let revoked = false;
        const h = yield* createHarness({
          "kin.work.list": () =>
            Effect.succeed({
              records: revoked ? [] : [record],
              total: revoked ? 0 : 1,
              nextCursor: null,
              seq: 1,
              asOf: "2026-11-11T08:00:00.000Z",
            } satisfies KinWorkListResult),
          "kin.work.dates": () =>
            Effect.succeed({ rows: revoked ? [] : [dateRow], nextCursor: null }),
          "kin.work.files": () =>
            Effect.succeed({ files: revoked ? [] : [file], nextCursor: null }),
        });
        h.setViewerMe({
          personId: KinPersonId.make("person-rhea"),
          access: "co_owner",
          places: { money: true, clients: true },
          leads: [],
        } as unknown as KinAccessMeResult);

        const listMount = mountHook(
          h.registry,
          () => h.moneyHooks.useKinListEntries(target, listId, KIN_LIST_DEFAULT_FILTER, 1),
          undefined,
        );
        const datesMount = mountHook(
          h.registry,
          () => h.moneyHooks.useKinDates(target, windowA, true, 1),
          undefined,
        );
        const filesMount = mountHook(
          h.registry,
          () => h.moneyHooks.useKinWorkFiles(target, ""),
          undefined,
        );
        const readCalls = () =>
          h.calls.filter(
            (c) =>
              c.tag === "kin.work.list" || c.tag === "kin.work.dates" || c.tag === "kin.work.files",
          );
        yield* flush;
        expect(listMount.current.state.records).toHaveLength(1);
        expect(datesMount.current.state._tag).toBe("ready");
        expect(filesMount.current.state._tag).toBe("ready");
        expect(readCalls()).toHaveLength(3);

        // Revoke Money place & downgrade access for the SAME personId while mounted.
        revoked = true;
        h.setViewerMe({
          personId: KinPersonId.make("person-rhea"),
          access: "member",
          places: { money: false, clients: true },
          leads: [],
        } as unknown as KinAccessMeResult);

        // Mounted views drop revoked cached rows immediately and re-query under the new scope.
        expect(listMount.current.state.loading).toBe(true);
        expect(listMount.current.state.records).toEqual([]);
        expect(
          datesMount.current.state._tag === "ready" ? datesMount.current.state.rows : [],
        ).toEqual([]);
        expect(
          filesMount.current.state._tag === "ready" ? filesMount.current.state.files : [],
        ).toEqual([]);
        yield* flush;
        expect(listMount.current.state.records).toEqual([]);
        expect(readCalls().filter((c) => c.tag === "kin.work.list").length).toBeGreaterThanOrEqual(
          2,
        );
        expect(readCalls().filter((c) => c.tag === "kin.work.dates").length).toBeGreaterThanOrEqual(
          2,
        );
        expect(readCalls().filter((c) => c.tag === "kin.work.files").length).toBeGreaterThanOrEqual(
          2,
        );

        listMount.unmount();
        datesMount.unmount();
        filesMount.unmount();
      }),
  );
});
