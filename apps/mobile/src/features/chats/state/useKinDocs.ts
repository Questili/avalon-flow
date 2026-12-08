import { makeKinDocsHooks } from "@t3tools/client-runtime/kin/react/kinDocsHooks";

import { kinHookApp } from "./kinHookApp";
import { useKinOpenChat } from "./useKinOpenChat";
import { kinFiles } from "./useKinFiles";
import { useKinPagedList } from "./useKinWork";

export const {
  useKinDocLabelAction,
  useKinWhatWeSell,
  useKinWhatWeSellAnswer,
  useKinWhatWeSellStart,
  useKinDoc,
  useKinDocHistory,
  useKinSearch,
} = makeKinDocsHooks(kinHookApp, { useKinOpenChat, useKinPagedList, files: kinFiles });
