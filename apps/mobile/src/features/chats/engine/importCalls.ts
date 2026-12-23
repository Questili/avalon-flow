import { makeKinEngineImportCalls } from "@t3tools/client-runtime/kin/engine/importing";

import { kinHookApp } from "../state/kinHookApp";

export const { importCalls, useMayImport: useEngineMayImport } =
  makeKinEngineImportCalls(kinHookApp);
