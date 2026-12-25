import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { useEffect, useEffectEvent, useState } from "react";

import { avalonAskedNews, type AvalonOpenSpaceWaitsSummary } from "../engine/waits.ts";
import type { AvalonBellClient } from "../avalonBellClient.ts";
import type { AvalonClient } from "../avalonClient.ts";
import { avalonHomeParts } from "../avalonHome.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonReread } from "./avalonHookApp.ts";

const NOTHING_ASKED = Atom.make(null);
const NOBODY: ReadonlySet<never> = new Set();

interface AvalonFresh {
  readonly looking: boolean;
  readonly seqs: ReadonlySet<number>;
}

/** What to mark as new: all that was unread since they began to look. The same object if unmoved. */
export function avalonFreshNews(
  held: AvalonFresh,
  looking: boolean,
  unread: ReadonlyArray<number>,
): AvalonFresh {
  const kept = held.looking && !looking ? NOBODY : held.seqs;
  if (looking === held.looking && unread.every((seq) => kept.has(seq))) return held;
  return { looking, seqs: new Set([...kept, ...unread]) };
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
    readonly read: (upTo: number) => void;
  },
) {
  const [pages, setPages] = useState(1);
  const [held, setHeld] = useState<AvalonFresh>({ looking: input.looking, seqs: NOBODY });
  const [open, setOpen] = useState<ReadonlySet<string>>(NOBODY);
  const shown = useAtomValue(client.shown(target, pages));
  const retry = useAtomRefresh(
    target === null || shown.last === null
      ? NOTHING_ASKED
      : client.page({ environmentId: target.environmentId, input: shown.last }),
  );
  const unread = (shown.items ?? []).filter((item) => item.unread).map((item) => item.seq);
  const fresh = avalonFreshNews(held, input.looking, unread);
  if (fresh !== held) setHeld(fresh);
  const upTo = unread.length === 0 || !input.looking ? null : (shown.items?.[0]?.seq ?? null);
  const markRead = useEffectEvent(input.read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the host what this page put before the person, also what comes in while they look
  useEffect(() => {
    if (upTo !== null) markRead(upTo);
  }, [upTo]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a phone's tab stays mounted once left, so leaving it is only heard of here
  useEffect(() => () => setHeld((last) => ({ ...last, seqs: NOBODY })), []);
  const { asked, told } = avalonAskedNews(input.waits.asked, shown.items ?? []);
  return {
    ...avalonHomeParts(input.waits.items, open, told, input.waits.bySpace),
    asked,
    end: shown.end,
    isFresh: (seq: number) => fresh.seqs.has(seq),
    /** Shows a fold's rows too. */
    unfold: (key: string) => setOpen(new Set([...open, key])),
    /** Reads the next page, or the one that failed again. */
    more: shown.end === "failed" ? retry : () => setPages(pages + 1),
  };
}
