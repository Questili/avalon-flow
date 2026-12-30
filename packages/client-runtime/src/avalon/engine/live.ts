import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEnginePageInput, AvalonEnginePageView } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineLiveEvent,
  AvalonEngineLiveSubscribeInput,
} from "@t3tools/contracts/avalonEngineLive";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schedule from "effect/Schedule";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type * as EnvironmentSupervisor from "../../connection/supervisor.ts";
import { createEnvironmentSubscriptionAtomFamily } from "../../state/runtime.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";
import { createAvalonRefreshTriggers } from "../avalonRefresh.ts";
import { resubscribeWhenAvalonReturns, retryWhileAvalonUnavailable } from "../avalonStreams.ts";
import { subscribeAvalonDynamic } from "../avalonSubscription.ts";
import { type AvalonHookApp } from "../react/avalonHookApp.ts";
import { avalonIsOwn } from "./own.ts";

/** Burst window on the client: consecutive visible events become one page refetch. */
const GATHER = "150 millis";
const GATHER_MOST = 512;
const FRESH_MS = 5_000;

interface LiveState {
  readonly cursor: string | undefined;
  /** Increments once per burst that contained a visible change on this page. */
  readonly moves: number;
  /** Increments once per burst that carried a definition, pause, or viewer-role change. */
  readonly definitions: number;
}

/** A signed-in viewer is part of what is asked, so nobody is shown what another was sent. */
export type AvalonEnginePageAsk = AvalonEnginePageInput & { readonly viewer: string };
type LiveTarget = Omit<AvalonEngineLiveSubscribeInput, "after"> & { readonly viewer: string };

/**
 * Page-scoped live stream over `avalon.engine.live`: remembers the opaque `cursor` across reconnects,
 * coalesces bursts into one tick, and never polls. News of a change made here isn't gathered: whoever
 * made it is waiting to see it.
 */
const liveStream = (
  environmentId: EnvironmentId,
  ask: Omit<AvalonEngineLiveSubscribeInput, "after">,
) =>
  Stream.suspend(() => {
    let state: LiveState = { cursor: undefined, moves: 0, definitions: 0 };
    return resubscribeWhenAvalonReturns(
      retryWhileAvalonUnavailable(
        subscribeAvalonDynamic("avalon.engine.live", () =>
          Effect.sync((): AvalonEngineLiveSubscribeInput => ({
            orgId: ask.orgId,
            ...(ask.space === undefined ? {} : { space: ask.space }),
            ...(ask.screen === undefined ? {} : { screen: ask.screen }),
            ...(ask.record === undefined ? {} : { record: ask.record }),
            ...(state.cursor === undefined
              ? ask.seq === undefined
                ? {}
                : { seq: ask.seq }
              : { after: state.cursor }),
          })),
        ),
      ),
      Stream.empty,
      Stream.empty,
    ).pipe(
      Stream.aggregateWithin(
        Sink.reduceWhile(
          (): Array<AvalonEngineLiveEvent> => [],
          (events) => {
            const last = events.at(-1);
            const own =
              last?._tag === "changed" &&
              avalonIsOwn({ environmentId, orgId: ask.orgId }, last.records);
            return !own && events.length < GATHER_MOST;
          },
          (events, event: AvalonEngineLiveEvent) => [...events, event],
        ),
        Schedule.spaced(GATHER),
      ),
      Stream.map((events): LiveState => {
        let cursor = state.cursor;
        let changed = false;
        let defined = false;
        for (const event of events) {
          cursor = event.cursor;
          if (event._tag === "changed") {
            changed = true;
            if (event.definition) defined = true;
          }
        }
        state = {
          cursor,
          moves: changed ? state.moves + 1 : state.moves,
          definitions: defined ? state.definitions + 1 : state.definitions,
        };
        return state;
      }),
    );
  });

/**
 * Page-scoped live updates (`avalon.engine.live`): each open page subscribes to only what it shows,
 * refetches once per visible burst, and stays silent for hidden records and unrelated Spaces.
 */
export function makeAvalonEngineLivePages<R, ER, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  readPage: (
    input: AvalonEnginePageInput,
  ) => Effect.Effect<
    AvalonEnginePageView,
    E,
    AtomRegistry.AtomRegistry | EnvironmentSupervisor.EnvironmentSupervisor
  >,
) {
  const subscription = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "avalon:engine:live",
    sensitiveInput: true,
    idleTtlMs: 0,
    subscribe: ({ viewer: _viewer, ...ask }: LiveTarget, environmentId) =>
      liveStream(environmentId, ask),
  });

  const movesAtom = Atom.family((key: string) => {
    const [environmentId, target] = JSON.parse(key) as [EnvironmentId, LiveTarget];
    const source = subscription({ environmentId, input: target });
    return Atom.make((get) => AsyncResult.getOrElse(get(source), () => null)?.moves ?? 0).pipe(
      Atom.setIdleTTL(0),
    );
  });

  const definitionsAtom = Atom.family((key: string) => {
    const [environmentId, viewer, orgId] = JSON.parse(key) as [EnvironmentId, string, AvalonOrgId];
    const source = subscription({ environmentId, input: { orgId, viewer } });
    return Atom.make(
      (get) => AsyncResult.getOrElse(get(source), () => null)?.definitions ?? 0,
    ).pipe(Atom.setIdleTTL(0));
  });

  const definitions = (environmentId: EnvironmentId, viewer: string, orgId: AvalonOrgId) =>
    definitionsAtom(JSON.stringify([environmentId, viewer, orgId]));

  const movesFor = (environmentId: EnvironmentId, target: LiveTarget) =>
    movesAtom(
      JSON.stringify([
        environmentId,
        {
          orgId: target.orgId,
          viewer: target.viewer,
          ...(target.space === undefined ? {} : { space: target.space }),
          ...(target.screen === undefined ? {} : { screen: target.screen }),
          ...(target.record === undefined ? {} : { record: target.record }),
          ...(target.seq === undefined ? {} : { seq: target.seq }),
        },
      ]),
    );

  const keyOf = ({
    environmentId,
    input,
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: AvalonEnginePageAsk;
  }) =>
    JSON.stringify([
      environmentId,
      {
        orgId: input.orgId,
        viewer: input.viewer,
        space: input.space,
        screen: input.screen,
        record: input.record,
      },
    ]);
  /** The change the page held was drawn at. */
  const seenAtom = Atom.family((_page: string) =>
    Atom.make<number | null>(null).pipe(Atom.setIdleTTL(5 * 60_000)),
  );
  /** The first of those since the page was opened: listening starts there and never starts over. */
  const fromAtom = Atom.family((page: string) =>
    Atom.make((get): number | null =>
      Option.getOrElse(
        Option.filter(get.self<number | null>(), (seq) => seq !== null),
        () => get(seenAtom(page)),
      ),
    ).pipe(Atom.setIdleTTL(0)),
  );
  /**
   * When to read a page again. One that was never drawn has no change to listen from: it may not be
   * open to them yet, so it waits for a role or a new version, and is read once more by that.
   */
  const behindAtom = Atom.family((page: string) =>
    Atom.make((get): string => {
      const seq = get(fromAtom(page));
      const [environmentId, target] = JSON.parse(page) as [EnvironmentId, LiveTarget];
      if (seq === null) return `${get(definitions(environmentId, target.viewer, target.orgId))}:0`;
      const until = Option.getOrElse(get.self<string>(), () => "0:0").split(":")[0]!;
      return `${until}:${get(movesFor(environmentId, { ...target, seq }))}`;
    }).pipe(Atom.setIdleTTL(0)),
  );

  const companyMoves = createAvalonRefreshTriggers(runtime).moves("company");
  /** Its forms begin with the company's own currency and tax, so those moving reads it again too. */
  const pageMoves = Atom.family((page: string) => {
    const [environmentId, { orgId }] = JSON.parse(page) as [EnvironmentId, LiveTarget];
    return Atom.make(
      (get) => `${get(behindAtom(page))}:${get(companyMoves({ environmentId, input: { orgId } }))}`,
    ).pipe(Atom.setIdleTTL(0));
  });

  return {
    movesFor,
    definitions,
    page: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:livePage",
      execute: ({ viewer: _viewer, ...input }: AvalonEnginePageAsk) =>
        // A connection change can re-emit a kept answer with a new atom timestamp.
        readPage({ oneTab: true, ...input }).pipe(
          Effect.zipWith(Clock.currentTimeMillis, (page, readAt) => ({ ...page, readAt })),
        ),
      staleTimeMs: FRESH_MS,
      refreshTrigger: (target) => pageMoves(keyOf(target)),
      onAnswer: (target, page, registry) =>
        Effect.sync(() => registry.set(seenAtom(keyOf(target)), page.seq)),
    }),
  };
}

/** Client atoms and commands for live Space pages (E4). */
function makeAvalonEngineLiveClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readSpaces = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:liveSpaces:read",
      tag: "avalon.engine.spaces",
    }),
  );
  const readPage = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:livePage:read",
      tag: "avalon.engine.page",
    }),
  );

  const pages = makeAvalonEngineLivePages(runtime, readPage);

  return {
    spaces: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:liveSpaces",
      execute: ({ orgId }: { readonly orgId: AvalonOrgId; readonly viewer: string }) =>
        readSpaces({ orgId }),
      staleTimeMs: 60_000,
      refreshTrigger: ({ environmentId, input }) =>
        pages.definitions(environmentId, input.viewer, input.orgId),
    }),
    page: pages.page,
    definitions: pages.definitions,
    movesFor: pages.movesFor,
  };
}

/** Moves when a definition or someone's role changes, for the reads that follow only that. */
export interface AvalonEngineHears {
  readonly engineDefinitions: ReturnType<typeof makeAvalonEngineLiveClient>["definitions"];
}

/** React hooks for E4 live page updates. */
export function makeAvalonEngineLiveHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const live = makeAvalonEngineLiveClient(app.runtime);
  return { live };
}
