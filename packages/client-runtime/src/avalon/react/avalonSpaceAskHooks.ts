import { useAtomValue } from "@effect/atom-react";
import { Atom, type AtomRegistry } from "effect/reactivity";
import type { M } from "gt-i18n";
import { useEffect, useState } from "react";

import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonNewSpaceAsk } from "../engine/drafts.ts";

/** What someone wants a Space for, kept while an AI account is signed in to answer it. */
interface AvalonSpaceAsk {
  readonly words: string;
  /** Sent as soon as there is a Chief of staff to read it. */
  readonly waiting: boolean;
}

const askAtom = Atom.family((_key: string) =>
  Atom.make<AvalonSpaceAsk>({ words: "", waiting: false }).pipe(Atom.keepAlive),
);
const atomOf = ({ environmentId, orgId }: AvalonScreenTarget) =>
  askAtom(JSON.stringify([environmentId, orgId]));

/** Sends words to the person's Chief of staff and opens the chat; answers with why it couldn't. */
type Tell = (words: string) => Promise<string | null>;

export function makeAvalonSpaceAskHooks(registry: AtomRegistry.AtomRegistry) {
  /** The words in the box, and sending them. `tell` is null while there is no Chief of staff. */
  function useAvalonSpaceAsk(target: AvalonScreenTarget, tell: Tell | null, m: M) {
    const atom = atomOf(target);
    const { words, waiting } = useAtomValue(atom);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const send = async () => {
      if (tell === null || busy || words.trim() === "") return false;
      setBusy(true);
      setProblem(null);
      registry.set(atom, { words, waiting: false });
      const why = await tell(avalonNewSpaceAsk(m, words));
      setBusy(false);
      setProblem(why);
      if (why === null) registry.set(atom, { words: "", waiting: false });
      return why === null;
    };
    return {
      words,
      waiting,
      busy,
      problem,
      setWords: (next: string) => registry.set(atom, { words: next, waiting: false }),
      /** Keeps them to send once there is someone to read them; false takes that back. */
      wait: (next: boolean) => registry.set(atom, { words, waiting: next }),
      send,
    };
  }

  /** Mounted once, where the first agent is made: what waited for it goes as soon as it is there. */
  function useAvalonSpaceAskSends(target: AvalonScreenTarget, tell: Tell | null, m: M) {
    const { waiting, send } = useAvalonSpaceAsk(target, tell, m);
    const due = waiting && tell !== null;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the kept words when the host's first agent appears, which no tap here announces
    useEffect(() => {
      if (due) void send();
    }, [due]);
    return waiting;
  }

  return { useAvalonSpaceAsk, useAvalonSpaceAskSends };
}
