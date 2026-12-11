import { makeKinMoneyHooks } from "@t3tools/client-runtime/kin/react/kinMoneyHooks";

import { kinHookApp } from "./kinHookApp";
import { useNowMinuteMs } from "./useKinClock";
import { useKinMoneyLive } from "./useKinMoneyLive";
import { useKinOpenChat } from "./useKinOpenChat";
import { kinWorkChoicesAtom, kinWorkLiveAtom, type KinWorkTarget } from "./useKinWork";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";

import { kinClient } from "./kinClient";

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
  useKinInlinePay,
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
  // Only a real company is read: a stand-in id fails the connection's own checks.
  const lists = useAtomValue(
    target === null || hasMoney
      ? noListsRead
      : kinClient.workLists({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
  );
  return target !== null && (hasMoney || AsyncResult.isSuccess(lists));
}

const noListsRead = Atom.make(AsyncResult.initial<never, never>());
