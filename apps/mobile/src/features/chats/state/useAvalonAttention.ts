import { makeAvalonOpenBadgeHooks } from "@t3tools/client-runtime/avalon/react/avalonOpenBadgeHooks";

import { avalonHookApp } from "./avalonHookApp";

export { selectAvalonOverlaidCounts } from "./avalonOverlaidCounts";
export const { useAvalonOpen, useAvalonOpenState, useAvalonInboxShown } =
  makeAvalonOpenBadgeHooks(avalonHookApp);
