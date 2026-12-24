import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useState } from "react";

import { avalonAskedNews, type AvalonOpenSpaceWaitsSummary } from "../engine/waits.ts";
import type { AvalonBellClient } from "../avalonBellClient.ts";
import { avalonHomeParts } from "../avalonHome.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";

const NOTHING_ASKED = Atom.make(null);
const NOBODY: ReadonlySet<never> = new Set();

/** How many this person hasn't read. */
export const useAvalonBellUnread = (client: AvalonBellClient, target: AvalonScreenTarget | null) =>
  useAtomValue(client.shown(target)).unread;

/**
 * Home: what waits in Spaces with the newest thing said of each, and the rest of what this person
 * was told, older ones on ask. While they are `looking`, what it shows is marked read; it stays
 * marked `fresh` until they leave the page. A null `target` was told nothing.
 */
export function useAvalonHome(
  client: AvalonBellClient,
  target: AvalonScreenTarget | null,
  input: {
    readonly waits: Pick<AvalonOpenSpaceWaitsSummary, "items" | "bySpace" | "asked">;
    readonly looking: boolean;
    readonly read: (upTo: number) => void;
  },
) {
  const [pages, setPages] = useState(1);
  const [fresh, setFresh] = useState<ReadonlySet<number>>(NOBODY);
  const [open, setOpen] = useState<ReadonlySet<string>>(NOBODY);
  const shown = useAtomValue(client.shown(target, pages));
  const retry = useAtomRefresh(
    target === null || shown.last === null
      ? NOTHING_ASKED
      : client.page({ environmentId: target.environmentId, input: shown.last }),
  );
  const unread = (shown.items ?? []).filter((item) => item.unread).map((item) => item.seq);
  if (unread.some((seq) => !fresh.has(seq))) setFresh(new Set([...fresh, ...unread]));
  const upTo = unread.length === 0 || !input.looking ? null : (shown.items?.[0]?.seq ?? null);
  const markRead = useEffectEvent(input.read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the host what this page put before the person, also what comes in while they look
  useEffect(() => {
    if (upTo !== null) markRead(upTo);
  }, [upTo]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a phone's tab stays mounted once left, so leaving it is only heard of here
  useEffect(() => () => setFresh(NOBODY), []);
  const { asked, told } = avalonAskedNews(input.waits.asked, shown.items ?? []);
  return {
    ...avalonHomeParts(input.waits.items, open, told, input.waits.bySpace),
    asked,
    end: shown.end,
    isFresh: (seq: number) => fresh.has(seq),
    /** Shows a fold's rows too. */
    unfold: (key: string) => setOpen(new Set([...open, key])),
    /** Reads the next page, or the one that failed again. */
    more: shown.end === "failed" ? retry : () => setPages(pages + 1),
  };
}
