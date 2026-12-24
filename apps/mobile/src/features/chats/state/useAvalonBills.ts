import { makeAvalonBillsHooks } from "@t3tools/client-runtime/avalon/react/avalonBillsHooks";

import { avalonHookApp } from "./avalonHookApp";
import { useAvalonPagedList } from "./useAvalonWork";

export const {
  useAvalonBillBatchesList,
  useAvalonBillBatch,
  useAvalonBillActions,
  useAvalonBillFix,
  useAvalonBillCardKeep,
  useAvalonBillReader,
  useAvalonCanScanBills,
} = makeAvalonBillsHooks(avalonHookApp, { useAvalonPagedList });
