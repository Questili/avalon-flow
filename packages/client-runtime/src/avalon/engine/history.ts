import { useAtomValue } from "@effect/atom-react";
import {
  formatAvalonWhen,
  type AvalonEngineHistoryEntry,
  type AvalonEngineHistoryPage,
  type AvalonEngineUndoOffer,
  type AvalonEngineUndoResult,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";

import { createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "../react/avalonHookApp.ts";

/** Entries shown before folding into "Earlier changes". */
export const AVALON_ENGINE_HISTORY_SHOWN = 3;

export type AvalonEngineUndoOutcome =
  | AvalonEngineUndoResult
  | { readonly _tag: "unsent"; readonly say: string; readonly retry: boolean };

/** Joins newest page with loaded earlier pages, deduped by seq, newest first. */
export function avalonEngineHistoryJoined(
  newest: ReadonlyArray<AvalonEngineHistoryEntry>,
  older: ReadonlyArray<AvalonEngineHistoryEntry>,
): ReadonlyArray<AvalonEngineHistoryEntry> {
  const seen = new Set(newest.map((one) => one.seq));
  return [...newest, ...older.filter((one) => !seen.has(one.seq))].sort((a, b) => b.seq - a.seq);
}

/**
 * Folds a record's history to the newest three lines until opened, then shows every loaded entry
 * and offers loading earlier pages from the server when more exist.
 */
export function avalonEngineHistoryFold(
  entries: ReadonlyArray<AvalonEngineHistoryEntry>,
  input: { readonly open: boolean; readonly older: number },
): {
  readonly entries: ReadonlyArray<AvalonEngineHistoryEntry>;
  readonly earlier: { readonly count: number; readonly loads: boolean } | null;
  readonly hide: boolean;
} {
  const folded = !input.open && entries.length > AVALON_ENGINE_HISTORY_SHOWN;
  const hidden = folded ? entries.length - AVALON_ENGINE_HISTORY_SHOWN : 0;
  const remaining = hidden + Math.max(0, input.older);
  return {
    entries: folded ? entries.slice(0, AVALON_ENGINE_HISTORY_SHOWN) : entries,
    earlier: remaining > 0 ? { count: remaining, loads: hidden === 0 } : null,
    hide: input.open && entries.length > AVALON_ENGINE_HISTORY_SHOWN,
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
  return formatAvalonWhen(at, "dateTime", options);
};

/** Plain-word provenance pieces for one history entry. */
export function avalonEngineHistoryLine(
  entry: AvalonEngineHistoryEntry,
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
export function avalonEngineUndoActive(
  offer: AvalonEngineUndoOffer | undefined,
  nowMs: number,
): AvalonEngineUndoOffer | null {
  if (offer === undefined) return null;
  return nowMs <= offer.until ? offer : null;
}

interface LoadedPage {
  readonly key: string;
  readonly page: AvalonEngineHistoryPage;
}

interface OlderPages {
  readonly key: string;
  readonly entries: ReadonlyArray<AvalonEngineHistoryEntry>;
  readonly next: number | undefined;
  readonly older: number;
}

interface FailedRead {
  readonly key: string;
  readonly problem: string;
  readonly retry: boolean;
}

/**
 * Record history ("What happened") and server-side Undo hooks for one app's client runtime.
 */
export function makeAvalonEngineHistoryHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const readHistory = createAvalonRpcCommand(app.runtime, {
    label: "avalon:engine:history",
    tag: "avalon.engine.history",
  });
  const sendUndo = createAvalonRpcCommand(app.runtime, {
    label: "avalon:engine:undo",
    tag: "avalon.engine.undo",
  });

  function useAvalonEngineHistory(
    target: AvalonScreenTarget,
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
    const [older, setOlder] = useState<OlderPages | null>(null);
    const [failed, setFailed] = useState<FailedRead | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [moreProblem, setMoreProblem] = useState<string | null>(null);
    const [undoBusy, setUndoBusy] = useState(false);
    const [undoProblem, setUndoProblem] = useState<string | null>(null);

    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads record history from the host whenever the record, its rev, or local saves move
    useEffect(() => {
      if (!enabled) return;
      let active = true;
      const run = async () => {
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, readHistory, {
              environmentId,
              input: { orgId, record, under },
            }),
        });
        if (!active) return;
        if (!result.ok) {
          setFailed({ key, problem: result.problem, retry: result.retry !== false });
          // Refused: the record closed to them, so what it showed them before goes too.
          if (result.retry === false) {
            setLoaded(null);
            setOlder(null);
          }
          return;
        }
        setFailed(null);
        setLoaded({ key, page: result.value });
      };
      void run();
      return () => {
        active = false;
      };
    }, [enabled, key, environmentId, orgId, record, under, rev, saves, attempt]);

    const current = loaded?.key === key ? loaded.page : null;
    const currentOlder = older?.key === key ? older : null;
    const currentFailed = failed?.key === key ? failed : null;
    const entries =
      current === null
        ? []
        : currentOlder === null
          ? current.entries
          : avalonEngineHistoryJoined(current.entries, currentOlder.entries);
    const nextCursor = currentOlder === null ? current?.next : currentOlder.next;
    const remainingOlder = currentOlder === null ? (current?.older ?? 0) : currentOlder.older;

    const loadEarlier = async () => {
      if (nextCursor === undefined || loadingMore) return;
      setLoadingMore(true);
      setMoreProblem(null);
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, readHistory, {
            environmentId,
            input: { orgId, record, under, before: nextCursor },
          }),
      });
      setLoadingMore(false);
      if (!result.ok) {
        setMoreProblem(result.problem);
        return;
      }
      setOlder({
        key,
        entries: avalonEngineHistoryJoined(currentOlder?.entries ?? [], result.value.entries),
        next: result.value.next,
        older: result.value.older ?? 0,
      });
    };

    const undo = async (seq?: number): Promise<AvalonEngineUndoOutcome> => {
      setUndoBusy(true);
      setUndoProblem(null);
      const requestId = app.newId();
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, sendUndo, {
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
      entries,
      older: remainingOlder,
      next: nextCursor,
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

  return { useAvalonEngineHistory };
}
