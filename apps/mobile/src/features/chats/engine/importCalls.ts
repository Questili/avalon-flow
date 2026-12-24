import { makeAvalonEngineImportCalls } from "@t3tools/client-runtime/avalon/engine/importing";

import { avalonHookApp } from "../state/avalonHookApp";

export const { importCalls, useMayImport: useEngineMayImport } =
  makeAvalonEngineImportCalls(avalonHookApp);
