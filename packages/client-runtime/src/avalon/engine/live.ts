import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  AvalonEngineCommand,
  AvalonEngineLiveEvent,
  AvalonEngineLiveSubscribeInput,
  AvalonEnginePageInput,
  AvalonEnginePageView,
  AvalonEngineSightChangeInput,
  AvalonEngineSightChangeResult,
  AvalonEngineSightInput,
  AvalonEngineSightMove,
  AvalonEngineSightPerson,
  AvalonEngineSightResult,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import * as Schedule from "effect/Schedule";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { mSource, msg, part, plural } from "gt-i18n";
import { useCallback, useState } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type * as EnvironmentSupervisor from "../../connection/supervisor.ts";
import { createEnvironmentSubscriptionAtomFamily } from "../../state/runtime.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";
import { avalonListSend } from "../avalonLists.ts";
import { createAvalonRefreshTriggers } from "../avalonRefresh.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { resubscribeWhenAvalonReturns, retryWhileAvalonUnavailable } from "../avalonStreams.ts";
import { subscribeAvalonDynamic } from "../avalonSubscription.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import {
  makeAvalonLiveHooks,
  type AvalonHookApp,
  useAvalonReread,
} from "../react/avalonHookApp.ts";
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
type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;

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

type SightAsk = AvalonEngineSightInput & { readonly viewer: string };

/** Client atoms and commands for live Space pages (E4), and sight (E14). */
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
  const readSight = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:sight:read",
      tag: "avalon.engine.sight",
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
    sight: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:sight",
      execute: ({ viewer: _viewer, ...input }: SightAsk) => readSight(input),
      staleTimeMs: FRESH_MS,
      refreshTrigger: ({ environmentId, input }) =>
        pages.movesFor(environmentId, {
          orgId: input.orgId,
          viewer: input.viewer,
          space: input.space,
          record: input.record,
        }),
    }),
    sightChange: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.sightChange",
      AvalonEngineSightChangeInput
    >(runtime, { label: "avalon:engine:sightChange", tag: "avalon.engine.sightChange" }),
  };
}

/** Moves when a definition or someone's role changes, for the reads that follow only that. */
export interface AvalonEngineHears {
  readonly engineDefinitions: ReturnType<typeof makeAvalonEngineLiveClient>["definitions"];
}

const heldAtom = Atom.family(<A>(source: Atom.Atom<A>) =>
  Atom.make((get) => get.once(source)).pipe(Atom.setIdleTTL(0)),
);

/** React hooks for E4 live page updates and E14 record sight / sight-loss preview. */
export function makeAvalonEngineLiveHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const live = makeAvalonEngineLiveClient(app.runtime);
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);

  function useAvalonEngineRecordSight(
    target: AvalonScreenTarget,
    ask: Omit<AvalonEngineSightInput, "orgId">,
  ) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const atom: Read<AvalonEngineSightResult> =
      scope.viewer === null
        ? scope.atom
        : live.sight({
            environmentId,
            input: { ...ask, orgId, viewer: scope.viewer },
          });
    const result = useAtomValue(scope.active ? atom : heldAtom(atom));
    return {
      ...avalonWorkReadState(result),
      refresh: useAvalonReread(atom),
    };
  }

  function useAvalonEngineSightChange(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const [busy, setBusy] = useState(false);
    const preview = useCallback(
      async (
        commands: ReadonlyArray<AvalonEngineCommand>,
      ): Promise<AvalonEngineSightChangeResult | null> => {
        setBusy(true);
        try {
          const result = await avalonListSend({
            online: () => app.avalonHostConnected(environmentId),
            send: () =>
              runAvalonCommand(app.registry, live.sightChange, {
                environmentId,
                input: { orgId, commands },
              }),
          });
          return result.ok ? result.value : null;
        } finally {
          setBusy(false);
        }
      },
      [environmentId, orgId],
    );
    return { busy, preview };
  }

  return {
    live,
    useAvalonEngineRecordSight,
    useAvalonEngineSightChange,
  };
}

const LIVE_COPY = {
  onlyOwners: msg("Only owners"),
  onlyYou: msg("Only you"),
  youAndOne: (name: string) => msg`You and ${{ name }}`,
  youAndOthers: (count: number) => msg`You and ${{ count }} others`,
  twoPeople: (first: string, second: string) => msg`${{ first }} and ${{ second }}`,
  manyPeople: (first: string, second: string, count: number) =>
    msg`${{ first }}, ${{ second }} and ${{ count }} others`,
  you: msg("You"),
  thisRecord: msg("this record"),
  losesSight: (who: string, subject: string) => msg`${{ who }} will no longer see ${{ subject }}.`,
  losesSightAndLinked: (who: string, subject: string, count: number) =>
    msg`${plural(
      { count },
      {
        one: part`${{ who }} will no longer see ${{ subject }} and ${{ count }} linked record.`,
        other: part`${{ who }} will no longer see ${{ subject }} and ${{ count }} linked records.`,
      },
    )}`,
};

/** Plain-English summary of who can see a record. */
export function avalonEngineSightSummary(
  people: ReadonlyArray<AvalonEngineSightPerson>,
  m: typeof mSource = mSource,
): string {
  if (people.length === 0) return m(LIVE_COPY.onlyOwners);
  if (people.length === 1 && people[0]!.self) return m(LIVE_COPY.onlyYou);
  const self = people.find((one) => one.self);
  const others = people.filter((one) => !one.self);
  if (self !== undefined) {
    if (others.length === 1) return m(LIVE_COPY.youAndOne(others[0]!.name));
    return m(LIVE_COPY.youAndOthers(others.length));
  }
  if (people.length === 1) return people[0]!.name;
  if (people.length === 2) return m(LIVE_COPY.twoPeople(people[0]!.name, people[1]!.name));
  return m(LIVE_COPY.manyPeople(people[0]!.name, people[1]!.name, people.length - 2));
}

/** Plain-English pre-change warning naming who will lose sight of a record. */
export function avalonEngineSightLossWarning(
  loses: ReadonlyArray<AvalonEngineSightMove>,
  m: typeof mSource = mSource,
): string | null {
  if (loses.length === 0) return null;
  const names = [...new Set(loses.map((one) => (one.self ? m(LIVE_COPY.you) : one.name)))];
  const who =
    names.length === 1
      ? names[0]!
      : names.length === 2
        ? m(LIVE_COPY.twoPeople(names[0]!, names[1]!))
        : m(LIVE_COPY.manyPeople(names[0]!, names[1]!, names.length - 2));
  const first = loses[0]!;
  // Several people lose much the same records, so theirs are not added up.
  const extraLinked = Math.max(...loses.map((one) => one.alsoCount ?? 0));
  const subject = first.recordTitle !== "" ? first.recordTitle : m(LIVE_COPY.thisRecord);
  return extraLinked > 0
    ? m(LIVE_COPY.losesSightAndLinked(who, subject, extraLinked))
    : m(LIVE_COPY.losesSight(who, subject));
}
