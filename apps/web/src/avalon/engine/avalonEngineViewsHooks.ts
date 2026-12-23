import { makeAvalonEngineViewsHooks } from "@t3tools/client-runtime/avalon/engine/views";

import { avalonHookApp } from "../avalonHookApp";

export const { useAvalonEngineViews } = makeAvalonEngineViewsHooks(avalonHookApp);
