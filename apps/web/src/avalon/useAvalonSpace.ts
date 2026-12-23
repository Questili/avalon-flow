import { makeAvalonSpaceHooks } from "@t3tools/client-runtime/avalon/react/avalonSpaceHooks";

import { avalonHookApp } from "./avalonHookApp";

export const {
  useAvalonSpaceOptions,
  useAvalonSpaceDirectory,
  useAvalonSpaces,
  useAvalonProspectsShown,
  useAvalonProspectsHome,
  useAvalonSpace,
  useAvalonSpaceSend,
} = makeAvalonSpaceHooks(avalonHookApp);
