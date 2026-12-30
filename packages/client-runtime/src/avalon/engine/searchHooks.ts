import type { AvalonEngineSearchHit } from "@t3tools/contracts/avalonEngineSearch";
import { useEffect, useEffectEvent, useState } from "react";

import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "../react/avalonHookApp.ts";
import { avalonSchedule } from "../react/avalonPeopleHooks.ts";
import {
  AVALON_ENGINE_SEARCH_INITIAL,
  createAvalonEngineSearch,
  makeAvalonEngineSearchClient,
} from "./search.ts";

/** What one answer may hold: enough that those already in the open list leave room for the others. */
const IN_SPACE = 100;
const NONE: ReadonlyArray<AvalonEngineSearchHit> = [];

/** Search over Spaces on one app's client. Call once per app. */
export function makeAvalonEngineSearchHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const client = makeAvalonEngineSearchClient(app.runtime);

  /** Debounced search over every Space this viewer can open, or over the lists of one. */
  function useAvalonEngineSearch(
    target: AvalonScreenTarget | null,
    text: string,
    options: { readonly limit?: number; readonly space?: string } = {},
  ) {
    const [state, setState] = useState(AVALON_ENGINE_SEARCH_INITIAL);
    const { limit, space } = options;
    const environmentId = target?.environmentId ?? null;
    const orgId = target?.orgId ?? null;
    const [held, setHeld] = useState<{
      readonly at: string | null;
      readonly search: ReturnType<typeof createAvalonEngineSearch> | null;
    }>({ at: null, search: null });
    const at =
      environmentId === null || orgId === null
        ? null
        : `${environmentId}:${orgId}:${limit ?? ""}:${space ?? ""}`;
    if (held.at !== at) {
      setHeld({
        at,
        search:
          environmentId === null || orgId === null
            ? null
            : createAvalonEngineSearch({
                onChange: setState,
                schedule: avalonSchedule,
                ...(limit === undefined ? {} : { limit }),
                read: ({ text: asked, limit: max }) =>
                  runAvalonCommand(app.registry, client.engineSearch, {
                    environmentId,
                    input: {
                      orgId,
                      text: asked,
                      limit: max,
                      ...(space === undefined ? {} : { space }),
                    },
                  }),
              }),
      });
    }
    const { search } = held;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resumes after StrictMode remount and abandons in-flight search on unmount
    useEffect(() => {
      search?.resume();
      return search?.dispose;
    }, [search]);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs typed search words to the debounced host query
    useEffect(() => {
      search?.setText(text);
    }, [search, text]);

    const current =
      search === null || state.answered !== text.trim()
        ? { ...state, hits: text.trim() === "" ? null : state.hits }
        : state;
    return { state: current, retry: () => search?.retry() };
  }

  /**
   * What the words typed over one of a Space's lists find in all of them, unfinished ones first.
   * A record that changes meanwhile is looked for again.
   */
  function useAvalonSpaceSearch(
    target: AvalonScreenTarget | null,
    space: string,
    text: string,
    seq: number,
  ) {
    const { state, retry } = useAvalonEngineSearch(text.trim() === "" ? null : target, text, {
      limit: IN_SPACE,
      space,
    });
    const again = useEffectEvent(() => {
      if (text.trim() !== "") retry();
    });
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host again once the page has seen a newer change
    useEffect(() => again(), [seq]);
    const asked = target !== null && text.trim() !== "";
    const answered = asked && state.answered === text.trim();
    return {
      hits: answered ? (state.hits ?? NONE) : NONE,
      more: answered && state.more,
      waiting: asked && !answered && state.failed === null,
      failed: asked && !answered ? state.failed : null,
      retry,
    };
  }

  return { useAvalonEngineSearch, useAvalonSpaceSearch };
}
