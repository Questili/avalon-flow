import { makeAvalonDocsHooks } from "@t3tools/client-runtime/avalon/react/avalonDocsHooks";

import { avalonHookApp } from "./avalonHookApp";
import { useAvalonOpenChat } from "./useAvalonOpenChat";
import { avalonFiles } from "./useAvalonFiles";
import { useAvalonPagedList } from "./useAvalonWork";

export const {
  useAvalonDocLabelAction,
  useAvalonWhatWeSell,
  useAvalonWhatWeSellAnswer,
  useAvalonWhatWeSellStart,
  useAvalonDoc,
  useAvalonDocHistory,
  useAvalonSearch,
} = makeAvalonDocsHooks(avalonHookApp, {
  useAvalonOpenChat,
  useAvalonPagedList,
  files: avalonFiles,
});
