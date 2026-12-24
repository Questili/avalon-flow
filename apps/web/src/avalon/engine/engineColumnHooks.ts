import { makeAvalonEngineColumnHooks } from "@t3tools/client-runtime/avalon/engine/column";

import { avalonHookApp } from "../avalonHookApp";

export const { useAvalonColumn } = makeAvalonEngineColumnHooks(avalonHookApp);
