import { useAtomValue } from "@effect/atom-react";
import { makeKinCompanyHooks } from "@t3tools/client-runtime/kin/react/kinCompanyHooks";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import { useMessages } from "gt-react-native";

import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient } from "./kinClient";
import { kinCompanyExportSave, kinCompanyExportShare } from "./kinCompanyExport";
import { kinHookApp } from "./kinHookApp";
import { useKinOpenChat } from "./useKinOpenChat";

export const {
  useKinCompanyProfile,
  useKinBillSenders,
  useKinHomeCurrency,
  useKinCountryNeeded,
  useKinCountryFirst,
  useKinCompanyCountry,
} = makeKinCompanyHooks(kinHookApp, { useKinOpenChat });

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
