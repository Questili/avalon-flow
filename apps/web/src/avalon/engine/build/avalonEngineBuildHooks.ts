import { makeAvalonEngineBuildHooks } from "@t3tools/client-runtime/avalon/engine/buildClient";

import { avalonHookApp } from "../../avalonHookApp";

export const avalonEngineBuildHooks = makeAvalonEngineBuildHooks(avalonHookApp);
export const {
  useAvalonEngineStarters,
  useAvalonEngineStarterPage,
  useAvalonEngineStarterUse,
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftTryPage,
  useAvalonEngineDraftTryList,
  useAvalonEngineDraftTryOptions,
  useAvalonEngineDraftTryReset,
  useAvalonEngineDraftTryAct,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
} = avalonEngineBuildHooks;
