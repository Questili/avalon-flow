import { makeAvalonLiveHooks } from "@t3tools/client-runtime/avalon/react/avalonHookApp";

import { avalonHookApp } from "./avalonHookApp";

export const { useAvalonMoneyLive } = makeAvalonLiveHooks(avalonHookApp);
