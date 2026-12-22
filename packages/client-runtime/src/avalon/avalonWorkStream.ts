import {
  avalonApplyWorkCounts,
  avalonApplyWorkRow,
  avalonRestoreWorkList,
  avalonWorkRowsStart,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonWorkEvent,
  type AvalonWorkListInput,
  type AvalonWorkRows,
  type AvalonWorkSubscribeInput,
  type AvalonWorkSummary,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Stream from "effect/Stream";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { subscribeAvalonDynamic } from "./avalonSubscription.ts";
import { requestGuarded } from "../rpc/index.ts";
import { environmentSessionGenerationAtom } from "../state/runtime.ts";
import { avalonAccessMeAtom } from "./avalonAccess.ts";
import { avalonViewerReachKey } from "./avalonJoin.ts";
import { resubscribeWhenAvalonReturns, retryWhileAvalonUnavailable } from "./avalonStreams.ts";
import { avalonWorkFailuresOf, avalonWorkRefused } from "./avalonWork.ts";

/** Work as the host last described it: its change number, and the counts read at that number. */
export interface AvalonWorkLive {
  /** The latest change number the host announced. A list or task read at a lower one is behind. */
  readonly seq: number;
  /** Null until the counts have been read once. */
  readonly summary: AvalonWorkSummary | null;
  /** The last read of the counts failed; what is held is older than `seq`. */
  readonly failed: boolean;
  /** The latest change number the host named each task with, for the tasks it named lately. */
  readonly changed: Readonly<Record<string, number>>;
  /**
   * The latest change number that came without a task's name and was news: something changed
   * while this was away, or the host is an older one that names nothing. 0 with none.
   */
  readonly unnamed: number;
  /** The latest change number the host named each list with, for changes since the first number. */
  readonly lists: Readonly<Record<string, number>>;
  /** The latest change number that named a task but not its list: an older host, or a label move. */
  readonly unlisted: number;
  /**
   * The tasks the host sent whole since the first number, for lists to apply without a read; null
   * from an older host, which names changes only.
   */
  readonly rows: AvalonWorkRows | null;
}

export const AVALON_WORK_LABEL = "avalon:work";
/** A burst of changes (a lead filing twenty tasks) settles for this long before one read. */
const AVALON_WORK_SETTLE = Duration.millis(250);
const NOTHING: ReadonlyArray<AvalonWorkLive> = [];
/** How many tasks' latest change numbers are remembered; one open task needs only its own. */
const AVALON_WORK_NAMED_CAP = 64;

/** Which tasks the host has said changed, and the last change it announced without saying which. */
export interface AvalonWorkNamed {
  /** The highest change number heard; null before the first. */
  readonly latest: number | null;
  readonly changed: AvalonWorkLive["changed"];
  readonly unnamed: number;
  readonly lists: AvalonWorkLive["lists"];
  readonly unlisted: number;
}

export const AVALON_WORK_NOTHING_NAMED: AvalonWorkNamed = {
  latest: null,
  changed: {},
  unnamed: 0,
  lists: {},
  unlisted: 0,
};

/** Takes in one announcement. Returns `held` itself when it says nothing new about any task. */
export function avalonWorkNote(
  held: AvalonWorkNamed,
  event: {
    readonly seq: number;
    readonly key?: string | undefined;
    readonly list?: string | undefined;
  },
): AvalonWorkNamed {
  const latest = Math.max(held.latest ?? 0, event.seq);
  if (event.key === undefined) {
    // The first number ever is where things stand, not a change.
    return held.latest === null || event.seq <= held.latest
      ? held.latest === latest
        ? held
        : { ...held, latest }
      : { ...held, latest, unnamed: event.seq };
  }
  const { key } = event;
  if ((held.changed[key] ?? 0) >= event.seq) return held;
  const others = Object.entries(held.changed).filter(([name]) => name !== key);
  const { list } = event;
  return {
    ...held,
    latest,
    changed: Object.fromEntries([...others.slice(1 - AVALON_WORK_NAMED_CAP), [key, event.seq]]),
    ...(list === undefined
      ? { unlisted: Math.max(held.unlisted, event.seq) }
      : { lists: { ...held.lists, [list]: Math.max(held.lists[list] ?? 0, event.seq) } }),
  };
}

/** The lists a read covers: some, every one, or every one but some. */
export type AvalonWorkListsCovered =
  | ReadonlyArray<string>
  | "any"
  | { readonly except: ReadonlyArray<string> };

/** A change number paired with its stream epoch so readers never compare numbers across a reset. */
export interface AvalonWorkMark {
  readonly seq: number;
  readonly epoch: number;
}

/** Either a bare sequence number (non-stream callers) or a stream-epoch-tagged mark. */
export type AvalonWorkChange = number | AvalonWorkMark;

/** The current Work stream epoch (0 for older hosts that do not stream row epochs). */
export const avalonWorkEpoch = (
  live: { readonly rows?: { readonly epoch: number } | null | undefined } | null | undefined,
): number => live?.rows?.epoch ?? 0;

/** Static epoch atom used when a reader already has an epoch or no change mark. */
export const avalonNoWorkEpochAtom: Atom.Atom<number> = Atom.make(0);

/**
 * Derived stream-epoch atom for a Work live atom: notifies subscribers only when the numeric
 * epoch changes on a stream reset, never on ordinary batches.
 */
export function createAvalonWorkEpochAtom(
  liveOf: (target: {
    readonly environmentId: EnvironmentId;
    readonly orgId: AvalonOrgId;
  }) => Atom.Atom<
    AsyncResult.AsyncResult<
      { readonly rows?: { readonly epoch: number } | null | undefined },
      unknown
    >
  >,
) {
  const byKey = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [EnvironmentId, AvalonOrgId];
    return Atom.make((get) =>
      avalonWorkEpoch(AsyncResult.getOrElse(get(liveOf({ environmentId, orgId })), () => null)),
    );
  });
  return (target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId }) =>
    byKey(JSON.stringify([target.environmentId, target.orgId]));
}

export const avalonWorkChangeSeq = (change: AvalonWorkChange): number =>
  typeof change === "number" ? change : change.seq;

export const avalonWorkChangeEpoch = (change: AvalonWorkChange): number | null =>
  typeof change === "number" ? null : change.epoch;

/**
 * Moves only when a change since the first number could touch a read over `lists`: a change named
 * with one of them, or one that said nothing of its list. `"any"` moves on every change.
 */
export function avalonWorkListsMoved(
  live: Pick<AvalonWorkLive, "lists" | "unlisted" | "unnamed">,
  lists: AvalonWorkListsCovered,
): number {
  const named =
    lists === "any"
      ? Object.values(live.lists)
      : "except" in lists
        ? Object.entries(live.lists).flatMap(([list, seq]) =>
            lists.except.includes(list) ? [] : [seq],
          )
        : lists.map((l) => live.lists[l] ?? 0);
  return Math.max(live.unnamed, live.unlisted, ...named);
}

/** `avalonWorkListsMoved` paired with its stream epoch, for readers that hold their own high-water mark. */
export function avalonWorkListsMark(
  live: Pick<AvalonWorkLive, "lists" | "unlisted" | "unnamed" | "rows">,
  lists: AvalonWorkListsCovered,
): AvalonWorkMark {
  return { seq: avalonWorkListsMoved(live, lists), epoch: avalonWorkEpoch(live) };
}

/**
 * What a task cannot move: Money, cash, outlook and budgets add up money lists, and the lists'
 * definitions count open entries only for lists people made. A client's name shows in Money.
 */
export const AVALON_WORK_NOT_TASKS = { except: ["work"] } as const;

/** What a deal shows: its follow-ups, itself, its client, and its client's quotes. */
export const AVALON_WORK_DEAL_LISTS = ["work", "deals", "clients", "quotes"] as const;

/** Lists that can move a Tasks view: tasks themselves, plus client and project labels shown on them. */
export const AVALON_WORK_TASK_LISTS = ["work", "clients", "projects"] as const;

// Client activity includes issued quotes, meetings and payments on custom lists. A tick
// names the register but not its definition, so exclude only known unrelated registers.
export const AVALON_WORK_CRM_LISTS = {
  except: ["expenses", "deals", "credit_notes", "receipts"],
} as const;

type AvalonWorkTarget = {
  readonly environmentId: EnvironmentId;
  readonly input: { readonly orgId: AvalonOrgId };
};

/**
 * `refreshTrigger`s from Work's own stream: a change to a list the read covers (`"any"`: every
 * list), a fresh start, a new session on a host that can't resume, or the viewer's places moving;
 * `also` adds a topic. Reads only while shown, and once on its next showing for a move it missed.
 */
export function createAvalonWorkRefreshTriggers<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  live: (target: AvalonWorkTarget) => Atom.Atom<AsyncResult.AsyncResult<AvalonWorkLive, unknown>>,
) {
  return <A = unknown>(
    lists: AvalonWorkListsCovered,
    also?: (target: AvalonWorkTarget) => Atom.Atom<unknown>,
    movedOf?: (
      held: AvalonWorkLive,
      get: { readonly once: <T>(atom: Atom.Atom<T>) => T },
    ) => number,
  ) =>
    (target: AvalonWorkTarget, _cache?: Atom.Atom<A>) => {
      let firstReach: string | undefined;
      let firstEpoch: number | undefined;
      return Atom.make((get) => {
        const { environmentId } = target;
        const held = AsyncResult.getOrElse(
          get(live({ environmentId, input: { orgId: target.input.orgId } })),
          () => null,
        );
        const moved =
          held === null ? 0 : movedOf ? movedOf(held, get) : avalonWorkListsMoved(held, lists);
        const topic = also === undefined ? "" : String(get(also(target)));
        // Learning the initial epoch when the Work stream first connects is not a restart;
        // only a later epoch bump reads everything again.
        const rawEpoch = held?.rows?.epoch;
        if (rawEpoch !== undefined) firstEpoch ??= rawEpoch;
        const epoch = rawEpoch === undefined || rawEpoch === firstEpoch ? 0 : rawEpoch;
        // A host that streams rows resumes from its number; an older one's reads follow each session.
        const sessions = get(environmentSessionGenerationAtom(runtime, environmentId));
        const unresumed = held?.rows === null ? Math.max(0, sessions - 1) : 0;
        // A refused read stays refused until asked again, so a place switched on or off reads
        // again. Learning the viewer's reach the first time is no move.
        const me = get(avalonAccessMeAtom(runtime, environmentId));
        const reach = me === null ? undefined : avalonViewerReachKey(me);
        firstReach ??= reach;
        const moves = reach === firstReach ? "" : reach;
        return `${unresumed}:${epoch}:${moved}:${topic}:${moves}`;
      });
    };
}

/**
 * `avalon.work.list` in its compact shape, restored to whole rows here, so every screen reads the
 * same `records` whichever shape the host answered in. An older host ignores the ask.
 */
export const avalonWorkListLean = (input: AvalonWorkListInput) =>
  requestGuarded("avalon.work.list", { ...input, acceptCompactRows: true }).pipe(
    Effect.map((result) => avalonRestoreWorkList(result, input.orgId)),
  );

/** Asks the counts stream to read again now, inside the running stream. */
export const AVALON_WORK_RETRY = { _tag: "retry" } as const;

/** A read cut off with its connection can stay pending; past this it counts as failed. */
export const AVALON_WORK_READ_TIMEOUT = Duration.seconds(20);

/**
 * Work as the host streams it: changed tasks whole, then the counts that moved. A host that only
 * names changes gets one read of the counts per burst instead. Reconnecting resumes from the last
 * number held, so nothing that stayed put is sent again. Fails only when the host refuses.
 */
export function avalonWorkLiveStream<E, R, RR = never>(
  input: AvalonWorkSubscribeInput,
  readSummary: (input: AvalonWorkSubscribeInput) => Effect.Effect<AvalonWorkSummary, E, R>,
  /** Each one reads the counts again, keeping what is held: the retry after a failed read. */
  retries: Stream.Stream<unknown, never, RR> = Stream.never,
) {
  return Stream.suspend(() => {
    const resume: AvalonWorkResume = { at: null };
    return avalonWorkLiveFold(
      Stream.merge(
        resubscribeWhenAvalonReturns(
          retryWhileAvalonUnavailable(
            subscribeAvalonDynamic("avalon.work.subscribe", () =>
              Effect.sync(() => ({
                orgId: input.orgId,
                acceptRows: true,
                ...(resume.at === null
                  ? {}
                  : {
                      afterSeq: resume.at.seq,
                      ...(resume.at.team ? { afterTeam: true } : {}),
                    }),
              })),
            ),
          ),
          Stream.empty,
          Stream.empty,
        ),
        retries.pipe(Stream.map(() => AVALON_WORK_RETRY)),
      ),
      () => readSummary(input),
      { orgId: input.orgId, resume },
    );
  });
}

/** Where a new session picks the stream up: the last number the counts were current at. */
export interface AvalonWorkResume {
  at: { readonly seq: number; readonly team: boolean } | null;
}

let avalonWorkFolds = 0;
const AVALON_WORK_FOLD_EPOCHS = 1_000_000;

/** `avalonWorkLiveStream` over any source of changes and retries. */
export function avalonWorkLiveFold<E, R, EE, RR>(
  events: Stream.Stream<AvalonWorkEvent | typeof AVALON_WORK_RETRY, EE, RR>,
  readSummary: () => Effect.Effect<AvalonWorkSummary, E, R>,
  rowsOf?: { readonly orgId: AvalonOrgId; readonly resume?: AvalonWorkResume },
) {
  return Stream.suspend(() => {
    let held: AvalonWorkSummary | null = null;
    let first = true;
    let named = AVALON_WORK_NOTHING_NAMED;
    let last: AvalonWorkLive | null = null;
    let rows: AvalonWorkRows | null = null;
    // Each fold numbers its own epochs, so a page held from an earlier one never patches from this.
    let epoch = (avalonWorkFolds += AVALON_WORK_FOLD_EPOCHS);
    return events.pipe(
      Stream.mapEffect((event) =>
        Effect.gen(function* () {
          const emit = (
            live: Pick<AvalonWorkLive, "seq" | "summary" | "failed">,
          ): ReadonlyArray<AvalonWorkLive> => [
            (last = {
              ...live,
              changed: named.changed,
              unnamed: named.unnamed,
              lists: named.lists,
              unlisted: named.unlisted,
              rows,
            }),
          ];
          const resumeAt = (at: { readonly seq: number; readonly team?: true | undefined }) => {
            if (rowsOf?.resume !== undefined)
              rowsOf.resume.at = { seq: at.seq, team: at.team === true };
          };
          switch (event._tag) {
            case "upsert":
            case "removed": {
              if (rowsOf === undefined) return NOTHING;
              rows = avalonApplyWorkRow(rows ?? avalonWorkRowsStart(0, epoch), event, rowsOf.orgId);
              const key = event._tag === "upsert" ? event.record.key : event.key;
              named = avalonWorkNote(named, { seq: event.seq, key, list: event.list });
              // The burst's `counts` or `synchronized` follows and shows it all at once.
              return NOTHING;
            }
            case "snapshot-required":
              // The host can't say what changed: every list and read starts over, at a new epoch.
              epoch += 1;
              rows = avalonWorkRowsStart(event.seq, epoch);
              named = {
                latest: event.seq,
                changed: {},
                unnamed: event.seq,
                lists: {},
                unlisted: 0,
              };
              resumeAt(event);
              return NOTHING;
            case "synchronized": {
              resumeAt(event);
              rows ??= avalonWorkRowsStart(event.seq, epoch);
              named = { ...named, latest: Math.max(named.latest ?? 0, event.seq) };
              const prev = last !== null && last.rows?.epoch === rows.epoch ? last : null;
              const seq = prev !== null ? Math.max(prev.seq, event.seq) : event.seq;
              return prev !== null && prev.seq === seq && prev.rows === rows
                ? NOTHING
                : emit({ seq, summary: held, failed: last?.failed ?? false });
            }
            case "counts": {
              resumeAt(event);
              rows ??= avalonWorkRowsStart(event.seq, epoch);
              named = { ...named, latest: Math.max(named.latest ?? 0, event.seq) };
              const next = avalonApplyWorkCounts(held, event);
              if (next !== null) {
                held = next;
                first = false;
                return emit({ seq: event.seq, summary: next, failed: false });
              }
              // Moved counts with none held to move: only a read says where they stand.
              break;
            }
          }
          // The host's own events are tagged `changed`, so only this tag means a retry.
          const retry = event._tag === "retry";
          if (retry && named.latest === null) return NOTHING;
          const seq = event._tag === "retry" ? (named.latest ?? 0) : event.seq;
          const before = named;
          if (event._tag === "changed") named = avalonWorkNote(before, event);
          const news = named !== before;
          // Counts read during a burst already cover this number; only which task it was is new.
          if (event._tag === "changed" && held !== null && held.seq >= seq)
            return news && last !== null ? emit(last) : NOTHING;
          if (!first && event._tag === "changed") yield* Effect.sleep(AVALON_WORK_SETTLE);
          first = false;
          // A dropped socket interrupts the read in flight, or leaves it pending. Either is a failed
          // read, not the stream's end, or the next session is never subscribed to.
          const read = yield* Effect.exit(
            readSummary().pipe(Effect.timeout(AVALON_WORK_READ_TIMEOUT)),
          );
          if (read._tag === "Failure") {
            const refusal = avalonWorkFailuresOf(read.cause).find(avalonWorkRefused);
            if (refusal !== undefined) return yield* Effect.fail(refusal);
            return emit({ seq, summary: held, failed: true });
          }
          held = read.value;
          return emit({ seq: Math.max(seq, held.seq), summary: held, failed: false });
        }),
      ),
      Stream.flattenIterable,
    );
  });
}
