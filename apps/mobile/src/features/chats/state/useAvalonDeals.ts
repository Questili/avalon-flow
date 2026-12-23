import { useAtomValue } from "@effect/atom-react";
import { avalonAccessKnownAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  avalonDealsStartFilter,
  type AvalonDealsFilter,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { makeAvalonDealsHooks } from "@t3tools/client-runtime/avalon/react/avalonDealsHooks";
import type { EnvironmentId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { avalonHookApp } from "./avalonHookApp";

export const {
  useAvalonDeals,
  useAvalonDealPage,
  useAvalonDealStages,
  useAvalonDealSend,
  useAvalonDealQuietDaysSet,
  useAvalonDealStagesSet,
} = makeAvalonDealsHooks(avalonHookApp);

/** Where the Deals tab starts; null until the host says whether the viewer is owner level. */
export function useAvalonDealsStart(environmentId: EnvironmentId): AvalonDealsFilter | null {
  return avalonDealsStartFilter(
    useAtomValue(avalonAccessKnownAtom(connectionAtomRuntime, environmentId)),
  );
}
