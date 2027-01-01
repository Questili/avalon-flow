import { makeAvalonEngineSyncHooks } from "@t3tools/client-runtime/avalon/engine/syncHooks";

import { avalonHookApp } from "../state/avalonHookApp";
import { engineDefinitions } from "./useAvalonEngine";

export const { useAvalonSources, useAvalonSyncs } = makeAvalonEngineSyncHooks(avalonHookApp, {
  engineDefinitions,
});
