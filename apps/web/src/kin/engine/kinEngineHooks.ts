import { makeKinBarOrder } from "@t3tools/client-runtime/kin/engine/barOrder";
import { makeKinEngineHooks } from "@t3tools/client-runtime/kin/engine/hooks";

import { kinHookApp } from "../kinHookApp";

export const kinEngineHooks = makeKinEngineHooks(kinHookApp);
export const {
  kinEngineShownAtom,
  useKinEngineDraft,
  useKinEngineOptions,
  useKinEngineTold,
  useKinEngineUnseen,
} = kinEngineHooks;
export const kinBarOrderAtom = makeKinBarOrder(kinHookApp.kinClient, kinEngineShownAtom);
