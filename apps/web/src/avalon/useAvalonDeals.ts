import { makeAvalonDealsHooks } from "@t3tools/client-runtime/avalon/react/avalonDealsHooks";

import { avalonHookApp } from "./avalonHookApp";

export const {
  useAvalonDeals,
  useAvalonDealPage,
  useAvalonDealStages,
  useAvalonDealSend,
  useAvalonDealQuietDaysSet,
  useAvalonDealStagesSet,
} = makeAvalonDealsHooks(avalonHookApp);
