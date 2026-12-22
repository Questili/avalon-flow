import { makeKinEngineBuildHooks } from "@t3tools/client-runtime/kin/engine/buildClient";

import { kinHookApp } from "../../kinHookApp";

export const kinEngineBuildHooks = makeKinEngineBuildHooks(kinHookApp);
export const {
  useKinEngineStarters,
  useKinEngineStarterPage,
  useKinEngineStarterUse,
  useKinEngineDraftStudio,
  useKinEngineDraftTryPage,
  useKinEngineDraftTryList,
  useKinEngineDraftTryOptions,
  useKinEngineDraftTryReset,
  useKinEngineDraftTryAct,
  useKinEngineDraftWatch,
  useKinEnginePublish,
} = kinEngineBuildHooks;
