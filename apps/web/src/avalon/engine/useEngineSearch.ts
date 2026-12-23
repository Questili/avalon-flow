import {
  AVALON_ENGINE_SEARCH_INITIAL,
  createAvalonEngineSearch,
  makeAvalonEngineSearchClient,
  type AvalonEngineSearchState,
} from "@t3tools/client-runtime/avalon/engine/search";
import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type { AvalonEngineQuickAddOption, AvalonEngineRow } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { avalonHookApp } from "../avalonHookApp";
import { avalonSchedule, type AvalonWorkTarget } from "../useAvalonWork";

export const avalonEngineSearchClient = makeAvalonEngineSearchClient(avalonHookApp.runtime);

export interface AvalonEngineQuickAddRequest {
  readonly target: AvalonWorkTarget;
  readonly option: AvalonEngineQuickAddOption;
  readonly about: AvalonEngineRow | undefined;
}

export const avalonEngineQuickAddAtom = Atom.make<AvalonEngineQuickAddRequest | null>(null).pipe(
  Atom.withLabel("avalon:engine:quick-add"),
);

export const openAvalonEngineQuickAdd = (request: AvalonEngineQuickAddRequest) => {
  appAtomRegistry.set(avalonEngineQuickAddAtom, request);
};

export const closeAvalonEngineQuickAdd = () => {
  appAtomRegistry.set(avalonEngineQuickAddAtom, null);
};

/** Debounced search over every Space this viewer can open. */
export function useAvalonEngineSearch(
  target: AvalonWorkTarget | null,
  text: string,
  includeDone: boolean,
  limit?: number,
) {
  const [state, setState] = useState<AvalonEngineSearchState>(() => ({
    ...AVALON_ENGINE_SEARCH_INITIAL,
    includeDone,
  }));
  const environmentId = target?.environmentId ?? null;
  const orgId = target?.orgId ?? null;
  const [held, setHeld] = useState<{
    readonly at: string | null;
    readonly search: ReturnType<typeof createAvalonEngineSearch> | null;
  }>({ at: null, search: null });
  const at =
    environmentId === null || orgId === null ? null : `${environmentId}:${orgId}:${limit ?? ""}`;
  if (held.at !== at) {
    setHeld({
      at,
      search:
        environmentId === null || orgId === null
          ? null
          : createAvalonEngineSearch({
              onChange: setState,
              schedule: avalonSchedule,
              initialIncludeDone: includeDone,
              ...(limit === undefined ? {} : { limit }),
              read: ({ text: asked, includeDone: done, limit: max }) =>
                runAvalonCommand(appAtomRegistry, avalonEngineSearchClient.engineSearch, {
                  environmentId,
                  input: { orgId, text: asked, includeDone: done, limit: max },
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs include-done toggle to the host query
  useEffect(() => {
    search?.setIncludeDone(includeDone);
  }, [search, includeDone]);

  const current =
    search === null || state.answered !== text.trim()
      ? { ...state, hits: text.trim() === "" ? null : state.hits }
      : state;
  return { state: current, retry: () => search?.retry() };
}

const NOTHING_TO_ADD: {
  readonly key: string;
  readonly options: ReadonlyArray<AvalonEngineQuickAddOption>;
  readonly about: AvalonEngineRow | undefined;
} = { key: "", options: [], about: undefined };

/** Addable kinds across all unpaused Spaces, filled in from the current page and record. */
export function useAvalonEngineQuickAddOptions(
  target: AvalonWorkTarget | null,
  context: { readonly space?: string; readonly record?: string },
  active: boolean,
) {
  const [data, setData] = useState(NOTHING_TO_ADD);
  const environmentId = target?.environmentId ?? null;
  const orgId = target?.orgId ?? null;
  const space = context.space;
  const record = context.record;
  const requestKey =
    !active || environmentId === null || orgId === null
      ? ""
      : `${environmentId}:${orgId}:${space ?? ""}:${record ?? ""}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches context-aware add forms when the palette opens or page changes
  useEffect(() => {
    if (requestKey === "" || environmentId === null || orgId === null) return;
    let cancelled = false;
    void runAvalonCommand(appAtomRegistry, avalonEngineSearchClient.engineQuickAdd, {
      environmentId,
      input: {
        orgId,
        ...(space === undefined ? {} : { space }),
        ...(record === undefined ? {} : { record }),
      },
    }).then((result) => {
      if (cancelled) return;
      if (!AsyncResult.isSuccess(result)) {
        // Refused: what the page offered before is closed to them now, so it goes.
        if (!avalonFailure(result, "").retry) setData(NOTHING_TO_ADD);
        return;
      }
      setData({ key: requestKey, options: result.value.options, about: result.value.about });
    });
    return () => {
      cancelled = true;
    };
  }, [requestKey, environmentId, orgId, space, record]);

  return data.key === requestKey
    ? { options: data.options, about: data.about }
    : { options: [], about: undefined };
}
