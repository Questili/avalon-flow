import { makeAvalonEngineMany } from "@t3tools/client-runtime/avalon/engine/many";

import { avalonHookApp } from "../avalonHookApp";

export const { manyCalls, stepNow, useMayChangeMany } = makeAvalonEngineMany(avalonHookApp);
