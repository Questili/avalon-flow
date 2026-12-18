import { makeKinAttentionHooks } from "@t3tools/client-runtime/kin/react/kinAttentionHooks";

import { kinClient } from "./kinClient";
import { kinHookApp } from "./kinHookApp";
import { useKinMoneyLive } from "./useKinMoneyLive";
import { useKinOpenChat } from "./useKinOpenChat";

export const {
  useKinAttention,
  useKinAttentionRead,
  useKinOpen,
  useKinOpenRead,
  useKinInboxShown,
  useKinTasksNeedsYou,
  useKinAttentionHandle,
  useKinAskAbout,
  useKinGoals,
} = makeKinAttentionHooks(kinHookApp, {
  useKinOpenChat,
  useKinMoneyLive,
  kinWorkLiveAtom: ({ environmentId, orgId }) =>
    kinClient.workLive({ environmentId, input: { orgId } }),
});
