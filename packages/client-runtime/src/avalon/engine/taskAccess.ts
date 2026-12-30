import type {
  AvalonEngineCommand,
  AvalonEnginePeople,
  AvalonEngineRoleChange,
} from "@t3tools/contracts/avalonEngine";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useRef, useState } from "react";

import type { AvalonListOutcome } from "../avalonLists.ts";
import type { AvalonEngineAnswer } from "./act.ts";
import { avalonAccessOffer, avalonTaskAssignee, type AvalonAccessOffer } from "./rolePeople.ts";

/** A form that has saved waits no longer than this to know whether somebody has to be let in. */
const LOOK_MOST_MS = 3_000;
const orNull = <A>(wait: Promise<A>) =>
  new Promise<A | null>((resolve) => {
    const cancel = scheduleAvalonBounded({ delayMs: LOOK_MOST_MS, maxRuns: 1 }, () =>
      resolve(null),
    );
    void wait.then((value) => {
      cancel();
      resolve(value);
    });
  });

export interface AvalonTaskAccessCalls {
  /** An owner, on a device that may give roles. For anyone else nothing is read or asked. */
  readonly may: boolean;
  /** Who can open Tasks now. */
  readonly people: () => Promise<AvalonListOutcome<AvalonEnginePeople>>;
  readonly setRoles: (
    read: AvalonAccessOffer["read"],
    changes: ReadonlyArray<AvalonEngineRoleChange>,
  ) => Promise<AvalonListOutcome<unknown>>;
}

/**
 * Letting in whoever an owner just gave a task to and who can't open Tasks yet. Only a tap gives
 * anything, and when it can't be read who may open it, nobody is asked.
 */
export function useAvalonTaskAccess(calls: AvalonTaskAccessCalls | undefined, me: string | null) {
  // Several tasks can be added before a form closes, each given to someone else.
  const [offers, setOffers] = useState<ReadonlyArray<AvalonAccessOffer>>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ readonly go: () => void } | null>(null);
  /** Known at once, by a form that closes before it is drawn again. */
  const asks = useRef(false);
  const offer = offers[0] ?? null;

  const read = async (person: string) => {
    const people = calls === undefined ? null : await orNull(calls.people());
    return people?.ok === true ? avalonAccessOffer(people.value, person) : null;
  };
  const look = async (commands: ReadonlyArray<AvalonEngineCommand>) => {
    const person = calls?.may === true ? avalonTaskAssignee(commands) : null;
    return person === null || person === me ? null : read(person);
  };
  const ask = (next: AvalonAccessOffer | null) => {
    if (next === null) return;
    asks.current = true;
    setOffers((held) => [...held.filter((one) => one.person.id !== next.person.id), next]);
  };
  return {
    offer,
    busy,
    problem,
    /** A form is done, and stays away until everyone it gave a task to has been asked about. */
    leaving: leaving !== null,
    /** Asks after a save that nothing waits for. */
    saved: async (answer: AvalonEngineAnswer, commands: ReadonlyArray<AvalonEngineCommand>) => {
      if (answer._tag === "done") ask(await look(commands));
    },
    /** Saves, looking at the same time, so a form with nobody to let in closes without a wait. */
    save: async (
      commands: ReadonlyArray<AvalonEngineCommand>,
      send: () => Promise<AvalonEngineAnswer>,
    ) => {
      const looking = look(commands);
      const answer = await send();
      if (answer._tag === "done") ask(await looking);
      return answer;
    },
    /** Leaves a form: at once, or when the last question is answered. */
    leave: (go: () => void) => {
      if (asks.current) setLeaving({ go });
      else go();
    },
    give: async () => {
      if (offer === null || calls === undefined) return false;
      setBusy(true);
      setProblem(null);
      const done = await calls.setRoles(offer.read, offer.changes);
      if (!done.ok) {
        setProblem(done.problem);
        // Refused when the role has changed since: the next try is about what it gives now.
        const now = await read(offer.person.id);
        if (now !== null)
          setOffers((held) => held.map((one) => (one.person.id === now.person.id ? now : one)));
      }
      setBusy(false);
      return done.ok;
    },
    /** Answered, either way: on to the next one. */
    close: () => {
      setProblem(null);
      setOffers(offers.slice(1));
      if (offers.length > 1) return;
      asks.current = false;
      setLeaving(null);
      leaving?.go();
    },
  };
}
