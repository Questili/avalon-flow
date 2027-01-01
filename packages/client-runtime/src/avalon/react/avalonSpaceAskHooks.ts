import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { M } from "gt-i18n";
import { useEffect } from "react";

import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonSessionEnds } from "../avalonSessionEnd.ts";
import { avalonNewSpaceAsk } from "../engine/drafts.ts";

/** What someone wants a Space for, kept while an AI account is signed in to answer it. */
interface AvalonSpaceAsk {
  readonly words: string;
  /** Sent as soon as there is a Chief of staff to read it. */
  readonly waiting: boolean;
  readonly busy: boolean;
  /** Why they weren't sent. Held with the words, since what sends them need not be the box. */
  readonly problem: string | null;
}
const NOTHING: AvalonSpaceAsk = { words: "", waiting: false, busy: false, problem: null };

type Asks = ReadonlyMap<EnvironmentId, ReadonlyMap<string, AvalonSpaceAsk>>;

/** Sends words to the person's Chief of staff and opens the chat; answers with why it couldn't. */
type Tell = (words: string) => Promise<string | null>;

/** One per app: whatever is being asked for, by host and company. */
export function makeAvalonSpaceAsks(
  registry: AtomRegistry.AtomRegistry,
  ends: Pick<typeof avalonSessionEnds, "register"> = avalonSessionEnds,
) {
  const asksAtom = Atom.make<Asks>(new Map()).pipe(Atom.keepAlive);
  const read = ({ environmentId, orgId }: AvalonScreenTarget) =>
    registry.get(asksAtom).get(environmentId)?.get(orgId) ?? NOTHING;
  const put = (target: AvalonScreenTarget, change: Partial<AvalonSpaceAsk>) => {
    const asks = registry.get(asksAtom);
    const next = { ...read(target), ...change };
    registry.set(
      asksAtom,
      new Map(asks).set(
        target.environmentId,
        new Map(asks.get(target.environmentId)).set(target.orgId, next),
      ),
    );
  };
  // They are nobody's by name, so the next person here would send them as their own.
  ends.register({
    name: "space ask",
    evict: ({ orgId, reason }) => {
      if (reason === "session_lapsed") return;
      const kept = new Map(registry.get(asksAtom));
      kept.delete(orgId);
      registry.set(asksAtom, kept);
    },
  });
  /** Why it couldn't, with the words kept; null once sent, or while they are already on their way. */
  const send = async (target: AvalonScreenTarget, tell: Tell, m: M) => {
    const { words, busy } = read(target);
    if (busy || words.trim() === "") return null;
    put(target, { busy: true, waiting: false, problem: null });
    const going = read(target);
    const problem = await tell(avalonNewSpaceAsk(m, words));
    // The session ended meanwhile: these went with it, and what is here now is somebody else's.
    if (read(target) !== going) return null;
    put(target, problem === null ? NOTHING : { busy: false, problem });
    return problem;
  };
  return { asksAtom, read, put, send };
}

export function makeAvalonSpaceAskHooks(registry: AtomRegistry.AtomRegistry) {
  const asks = makeAvalonSpaceAsks(registry);

  /** The words in the box, and sending them. `tell` is null while there is no Chief of staff. */
  function useAvalonSpaceAsk(target: AvalonScreenTarget, tell: Tell | null, m: M) {
    const { environmentId, orgId } = target;
    const ask = useAtomValue(asks.asksAtom).get(environmentId)?.get(orgId) ?? NOTHING;
    return {
      ...ask,
      setWords: (words: string) => asks.put(target, { words, waiting: false, problem: null }),
      /** Keeps them to send once there is someone to read them. */
      wait: () => asks.put(target, { waiting: true, problem: null }),
      send: async () => tell !== null && (await asks.send(target, tell, m)) === null,
    };
  }

  /** Whether anything asked on this host waits for an AI account, for where one is signed in. */
  function useAvalonSpaceAskWaits(environmentId: EnvironmentId) {
    const held = useAtomValue(asks.asksAtom).get(environmentId);
    return [...(held?.values() ?? [])].some((ask) => ask.waiting && ask.words.trim() !== "");
  }

  /** Mounted where the first agent is made: what waited for it goes as soon as it is there. */
  function useAvalonSpaceAskSends(
    target: AvalonScreenTarget,
    tell: Tell | null,
    m: M,
    /** Says why it didn't go, where no box beside this does. */
    onFailed?: (problem: string) => void,
  ) {
    const { environmentId, orgId } = target;
    const waiting =
      useAtomValue(asks.asksAtom).get(environmentId)?.get(orgId)?.waiting ?? NOTHING.waiting;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the kept words when the host's first agent appears, which no tap here announces
    useEffect(() => {
      if (!waiting || tell === null) return;
      void asks.send(target, tell, m).then((problem) => {
        if (problem !== null) onFailed?.(problem);
      });
    }, [waiting, tell === null]);
    return waiting;
  }

  return { useAvalonSpaceAsk, useAvalonSpaceAskSends, useAvalonSpaceAskWaits };
}
