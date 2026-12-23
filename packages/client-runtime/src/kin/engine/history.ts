import { useAtomValue } from "@effect/atom-react";
import {
  formatKinWhen,
  type KinEngineHistoryEntry,
  type KinEngineHistoryPage,
  type KinEngineUndoOffer,
  type KinEngineUndoResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useEffect, useEffectEvent, useState } from "react";

import { createKinRpcCommand } from "../kinAccess.ts";
import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinHookApp } from "../react/kinHookApp.ts";
import { kinSchedule } from "../react/kinWorkHooks.ts";

/** Entries shown before folding into "Earlier changes". */
export const KIN_ENGINE_HISTORY_SHOWN = 3;

export type KinEngineUndoOutcome =
  | KinEngineUndoResult
  | { readonly _tag: "unsent"; readonly say: string; readonly retry: boolean };

/** Joins newest page with loaded earlier pages, deduped by seq, newest first. */
export function kinEngineHistoryJoined(
  newest: ReadonlyArray<KinEngineHistoryEntry>,
  older: ReadonlyArray<KinEngineHistoryEntry>,
): ReadonlyArray<KinEngineHistoryEntry> {
  const seen = new Set(newest.map((one) => one.seq));
  return [...newest, ...older.filter((one) => !seen.has(one.seq))].sort((a, b) => b.seq - a.seq);
}

/**
 * Folds a record's history to the newest three lines until opened, then shows every loaded entry
 * and offers loading earlier pages from the server when more exist.
 */
export function kinEngineHistoryFold(
  entries: ReadonlyArray<KinEngineHistoryEntry>,
  input: { readonly open: boolean; readonly older: number },
): {
  readonly entries: ReadonlyArray<KinEngineHistoryEntry>;
  readonly earlier: { readonly count: number; readonly loads: boolean } | null;
  readonly hide: boolean;
} {
  const folded = !input.open && entries.length > KIN_ENGINE_HISTORY_SHOWN;
  const hidden = folded ? entries.length - KIN_ENGINE_HISTORY_SHOWN : 0;
  const remaining = hidden + Math.max(0, input.older);
  return {
    entries: folded ? entries.slice(0, KIN_ENGINE_HISTORY_SHOWN) : entries,
    earlier: remaining > 0 ? { count: remaining, loads: hidden === 0 } : null,
    hide: input.open && entries.length > KIN_ENGINE_HISTORY_SHOWN,
  };
}

const relativeWhen = (
  at: number,
  nowMs: number,
  options?: { readonly zone?: string | undefined; readonly locale?: string | undefined },
): string => {
  const diffMs = nowMs - at;
  // A change made since the page's clock last moved is ahead of it.
  if (diffMs < 60_000) return "just now";
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  return formatKinWhen(at, "dateTime", options);
};

/** Plain-word provenance pieces for one history entry. */
export function kinEngineHistoryLine(
  entry: KinEngineHistoryEntry,
  nowMs: number,
  options?: { readonly zone?: string | undefined; readonly locale?: string | undefined },
): {
  readonly who: string | null;
  readonly forWhom: string | null;
  readonly through: string | null;
  readonly when: string;
} {
  const through =
    entry.via === undefined || entry.via.kind === "undo"
      ? null
      : entry.via.kind === "coding_agent"
        ? `coding agent “${entry.via.name}”`
        : entry.via.name;
  return {
    who: entry.who?.name ?? null,
    forWhom: entry.forWhom?.name ?? null,
    through,
    when: relativeWhen(entry.at, nowMs, options),
  };
}

/** Whether an undo offer is still within its window at `nowMs`. */
export function kinEngineUndoActive(
  offer: KinEngineUndoOffer | undefined,
  nowMs: number,
): KinEngineUndoOffer | null {
  if (offer === undefined) return null;
  return nowMs <= offer.until ? offer : null;
}

/** How long until an Undo closes, never past the longest a timer runs: a device's clock can be wrong. */
export const kinEngineUndoLeft = (until: number, nowMs: number) =>
  Math.min(Math.max(0, until - nowMs), 2_147_483_647);

/** The Undo on offer now, gone the moment its short window closes rather than at the clock's next minute. */
export function useKinEngineUndoOffer(
  offer: KinEngineUndoOffer | undefined,
  nowMs: number,
): KinEngineUndoOffer | null {
  const [closed, setClosed] = useState<number | null>(null);
  const active = kinEngineUndoActive(offer, nowMs);
  const seq = active?.seq;
  const until = active?.until;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer closes the server's Undo window between minute clock ticks
  useEffect(() => {
    if (seq === undefined || until === undefined) return;
    return kinSchedule(
      () => setClosed(seq),
      kinEngineUndoLeft(until, DateTime.toEpochMillis(DateTime.nowUnsafe())),
    );
  }, [seq, until]);
  return active === null || active.seq === closed ? null : active;
}

/** Changes to draw under a line: a move's own words already say its step. */
export const kinEngineHistoryChanges = (entry: KinEngineHistoryEntry) =>
  entry.op === "move" ? entry.changes.filter((one) => one.field !== "stage") : entry.changes;

/** More first values than this wait behind a button: most still stand on the record itself. */
export const KIN_ENGINE_HISTORY_STARTED_WITH = 3;

interface LoadedPage {
  readonly key: string;
  readonly page: KinEngineHistoryPage;
}

type PageRead =
  | { readonly ok: true; readonly value: KinEngineHistoryPage }
  | { readonly ok: false; readonly problem: string; readonly retry?: boolean };

/** What was read so far with the page before it, as one page that ends where that one does. */
export function kinEngineHistoryMore(
  held: KinEngineHistoryPage,
  earlier: KinEngineHistoryPage,
): KinEngineHistoryPage {
  const { next: _next, older: _older, ...rest } = held;
  return {
    ...rest,
    entries: kinEngineHistoryJoined(held.entries, earlier.entries),
    ...(earlier.next === undefined ? {} : { next: earlier.next }),
    ...(earlier.older === undefined ? {} : { older: earlier.older }),
  };
}

/**
 * The newest history, read again as far back as `depth` lines. Joining a new first page to earlier
 * pages held from before would lose the lines between them, and keep ones since closed to this reader.
 */
export async function readKinEngineHistory(
  read: (before: number | undefined) => Promise<PageRead>,
  depth: number,
): Promise<PageRead> {
  const first = await read(undefined);
  if (!first.ok) return first;
  let page = first.value;
  while (page.entries.length < depth && page.next !== undefined) {
    const more = await read(page.next);
    if (!more.ok) return more;
    page = kinEngineHistoryMore(page, more.value);
  }
  return { ok: true, value: page };
}

interface FailedRead {
  readonly key: string;
  readonly problem: string;
  readonly retry: boolean;
}

/**
 * Record history ("What happened") and server-side Undo hooks for one app's client runtime.
 */
export function makeKinEngineHistoryHooks<R, ER>(app: KinHookApp<R, ER>) {
  const readHistory = createKinRpcCommand(app.runtime, {
    label: "kin:engine:history",
    tag: "kin.engine.history",
  });
  const sendUndo = createKinRpcCommand(app.runtime, {
    label: "kin:engine:undo",
    tag: "kin.engine.undo",
  });

  function useKinEngineHistory(
    target: KinScreenTarget,
    ask: {
      readonly record: string;
      readonly rev: number;
      readonly saves: number;
      readonly under?: boolean;
      readonly enabled?: boolean;
    },
  ) {
    const { environmentId, orgId } = target;
    const { record, rev, saves, under = true, enabled = true } = ask;
    const mayUndo = useAtomValue(sendUndo.permissionAtom(environmentId));
    const key = JSON.stringify([environmentId, orgId, record, under]);
    const [attempt, setAttempt] = useState(0);
    const [loaded, setLoaded] = useState<LoadedPage | null>(null);
    const [failed, setFailed] = useState<FailedRead | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [moreProblem, setMoreProblem] = useState<string | null>(null);
    const [undoBusy, setUndoBusy] = useState(false);
    const [undoProblem, setUndoProblem] = useState<string | null>(null);
    const current = loaded?.key === key ? loaded.page : null;

    const readPage = (before: number | undefined) =>
      kinListSend({
        online: () => app.kinHostConnected(environmentId),
        send: () =>
          runKinCommand(app.registry, readHistory, {
            environmentId,
            input: { orgId, record, under, ...(before === undefined ? {} : { before }) },
          }),
      });
    const readAgain = useEffectEvent(() =>
      readKinEngineHistory(readPage, current?.entries.length ?? 0),
    );

    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads record history from the host whenever the record, its rev, or local saves move
    useEffect(() => {
      if (!enabled) return;
      let active = true;
      const run = async () => {
        const result = await readAgain();
        if (!active) return;
        if (!result.ok) {
          setFailed({ key, problem: result.problem, retry: result.retry !== false });
          // Refused: the record closed to them, so what it showed them before goes too.
          if (result.retry === false) setLoaded(null);
          return;
        }
        setFailed(null);
        setLoaded({ key, page: result.value });
      };
      void run();
      return () => {
        active = false;
      };
      // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the record's rev, saves here and a retry ask for the same read again
    }, [enabled, key, rev, saves, attempt]);

    const currentFailed = failed?.key === key ? failed : null;

    const loadEarlier = async () => {
      if (current?.next === undefined || loadingMore) return;
      setLoadingMore(true);
      setMoreProblem(null);
      const result = await readPage(current.next);
      setLoadingMore(false);
      if (!result.ok) {
        setMoreProblem(result.problem);
        return;
      }
      // Read again meanwhile, the list may end elsewhere by now, so only what still joins is added.
      setLoaded((held) =>
        held?.key === key && held.page.next === current.next
          ? { key, page: kinEngineHistoryMore(held.page, result.value) }
          : held,
      );
    };

    const undo = async (seq?: number): Promise<KinEngineUndoOutcome> => {
      setUndoBusy(true);
      setUndoProblem(null);
      const requestId = app.newId();
      const result = await kinListSend({
        online: () => app.kinHostConnected(environmentId),
        send: () =>
          runKinCommand(app.registry, sendUndo, {
            environmentId,
            input: {
              orgId,
              requestId,
              record,
              ...(seq === undefined ? {} : { seq }),
            },
          }),
      });
      setUndoBusy(false);
      if (!result.ok) {
        setUndoProblem(result.problem);
        if (result.retry === false) setAttempt((n) => n + 1);
        return { _tag: "unsent", say: result.problem, retry: result.retry !== false };
      }
      if (result.value._tag === "refused") {
        setUndoProblem(result.value.say);
      }
      setAttempt((n) => n + 1);
      return result.value;
    };

    return {
      loading: enabled && current === null && currentFailed === null,
      entries: current?.entries ?? [],
      older: current?.older ?? 0,
      next: current?.next,
      undoOffer: current?.undo,
      failed:
        currentFailed === null
          ? null
          : { problem: currentFailed.problem, retry: currentFailed.retry },
      loadingMore,
      moreProblem,
      loadEarlier,
      mayUndo,
      undoBusy,
      undoProblem,
      clearUndoProblem: () => setUndoProblem(null),
      undo,
      refresh: () => {
        setFailed(null);
        setAttempt((n) => n + 1);
      },
    };
  }

  return { useKinEngineHistory };
}
