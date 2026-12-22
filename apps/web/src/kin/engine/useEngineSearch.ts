import {
  KIN_ENGINE_SEARCH_INITIAL,
  createKinEngineSearch,
  makeKinEngineSearchClient,
  type KinEngineSearchState,
} from "@t3tools/client-runtime/kin/engine/search";
import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import type { KinEngineQuickAddOption, KinEngineRow } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { kinHookApp } from "../kinHookApp";
import { kinSchedule, type KinWorkTarget } from "../useKinWork";

export const kinEngineSearchClient = makeKinEngineSearchClient(kinHookApp.runtime);

export interface KinEngineQuickAddRequest {
  readonly target: KinWorkTarget;
  readonly option: KinEngineQuickAddOption;
  readonly about: KinEngineRow | undefined;
}

export const kinEngineQuickAddAtom = Atom.make<KinEngineQuickAddRequest | null>(null).pipe(
  Atom.withLabel("kin:engine:quick-add"),
);

export const openKinEngineQuickAdd = (request: KinEngineQuickAddRequest) => {
  appAtomRegistry.set(kinEngineQuickAddAtom, request);
};

export const closeKinEngineQuickAdd = () => {
  appAtomRegistry.set(kinEngineQuickAddAtom, null);
};

/** Debounced search over every Space this viewer can open. */
export function useKinEngineSearch(
  target: KinWorkTarget | null,
  text: string,
  includeDone: boolean,
  limit?: number,
) {
  const [state, setState] = useState<KinEngineSearchState>(() => ({
    ...KIN_ENGINE_SEARCH_INITIAL,
    includeDone,
  }));
  const environmentId = target?.environmentId ?? null;
  const orgId = target?.orgId ?? null;
  const [held, setHeld] = useState<{
    readonly at: string | null;
    readonly search: ReturnType<typeof createKinEngineSearch> | null;
  }>({ at: null, search: null });
  const at =
    environmentId === null || orgId === null ? null : `${environmentId}:${orgId}:${limit ?? ""}`;
  if (held.at !== at) {
    setHeld({
      at,
      search:
        environmentId === null || orgId === null
          ? null
          : createKinEngineSearch({
              onChange: setState,
              schedule: kinSchedule,
              initialIncludeDone: includeDone,
              ...(limit === undefined ? {} : { limit }),
              read: ({ text: asked, includeDone: done, limit: max }) =>
                runKinCommand(appAtomRegistry, kinEngineSearchClient.engineSearch, {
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
  readonly options: ReadonlyArray<KinEngineQuickAddOption>;
  readonly about: KinEngineRow | undefined;
} = { key: "", options: [], about: undefined };

/** Addable kinds across all unpaused Spaces, filled in from the current page and record. */
export function useKinEngineQuickAddOptions(
  target: KinWorkTarget | null,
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
    void runKinCommand(appAtomRegistry, kinEngineSearchClient.engineQuickAdd, {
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
        if (!kinFailure(result, "").retry) setData(NOTHING_TO_ADD);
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
