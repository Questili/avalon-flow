import { makeAvalonBarOrder } from "@t3tools/client-runtime/avalon/engine/barOrder";
import { makeAvalonEngineHooks } from "@t3tools/client-runtime/avalon/engine/hooks";

import { avalonHookApp } from "../avalonHookApp";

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
