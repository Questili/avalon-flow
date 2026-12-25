import {
  type AvalonAccepted,
  useAvalonAccepted,
} from "@t3tools/client-runtime/avalon/engine/accepted";
import { useEffect, useEffectEvent, useState } from "react";

import { avalonRowsMove } from "../components/avalonRowMotion";
import { avalonSchedule } from "../state/useAvalonWork";
import type { EngineListState } from "./EngineLists";

/** Long enough to see the tick, and for the next tap to find its row where it was. */
const BEAT_MS = 300;
/** A page never stands still longer than this for an answer that doesn't come. */
const MOST_MS = 6_000;
const NO_ROWS: ReadonlyMap<string, AvalonAccepted> = new Map();

/**
 * A page while its reader acts on its rows. What it shows stays as it was from the first tap until a
 * beat after the last one, once all of it is saved and on the page: then it all moves at once.
 */
export function useEngineKept<Shown>(input: {
  /** What is looked at: anything else is shown as it is now. */
  readonly place: string;
  readonly newest: Shown;
  readonly seq: number;
  readonly lists: ReadonlyArray<EngineListState>;
}) {
  const { newest, place } = input;
  const [kept, setKept] = useState<{
    readonly place: string;
    readonly shown: Shown;
    readonly beaten: boolean;
  } | null>(null);
  const [taps, setTaps] = useState(0);
  const keeps = kept !== null && kept.place === place;
  const { answered, clear, landed, of, rows, start } = useAvalonAccepted(
    input.seq,
    input.lists,
    keeps,
  );
  if (kept !== null && kept.place !== place) {
    setKept(null);
    clear();
  }
  const release = useEffectEvent(() => {
    if (kept === null) return;
    avalonRowsMove();
    for (const list of input.lists) list.showNew();
    clear();
    setKept(null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- times the beat after the last tap, and gives up on an answer that doesn't come
  useEffect(() => {
    if (taps === 0) return;
    const beat = avalonSchedule(() => setKept((one) => one && { ...one, beaten: true }), BEAT_MS);
    const most = avalonSchedule(release, MOST_MS);
    return () => {
      beat();
      most();
    };
  }, [taps]);
  const ready = kept?.beaten === true && landed;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native rows have to be told which of them leave a frame before they do
  useEffect(() => {
    if (ready) return avalonSchedule(release, 0);
  }, [ready]);
  return {
    shown: keeps ? kept.shown : newest,
    keeps,
    rows: keeps ? rows : NO_ROWS,
    of: (id: string) => (keeps ? of(id) : undefined),
    start: (id: string, on: boolean | null) => {
      start(id, on);
      setTaps((count) => count + 1);
      setKept((one) => ({
        place,
        shown: one?.place === place ? one.shown : newest,
        beaten: false,
      }));
    },
    answered: (...said: Parameters<typeof answered>) => {
      avalonRowsMove();
      answered(...said);
    },
  };
}
