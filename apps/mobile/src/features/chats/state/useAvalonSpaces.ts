import { makeAvalonSpaceHooks } from "@t3tools/client-runtime/avalon/react/avalonSpaceHooks";

import { avalonHookApp } from "./avalonHookApp";

export const {
  useAvalonProspectsHome,
  useAvalonProspectsShown,
  useAvalonSpaceOptions,
  useAvalonSpaceDirectory,
  useAvalonSpaces,
  useAvalonSpace,
  useAvalonSpaceSend,
} = makeAvalonSpaceHooks(avalonHookApp);
