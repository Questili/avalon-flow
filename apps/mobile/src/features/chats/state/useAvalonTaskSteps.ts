import { makeAvalonTaskStepsHooks } from "@t3tools/client-runtime/avalon/react/avalonTaskStepsHooks";

import { avalonHookApp } from "./avalonHookApp";

export const { useAvalonTaskSteps } = makeAvalonTaskStepsHooks(avalonHookApp);
