import { makeAvalonEngineGovernHooks } from "@t3tools/client-runtime/avalon/engine/governHooks";

import { avalonHookApp } from "../avalonHookApp";
import { avalonEngineHooks } from "./avalonEngineHooks";

export const {
  useAvalonEnginePeople,
  useAvalonEnginePersonSpaces,
  useAvalonEngineVersions,
  useAvalonSpaceLooks,
  useAvalonEngineNotes,
  useAvalonEngineArchive,
  useAvalonEngineFeeds,
  useAvalonEnginePlace,
  useAvalonEngineAutomations,
} = makeAvalonEngineGovernHooks(avalonHookApp, avalonEngineHooks);
