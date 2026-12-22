import { makeKinEngineHooks } from "@t3tools/client-runtime/kin/engine/hooks";

import { kinHookApp } from "../kinHookApp";

export const kinEngineHooks = makeKinEngineHooks(kinHookApp);
export const { kinEngineShownAtom, useKinEngineDraft, useKinEngineOptions } = kinEngineHooks;
