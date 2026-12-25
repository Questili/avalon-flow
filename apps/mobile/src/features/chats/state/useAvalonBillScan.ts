import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";

import { avalonBillScanState } from "./avalonBillScan";
import { avalonClient, retryAvalonAccess } from "./avalonClient";
import { useAvalonBillReader } from "./useAvalonBills";
import { useAvalonGate, useAvalonHostAt } from "./useAvalonHost";
import { useAvalonRetry } from "./useAvalonReconnect";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Asked the same way for Scan bills and for a photo or PDF shared into the app. */
export function useAvalonBillScan(target: AvalonWorkTarget) {
  const { environmentId } = target;
  const gate = useAvalonGate(
    avalonClient.billsAdd.permissionStateAtom(environmentId),
    environmentId,
  );
  const offline = avalonHostLink(useAvalonHostAt(environmentId)) === "offline";
  const { state, refresh } = useAvalonBillReader(target);
  const { retry, reconnecting } = useAvalonRetry(environmentId);
  const scan = avalonBillScanState({ gate, offline, reader: state });
  if (scan._tag !== "failed") return scan;
  return {
    ...scan,
    retrying: scan.retrying || reconnecting,
    retry: () => (scan.read === "access" ? retryAvalonAccess(environmentId) : retry(refresh)),
  };
}
