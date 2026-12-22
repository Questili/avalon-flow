import { makeAvalonAttentionHooks } from "@t3tools/client-runtime/avalon/react/avalonAttentionHooks";

import { avalonClient } from "./avalonClient";
import { avalonHookApp } from "./avalonHookApp";
import { useAvalonMoneyLive } from "./useAvalonMoneyLive";
import { useAvalonOpenChat } from "./useAvalonOpenChat";

export const {
  useAvalonAttention,
  useAvalonAttentionRead,
  useAvalonOpen,
  useAvalonOpenRead,
  useAvalonInboxShown,
  useAvalonTasksNeedsYou,
  useAvalonAttentionHandle,
  useAvalonAskAbout,
  useAvalonGoals,
} = makeAvalonAttentionHooks(avalonHookApp, {
  useAvalonOpenChat,
  useAvalonMoneyLive,
  avalonWorkLiveAtom: ({ environmentId, orgId }) =>
    avalonClient.workLive({ environmentId, input: { orgId } }),
});
