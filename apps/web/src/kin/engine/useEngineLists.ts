import type { KinEngineListBlock, KinEnginePageView } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import { useDebouncedValue } from "../../state/queries";
import type { EngineAsk, EngineHost } from "./engineHost";

interface Held {
  readonly key: string;
  readonly block: KinEngineListBlock | null;
}
export interface EngineListState {
  readonly block: KinEngineListBlock;
  readonly ask: EngineAsk;
  readonly narrowed: boolean;
  readonly busy: boolean;
  readonly failed: boolean;
  readonly narrow: (ask: EngineAsk) => void;
  readonly more: () => void;
  readonly retry: () => void;
}

const NONE: EngineAsk = {};
/** How many more pages one refresh reads again before it lets the rest wait for "Show more". */
const PAGES_MOST = 10;

/**
 * The page's lists as this reader narrowed them. The host filters, sorts, groups and pages; the
 * page's own answer shows until a narrower one comes, and a change on the page reads it again.
 */
export function useEngineLists(host: EngineHost, page: KinEnginePageView, typed: string) {
  const [asks, setAsks] = useState<Readonly<Record<string, EngineAsk>>>({});
  const [held, setHeld] = useState<Readonly<Record<string, Held>>>({});
  const [wants, setWants] = useState<Readonly<Record<string, number>>>({});
  const [attempt, setAttempt] = useState(0);
  const search = useDebouncedValue(typed.trim(), 250);
  const reading = useRef(new Map<string, string>());
  const lists = page.blocks.filter((one) => one._tag === "list");
  const askOf = (id: string): EngineAsk => {
    const ask = asks[id] ?? NONE;
    return search === "" ? ask : { ...ask, search };
  };
  const keyOf = (id: string) => JSON.stringify([page.seq, attempt, askOf(id), wants[id] ?? 0]);
  const isOwn = (id: string) => Object.keys(askOf(id)).length === 0 && (wants[id] ?? 0) === 0;

  const read = async (id: string, key: string) => {
    reading.current.set(id, key);
    const ask = askOf(id);
    let block = await host.list(id, ask);
    for (let at = 0; at < PAGES_MOST && block !== null; at++) {
      if (block.rows.length >= (wants[id] ?? 0) || block.next === undefined) break;
      const next: KinEngineListBlock | null = await host.list(id, { ...ask, cursor: block.next });
      if (next === null) break;
      const seen = new Set(block.rows.map((row) => row.id));
      block = { ...next, rows: [...block.rows, ...next.rows.filter((row) => !seen.has(row.id))] };
    }
    // A newer question was asked meanwhile: its own answer is on the way.
    if (reading.current.get(id) === key) setHeld((prev) => ({ ...prev, [id]: { key, block } }));
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads a narrowed list from the host when the reader's choice or the page under it changes
  useEffect(() => {
    for (const { id } of lists) {
      const key = keyOf(id);
      if (isOwn(id)) reading.current.delete(id);
      else if (reading.current.get(id) !== key) void read(id, key);
    }
  });

  return {
    search,
    of: (own: KinEngineListBlock): EngineListState => {
      const { id } = own;
      const mine = isOwn(id) ? undefined : held[id];
      const busy = !isOwn(id) && mine?.key !== keyOf(id);
      const block = mine?.block ?? own;
      const { search: _search, ...chosen } = askOf(id);
      return {
        block,
        ask: chosen,
        narrowed: search !== "" || (chosen.filters?.length ?? 0) > 0,
        busy,
        failed: !busy && mine !== undefined && mine.block === null,
        narrow: (ask) => {
          setAsks((prev) => ({ ...prev, [id]: ask }));
          setWants((prev) => ({ ...prev, [id]: 0 }));
        },
        more: () => setWants((prev) => ({ ...prev, [id]: block.rows.length + 1 })),
        retry: () => setAttempt((n) => n + 1),
      };
    },
  };
}
