import { makeKinEngineGovernHooks } from "@t3tools/client-runtime/kin/engine/governHooks";

import { kinHookApp } from "../kinHookApp";
import { kinEngineHooks } from "./kinEngineHooks";

export const {
  useKinEnginePeople,
  useKinEngineVersions,
  useKinEngineNotes,
  useKinEngineArchive,
  useKinEngineFeeds,
  useKinEnginePlace,
  useKinEngineAutomations,
} = makeKinEngineGovernHooks(kinHookApp, kinEngineHooks);
