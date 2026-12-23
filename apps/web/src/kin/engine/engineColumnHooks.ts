import { makeKinEngineColumnHooks } from "@t3tools/client-runtime/kin/engine/column";

import { kinHookApp } from "../kinHookApp";

export const { useKinColumn } = makeKinEngineColumnHooks(kinHookApp);
