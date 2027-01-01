import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { avalonAskedNews, type AvalonOpenSpaceWaitsSummary } from "../engine/waits.ts";
import type { AvalonBellClient } from "../avalonBellClient.ts";
import type { AvalonClient } from "../avalonClient.ts";
import { avalonHomeParts } from "../avalonHome.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonReread } from "./avalonHookApp.ts";

const NOTHING_ASKED = Atom.make(null);
const NOBODY: ReadonlySet<never> = new Set();

/**
 * What stays marked as new once read: all that was unread while they look, and nothing once they
 * don't, as what they saw may not be marked read yet. The same set if unmoved.
 */
export function avalonFreshNews(
  held: ReadonlySet<number>,
  looking: boolean,
  unread: ReadonlyArray<number>,
): ReadonlySet<number> {
  if (!looking) return NOBODY;
  return unread.every((seq) => held.has(seq)) ? held : new Set([...held, ...unread]);
}

/** How many this person hasn't read. */
export const useAvalonBellUnread = (client: AvalonBellClient, target: AvalonScreenTarget | null) =>
  useAtomValue(client.shown(target)).unread;

/**
 * Reads what waits in Spaces and what this person was told again, for a pull on Home; resolves once
 * both are there. A host that doesn't stream its open list has no Space waits to read.
 */
export async function rereadAvalonHome(
  registry: AtomRegistry.AtomRegistry,
  client: Pick<AvalonClient, "openLive" | "openStreamed">,
  bell: Pick<AvalonBellClient, "listRead" | "page">,
  { environmentId, orgId }: AvalonScreenTarget,
): Promise<void> {
  const at = { environmentId, input: { orgId } };
  await Promise.all([
    registry.get(client.openStreamed(at)) === true && avalonReread(registry, client.openLive(at)),
    registry.get(bell.listRead.permissionAtom(environmentId)) &&
      avalonReread(registry, bell.page(at)),
  ]);
}

/** Tracks per-target mark-read acknowledgements so failures retry on reconnect/focus without looping. */
export interface AvalonBellReadTracker {
  targetKey: string | null;
  ackedUpTo: number;
  inFlightKey: string | null;
  failedKey: string | null;
}

export function createAvalonBellReadTracker(): AvalonBellReadTracker {
  return { targetKey: null, ackedUpTo: 0, inFlightKey: null, failedKey: null };
}

export function nextAvalonBellReadAttempt(
  tracker: AvalonBellReadTracker,
  input: {
    readonly targetKey: string | null;
    readonly upTo: number | null;
    readonly retryEpoch: number;
  },
): string | null {
  if (tracker.targetKey !== input.targetKey) {
    tracker.targetKey = input.targetKey;
    tracker.ackedUpTo = 0;
    tracker.inFlightKey = null;
    tracker.failedKey = null;
  }
  if (input.targetKey === null || input.upTo === null) return null;
  if (input.upTo <= tracker.ackedUpTo) return null;
  const attemptKey = `${input.targetKey}:${input.upTo}:${input.retryEpoch}`;
  if (tracker.inFlightKey === attemptKey || tracker.failedKey === attemptKey) return null;
  tracker.inFlightKey = attemptKey;
  return attemptKey;
}

export function finishAvalonBellReadAttempt(
  tracker: AvalonBellReadTracker,
  input: {
    readonly targetKey: string;
    readonly upTo: number;
    readonly attemptKey: string;
    readonly succeeded: boolean;
    readonly active: boolean;
  },
): void {
  if (tracker.inFlightKey === input.attemptKey) tracker.inFlightKey = null;
  if (!input.active || tracker.targetKey !== input.targetKey) return;
  if (input.succeeded) {
    tracker.ackedUpTo = Math.max(tracker.ackedUpTo, input.upTo);
    if (tracker.failedKey === input.attemptKey) tracker.failedKey = null;
  } else {
    tracker.failedKey = input.attemptKey;
  }
}

/**
 * Home: what waits in Spaces with the newest thing said of each, and the rest of what this person
 * was told, older ones on ask. While they are `looking`, what it shows is marked read; it stays
 * marked `fresh` until they stop looking. A null `target` was told nothing.
 */
export function useAvalonHome(
  client: AvalonBellClient,
  target: AvalonScreenTarget | null,
  input: {
    readonly waits: Pick<AvalonOpenSpaceWaitsSummary, "items" | "bySpace" | "asked">;
    readonly looking: boolean;
    /**
     * Only the news is on the page, so all of it is listed there: none is left to a waiting row
     * that isn't drawn, which would mark it read unseen.
     */
    readonly newsAlone?: boolean;
    /** Whether the target host is currently reachable; reconnecting retries failed mark-read. */
    readonly online?: boolean;
    readonly read: (upTo: number, target: AvalonScreenTarget) => boolean | Promise<boolean>;
  },
) {
  const targetEnvId = target?.environmentId ?? null;
  const targetOrgId = target?.orgId ?? null;
  const targetKey =
    targetEnvId === null || targetOrgId === null ? null : `${targetEnvId}\u0000${targetOrgId}`;
  const online = input.online ?? true;
  const [viewState, setViewState] = useState<{
    readonly targetKey: string | null;
    readonly pages: number;
    readonly held: ReadonlySet<number>;
    readonly open: ReadonlySet<string>;
  }>({ targetKey, pages: 1, held: NOBODY, open: NOBODY });
  const pages = viewState.targetKey === targetKey ? viewState.pages : 1;
  const held = viewState.targetKey === targetKey ? viewState.held : NOBODY;
  const open = viewState.targetKey === targetKey ? viewState.open : NOBODY;
  const shown = useAtomValue(client.shown(target, pages));
  const retry = useAtomRefresh(
    target === null || shown.last === null
      ? NOTHING_ASKED
      : client.page({ environmentId: target.environmentId, input: shown.last }),
  );
  const unread = (shown.items ?? []).filter((item) => item.unread).map((item) => item.seq);
  const fresh = avalonFreshNews(held, input.looking, unread);
  if (viewState.targetKey !== targetKey || fresh !== held) {
    setViewState({ targetKey, pages, held: fresh, open });
  }
  const [retryState, setRetryState] = useState({
    targetKey,
    looking: input.looking,
    online,
    epoch: 0,
  });
  const retryEpoch =
    retryState.targetKey !== targetKey
      ? retryState.epoch + 1
      : (!retryState.looking && input.looking) || (!retryState.online && online)
        ? retryState.epoch + 1
        : retryState.epoch;
  if (
    retryState.targetKey !== targetKey ||
    retryState.looking !== input.looking ||
    retryState.online !== online ||
    retryState.epoch !== retryEpoch
  ) {
    setRetryState({ targetKey, looking: input.looking, online, epoch: retryEpoch });
  }
  const upTo =
    target === null || !input.looking || !online || unread.length === 0
      ? null
      : (shown.items?.[0]?.seq ?? null);
  const ackState = useRef<AvalonBellReadTracker>(createAvalonBellReadTracker());
  const markRead = useEffectEvent(input.read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the resolved target host what this page put before the person, retrying failed acknowledgements on reconnect or refocus
  useEffect(() => {
    const attemptKey = nextAvalonBellReadAttempt(ackState.current, {
      targetKey,
      upTo,
      retryEpoch,
    });
    if (
      targetEnvId === null ||
      targetOrgId === null ||
      targetKey === null ||
      upTo === null ||
      attemptKey === null
    ) {
      return;
    }
    let active = true;
    const resolvedTarget: AvalonScreenTarget = {
      environmentId: targetEnvId,
      orgId: targetOrgId,
    };
    let result: boolean | Promise<boolean>;
    try {
      result = markRead(upTo, resolvedTarget);
    } catch {
      result = false;
    }
    void Promise.resolve(result)
      .then(
        (ok) => ok === true,
        () => false,
      )
      .then((succeeded) => {
        finishAvalonBellReadAttempt(ackState.current, {
          targetKey,
          upTo,
          attemptKey,
          succeeded,
          active,
        });
      });
    return () => {
      active = false;
    };
  }, [targetKey, targetEnvId, targetOrgId, upTo, retryEpoch]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a phone's tab stays mounted once left, so leaving it is only heard of here
  useEffect(
    () => () => setViewState((prev) => (prev.held === NOBODY ? prev : { ...prev, held: NOBODY })),
    [],
  );
  const { asked, told } = avalonAskedNews(input.waits.asked, shown.items ?? []);
  const parts = avalonHomeParts(input.waits.items, open, told, input.waits.bySpace);
  return {
    waits: parts.waits,
    news: input.newsAlone === true ? (shown.items ?? []) : parts.news,
    asked,
    dismissed: shown.dismissed,
    end: shown.end,
    isFresh: (seq: number) => fresh.has(seq) || unread.includes(seq),
    /** Shows a fold's rows too. */
    unfold: (key: string) =>
      setViewState({ targetKey, pages, held: fresh, open: new Set([...open, key]) }),
    /** Reads the next page, or the one that failed again. */
    more:
      shown.end === "failed"
        ? retry
        : () => setViewState({ targetKey, pages: pages + 1, held: fresh, open }),
  };
}
