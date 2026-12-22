import { makeKinEngineViewsHooks } from "@t3tools/client-runtime/kin/engine/views";

import { kinHookApp } from "../kinHookApp";

export const { useKinEngineViews } = makeKinEngineViewsHooks(kinHookApp);
