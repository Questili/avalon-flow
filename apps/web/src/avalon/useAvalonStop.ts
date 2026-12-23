import { makeAvalonStopHooks } from "@t3tools/client-runtime/avalon/react/avalonStopHooks";

import { avalonHookApp } from "./avalonHookApp";

export const { useAvalonStop, useAvalonPausedAgents } = makeAvalonStopHooks(avalonHookApp);
