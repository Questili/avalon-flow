import type { KinListView } from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinEngineListBlock, KinEnginePageView } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  engineAppended,
  engineMerged,
  engineQueryIsPlain,
  type EngineListQuery,
} from "./engineQuery";

export type EngineListRead = (
  block: string,
  query: EngineListQuery,
  cursor?: string,
) => Promise<
  | { readonly ok: true; readonly value: KinEngineListBlock }
  | { readonly ok: false; readonly problem: string }
>;

interface Held {
  readonly query: EngineListQuery;
  /** Null shows the page's own block: nothing was asked for beyond it. */
  readonly block: KinEngineListBlock | null;
  readonly reading: "query" | "more" | null;
  readonly problem: string | null;
}
const PLAIN: Held = { query: {}, block: null, reading: null, problem: null };

/** Each list's own search, filters, sort, view and further rows, over the one page they came with. */
export function useEngineLists(page: KinEnginePageView, read: EngineListRead) {
  const [held, setHeld] = useState<Readonly<Record<string, Held>>>({});
  const [views, setViews] = useState<Readonly<Record<string, KinListView>>>({});
  const asked = useRef(new Map<string, number>());
  const put = (id: string, change: Partial<Held>) =>
    setHeld((all) => ({ ...all, [id]: { ...(all[id] ?? PLAIN), ...change } }));

  const own = (id: string) =>
    page.blocks.find(
      (block): block is KinEngineListBlock => block._tag === "list" && block.id === id,
    );
  const run = async (id: string, query: EngineListQuery, kind: "query" | "more" | "fresh") => {
    const before = held[id] ?? PLAIN;
    const shown = before.block ?? own(id);
    const cursor = kind === "more" ? shown?.next : undefined;
    if (kind === "more" && (cursor === undefined || before.reading !== null)) return;
    const turn = (asked.current.get(id) ?? 0) + 1;
    asked.current.set(id, turn);
    if (kind === "query" && engineQueryIsPlain(query)) {
      put(id, PLAIN);
      return;
    }
    put(id, { query, problem: null, ...(kind === "fresh" ? {} : { reading: kind }) });
    const answer = await read(id, query, cursor);
    // A later question was asked meanwhile: this answer is to one nobody is waiting on.
    if (asked.current.get(id) !== turn) return;
    if (!answer.ok) {
      put(id, { reading: null, ...(kind === "fresh" ? {} : { problem: answer.problem }) });
      return;
    }
    const { value } = answer;
    put(id, {
      reading: null,
      problem: null,
      block:
        shown === undefined || kind === "query"
          ? value
          : kind === "more"
            ? engineAppended(shown, value)
            : engineMerged(shown, value),
    });
  };

  const refreshHeld = useEffectEvent(() => {
    for (const [id, one] of Object.entries(held))
      if (one.block !== null) void run(id, one.query, "fresh");
  });
  const { seq } = page;
  const seen = useRef(seq);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host said records changed, so a list read apart from the page is asked for again
  useEffect(() => {
    if (seen.current === seq) return;
    seen.current = seq;
    refreshHeld();
  }, [seq]);

  const shown: KinEnginePageView = {
    ...page,
    blocks: page.blocks.map((block) =>
      block._tag === "list" ? (held[block.id]?.block ?? block) : block,
    ),
  };
  return {
    page: shown,
    views,
    view: (id: string, view: KinListView) => setViews((all) => ({ ...all, [id]: view })),
    of: (id: string) => held[id] ?? PLAIN,
    ask: (id: string, query: EngineListQuery) => void run(id, query, "query"),
    more: (id: string) => void run(id, (held[id] ?? PLAIN).query, "more"),
    /** One field narrows every list on the page, as it does on every other page. */
    search: (text: string) => {
      for (const block of page.blocks)
        if (block._tag === "list") {
          const { search: _was, ...query } = (held[block.id] ?? PLAIN).query;
          void run(block.id, text === "" ? query : { ...query, search: text }, "query");
        }
    },
  };
}
export type EngineLists = ReturnType<typeof useEngineLists>;
