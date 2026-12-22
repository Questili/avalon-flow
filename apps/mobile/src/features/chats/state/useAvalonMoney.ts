import { useAtomValue } from "@effect/atom-react";
import { makeAvalonMoneyHooks } from "@t3tools/client-runtime/avalon/react/avalonMoneyHooks";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { useMessages } from "gt-react-native";

import { useNowMinuteMs } from "../../../lib/clock";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { avalonCompanyExportSave, avalonCompanyExportShare } from "./avalonCompanyExport";
import { avalonHookApp } from "./avalonHookApp";
import { useAvalonMoneyLive } from "./useAvalonMoneyLive";
import { useAvalonOpenChat } from "./useAvalonOpenChat";
import { avalonWorkChoicesAtom, avalonWorkLiveAtom } from "./useAvalonWork";

export { avalonListsOf } from "@t3tools/client-runtime/avalon/react/avalonMoneyHooks";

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

/**
 * Download everything, for whoever web Settings → Company details offers it to. The zip is saved
 * through the share sheet, as a file from Files is; `signal` ends with the screen.
 */
export function useAvalonCompanyExport({ environmentId, orgId }: AvalonScreenTarget) {
  const m = useMessages();
  const link = useAtomCommand(avalonClient.exportLink, { reportFailure: false });
  return {
    allowed: useAtomValue(avalonClient.exportLink.permissionAtom(environmentId)),
    save: (signal: AbortSignal) =>
      avalonCompanyExportSave({
        ask: () => link({ environmentId, input: { orgId } }),
        save: (one) => avalonCompanyExportShare(environmentId, one, signal),
        resolve: m,
      }),
  };
}
