import { makeKinMoneyHooks } from "@t3tools/client-runtime/kin/react/kinMoneyHooks";

import { kinHookApp } from "./kinHookApp";
import { useNowMinuteMs } from "./useKinClock";
import { useKinMoneyLive } from "./useKinMoneyLive";
import { useKinOpenChat } from "./useKinOpenChat";
import { kinWorkChoicesAtom, kinWorkLiveAtom, type KinWorkTarget } from "./useKinWork";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";

const NO_TARGET = { environmentId: "" as EnvironmentId, orgId: "" as KinOrgId };

export {
  kinListsOf,
  type KinListsHandle,
  type KinPreviewFile,
} from "@t3tools/client-runtime/kin/react/kinMoneyHooks";

export const {
  useKinKeepSuggestion,
  useKinLists,
  useKinMoneySummary,
  useKinListContext,
  useKinListEntries,
  useKinSubscriptions,
  useKinDates,
  useKinCalendar,
  useKinEntryChanges,
  useKinWorkFiles,
  useKinListChanges,
  useKinListNew,
  useKinAskAgent,
  useKinCompanyProfile,
  useKinBankSenders,
  useKinBillSenders,
  useKinRates,
  useKinHomeCurrency,
  useKinCountryNeeded,
  useKinCompanyCountry,
  useKinReceipts,
  useKinRecipes,
  useKinMoneyActions,
} = makeKinMoneyHooks(kinHookApp, {
  useNowMinuteMs,
  useKinOpenChat,
  useKinMoneyLive,
  kinWorkLiveAtom,
  kinWorkChoicesAtom,
});

/**
 * Whether Lists is this person's: with Money every list is, and without it only the lists the
 * company shares with the team, so their read decides. The nav and the palette ask the same.
 */
export function useKinListsReach(target: KinWorkTarget | null, hasMoney: boolean) {
  const lists = useKinLists(target ?? NO_TARGET, {
    enabled: target !== null && !hasMoney,
  });
  return target !== null && (hasMoney || lists.state._tag === "ready");
}
