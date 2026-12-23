import { makeKinBillsHooks } from "@t3tools/client-runtime/kin/react/kinBillsHooks";

import { kinHookApp } from "./kinHookApp";
import { useKinPagedList } from "./useKinWork";

export const {
  useKinBillBatchesList,
  useKinBillBatch,
  useKinBillActions,
  useKinBillFix,
  useKinBillCardKeep,
  useKinBillReader,
  useKinCanScanBills,
} = makeKinBillsHooks(kinHookApp, { useKinPagedList });
