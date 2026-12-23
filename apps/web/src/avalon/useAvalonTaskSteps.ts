import { makeAvalonTaskStepsHooks } from "@t3tools/client-runtime/avalon/react/avalonTaskStepsHooks";

import { avalonHookApp } from "./avalonHookApp";

export type { AvalonTaskStepStatus } from "@t3tools/client-runtime/avalon/avalonTaskSteps";

export const { useAvalonTaskSteps } = makeAvalonTaskStepsHooks(avalonHookApp);
