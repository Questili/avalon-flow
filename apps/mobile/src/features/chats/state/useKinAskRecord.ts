import { useAtomValue } from "@effect/atom-react";
import {
  kinAskAgents,
  kinAskRecordDraft,
  type KinAskAgent,
} from "@t3tools/client-runtime/kin/kinAskRecord";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";

import type { AppBarMenuItem } from "../../../components/ui/AppBar";
import * as Dialog from "../../../components/ui/Dialog";
import { kinClient } from "./kinClient";
import { useKinOpenAgentChat, useKinOpenChat } from "./useKinOpenChat";
import type { KinWorkTarget } from "./useKinWork";

/** Opens a separate direct chat with the record named in the composer, never sent on the pick. */
export function useKinAskRecord(
  { environmentId, orgId }: KinWorkTarget,
  record: { readonly key: string; readonly title: string; readonly task?: true } | null,
) {
  const gt = useGT();
  const openChat = useKinOpenChat();
  const openAgentChat = useKinOpenAgentChat();
  const result = useAtomValue(kinClient.leads({ environmentId, input: { orgId } }));
  const agents = record === null ? [] : kinAskAgents(Option.getOrNull(AsyncResult.value(result)));
  const open = async (agent: KinAskAgent) => {
    if (record === null) return;
    const draft = record.task ? record : kinAskRecordDraft(record);
    if (agent.chatId !== null) return openChat(environmentId, orgId, agent.chatId, draft);
    const problem = await openAgentChat(environmentId, orgId, agent.agentId, draft);
    if (problem !== null) Dialog.alert(problem);
  };
  const [first] = agents;
  const menu: AppBarMenuItem[] = [];
  if (first !== undefined) {
    menu.push(
      agents.length === 1
        ? {
            id: "message-agent",
            title: gt`Message ${{ name: first.name }} directly`,
            onPress: () => void open(first),
          }
        : {
            id: "message-agent",
            title: gt`Message an agent directly`,
            items: agents.map((agent) => ({
              id: `message-${agent.agentId}`,
              title: agent.name,
              onPress: () => void open(agent),
            })),
          },
    );
  }
  return { agents, open, menu };
}
