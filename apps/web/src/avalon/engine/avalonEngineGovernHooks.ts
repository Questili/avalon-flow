import { makeAvalonEngineGovernHooks } from "@t3tools/client-runtime/avalon/engine/governHooks";

import { avalonHookApp } from "../avalonHookApp";
import { avalonEngineHooks } from "./avalonEngineHooks";
import { mayShowAgain } from "./mayShowAgain";

export const {
  useAvalonAskToOpen,
  useAvalonTaskAccessCalls,
  useAvalonEnginePeople,
  useAvalonEnginePersonSpaces,
  useAvalonEngineRestore,
  useAvalonEngineVersions,
  useAvalonEngineNewer,
  useAvalonSpaceLooks,
  useAvalonEngineNotes,
  useAvalonEngineArchive,
  useAvalonEngineFeeds,
  useAvalonEnginePlace,
  useAvalonEngineAutomations,
} = makeAvalonEngineGovernHooks(avalonHookApp, { ...avalonEngineHooks, mayShow: mayShowAgain });
