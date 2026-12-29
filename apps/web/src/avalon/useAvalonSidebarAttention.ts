import { makeAvalonOpenBadgeHooks } from "@t3tools/client-runtime/avalon/react/avalonOpenBadgeHooks";

import { avalonHookApp } from "./avalonHookApp";

export const { useAvalonInboxShown, useAvalonOpenState, useAvalonOpenSpaceWaits } =
  makeAvalonOpenBadgeHooks(avalonHookApp);
