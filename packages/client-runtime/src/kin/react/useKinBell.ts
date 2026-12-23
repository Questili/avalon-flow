import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useState } from "react";

import type { KinBellClient } from "../kinBellClient.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";

const NOTHING_ASKED = Atom.make(null);

/** How many this person hasn't read. */
export const useKinBellUnread = (client: KinBellClient, target: KinScreenTarget | null) =>
  useAtomValue(client.shown(target)).unread;

/**
 * An open bell: its rows, older ones on ask, and everything it shows marked read. What was unread
 * when it came up stays marked `fresh` until the bell is closed.
 */
export function useKinBell(
  client: KinBellClient,
  target: KinScreenTarget,
  read: (upTo: number) => void,
) {
  const [pages, setPages] = useState(1);
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set());
  const shown = useAtomValue(client.shown(target, pages));
  const retry = useAtomRefresh(
    shown.last === null
      ? NOTHING_ASKED
      : client.page({ environmentId: target.environmentId, input: shown.last }),
  );
  const unread = (shown.items ?? []).filter((item) => item.unread).map((item) => item.seq);
  if (unread.some((seq) => !fresh.has(seq))) setFresh(new Set([...fresh, ...unread]));
  const upTo = unread.length === 0 ? null : (shown.items?.[0]?.seq ?? null);
  const markRead = useEffectEvent(read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the host what this open bell put on screen, also what comes in while it is open
  useEffect(() => {
    if (upTo !== null) markRead(upTo);
  }, [upTo]);
  return {
    items: shown.items,
    end: shown.end,
    isFresh: (seq: number) => fresh.has(seq),
    /** Reads the next page, or the one that failed again. */
    more: shown.end === "failed" ? retry : () => setPages(pages + 1),
  };
}
