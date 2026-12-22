import { makeAvalonShellHooks } from "@t3tools/client-runtime/avalon/react/avalonShellHooks";

import { avalonHookApp } from "./avalonHookApp";

export const {
  useAvalonShell,
  useAvalonSectionOn,
  useAvalonSectionNamed,
  useAvalonSectionWords,
  useAvalonSectionCanSet,
  useAvalonSectionSet,
} = makeAvalonShellHooks(avalonHookApp);
