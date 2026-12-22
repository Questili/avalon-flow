import { makeAvalonImportHooks } from "@t3tools/client-runtime/avalon/react/avalonImportHooks";

import { avalonHookApp } from "./avalonHookApp";

export const { useAvalonImportRuns, useAvalonImportSend } = makeAvalonImportHooks(avalonHookApp);
