import { makeAvalonMoneyHooks } from "@t3tools/client-runtime/avalon/react/avalonMoneyHooks";

import { avalonHookApp } from "./avalonHookApp";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonMoneyLive } from "./useAvalonMoneyLive";
import { useAvalonOpenChat } from "./useAvalonOpenChat";
import { avalonWorkChoicesAtom, avalonWorkLiveAtom } from "./useAvalonWork";

export { useAvalonListsReach } from "./useAvalonNavLists";

export {
  avalonListsOf,
  type AvalonListsHandle,
  type AvalonPreviewFile,
} from "@t3tools/client-runtime/avalon/react/avalonMoneyHooks";

export const {
  useAvalonKeepSuggestion,
  useAvalonLists,
  useAvalonMoneySummary,
  useAvalonListContext,
  useAvalonListEntries,
  useAvalonSubscriptions,
  useAvalonDates,
  useAvalonCalendar,
  useAvalonEntryChanges,
  useAvalonPaymentOwed,
  useAvalonInlinePay,
  useAvalonWorkFiles,
  useAvalonListChanges,
  useAvalonListNew,
  useAvalonAskAgent,
  useAvalonCompanyProfile,
  useAvalonBankSenders,
  useAvalonBillSenders,
  useAvalonRates,
  useAvalonHomeCurrency,
  useAvalonCountryNeeded,
  useAvalonCompanyCountry,
  useAvalonReceipts,
  useAvalonRecipes,
  useAvalonMoneyActions,
} = makeAvalonMoneyHooks(avalonHookApp, {
  useNowMinuteMs,
  useAvalonOpenChat,
  useAvalonMoneyLive,
  avalonWorkLiveAtom,
  avalonWorkChoicesAtom,
});
