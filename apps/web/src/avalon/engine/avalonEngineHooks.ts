import { useAtomValue } from "@effect/atom-react";
import { makeAvalonBarOrder } from "@t3tools/client-runtime/avalon/engine/barOrder";
import { makeAvalonEngineHooks } from "@t3tools/client-runtime/avalon/engine/hooks";

import { avalonHookApp } from "../avalonHookApp";
import { avalonLinkedRecordPlace } from "../avalonPlaces";
import type { AvalonWorkTarget } from "../useAvalonWork";

export const avalonEngineHooks = makeAvalonEngineHooks(avalonHookApp);
export const {
  avalonEngineShownAtom,
  useAvalonEngineDraft,
  useAvalonEngineOptions,
  useAvalonEngineTold,
  useAvalonEngineUnseen,
} = avalonEngineHooks;
export const avalonBarOrderAtom = makeAvalonBarOrder(
  avalonHookApp.avalonClient,
  avalonEngineShownAtom,
);

export function useAvalonRecordLink(target: AvalonWorkTarget) {
  const { spaces } = useAtomValue(avalonEngineShownAtom(target));
  return (key: string, id?: string) => {
    const place = avalonLinkedRecordPlace(spaces, key, id);
    return { ...place, params: { ...target, ...place.params } };
  };
}
