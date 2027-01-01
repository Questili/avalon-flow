import { makeAvalonEngineSyncHooks } from "@t3tools/client-runtime/avalon/engine/syncHooks";

import { avalonHookApp } from "../avalonHookApp";
import { avalonEngineHooks } from "./avalonEngineHooks";

export const { useAvalonSources, useAvalonSyncs } = makeAvalonEngineSyncHooks(
  avalonHookApp,
  avalonEngineHooks,
);
