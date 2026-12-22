import { useAtomValue } from "@effect/atom-react";
import { makeKinMoneyHooks } from "@t3tools/client-runtime/kin/react/kinMoneyHooks";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import { useMessages } from "gt-react-native";

import { useNowMinuteMs } from "../../../lib/clock";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient } from "./kinClient";
import { kinCompanyExportSave, kinCompanyExportShare } from "./kinCompanyExport";
import { kinHookApp } from "./kinHookApp";
import { useKinMoneyLive } from "./useKinMoneyLive";
import { useKinOpenChat } from "./useKinOpenChat";
import { kinWorkChoicesAtom, kinWorkLiveAtom } from "./useKinWork";

export { kinListsOf } from "@t3tools/client-runtime/kin/react/kinMoneyHooks";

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
  useKinPaymentOwed,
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
 * Download everything, for whoever web Settings → Company details offers it to. The zip is saved
 * through the share sheet, as a file from Files is; `signal` ends with the screen.
 */
export function useKinCompanyExport({ environmentId, orgId }: KinScreenTarget) {
  const m = useMessages();
  const link = useAtomCommand(kinClient.exportLink, { reportFailure: false });
  return {
    allowed: useAtomValue(kinClient.exportLink.permissionAtom(environmentId)),
    save: (signal: AbortSignal) =>
      kinCompanyExportSave({
        ask: () => link({ environmentId, input: { orgId } }),
        save: (one) => kinCompanyExportShare(environmentId, one, signal),
        resolve: m,
      }),
  };
}
