import { makeAvalonAttentionHooks } from "@t3tools/client-runtime/avalon/react/avalonAttentionHooks";

import { avalonHookApp } from "./avalonHookApp";
import { useAvalonMoneyLive } from "./useAvalonMoneyLive";
import { useAvalonOpenChat } from "./useAvalonOpenChat";
import { avalonWorkLiveAtom } from "./useAvalonWork";

export const {
  useAvalonAttention,
  useAvalonOpen,
  useAvalonInboxShown,
  useAvalonTasksNeedsYou,
  useAvalonAttentionHandle,
  useAvalonAskAbout,
  useAvalonGoals,
} = makeAvalonAttentionHooks(avalonHookApp, {
  useAvalonOpenChat,
  useAvalonMoneyLive,
  avalonWorkLiveAtom,
});
