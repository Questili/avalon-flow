import { makeAvalonEngineSearchClient } from "@t3tools/client-runtime/avalon/engine/search";
import { makeAvalonEngineSearchHooks } from "@t3tools/client-runtime/avalon/engine/searchHooks";
import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type { AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineQuickAddOption } from "@t3tools/contracts/avalonEngineSearch";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { avalonHookApp } from "../avalonHookApp";
import type { AvalonWorkTarget } from "../useAvalonWork";

const avalonEngineSearchClient = makeAvalonEngineSearchClient(avalonHookApp.runtime);
export const { useAvalonEngineSearch, useAvalonSpaceSearch } =
  makeAvalonEngineSearchHooks(avalonHookApp);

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
