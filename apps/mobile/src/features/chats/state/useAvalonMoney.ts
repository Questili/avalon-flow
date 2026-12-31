import { useAtomValue } from "@effect/atom-react";
import { makeAvalonCompanyHooks } from "@t3tools/client-runtime/avalon/react/avalonCompanyHooks";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { useMessages } from "gt-react-native";

import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { avalonCompanyExportSave, avalonCompanyExportShare } from "./avalonCompanyExport";
import { avalonHookApp } from "./avalonHookApp";
import { useAvalonOpenChat } from "./useAvalonOpenChat";

export const {
  useAvalonCompanyProfile,
  useAvalonCompanyFile,
  useAvalonCompanyHistory,
  useAvalonCompanyUndo,
  useAvalonCompanySave,
  useAvalonBillSenders,
  useAvalonHomeCurrency,
  useAvalonCountryNeeded,
  useAvalonCountryFirst,
  useAvalonCompanyCountry,
  useAvalonClosedDays,
} = makeAvalonCompanyHooks(avalonHookApp, { useAvalonOpenChat });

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
