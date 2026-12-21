import { useAtomValue } from "@effect/atom-react";
import {
  KIN_ASK_RECORD,
  kinAskAgents,
  kinAskRecordDraft,
  kinAskSpaceRef,
  type KinAskAgent,
} from "@t3tools/client-runtime/kin/kinAskRecord";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";

import type { AppBarMenuItem } from "../../../components/ui/AppBar";
import * as Dialog from "../../../components/ui/Dialog";
import { kinClient } from "./kinClient";
import { useKinOpenAgentChat, useKinOpenChat, type KinOpenChatDraft } from "./useKinOpenChat";
import type { KinWorkTarget } from "./useKinWork";

/** Agents the viewer may ask about `draft`, and the way to their chat with it; none for null. */
function useKinAsk({ environmentId, orgId }: KinWorkTarget, draft: KinOpenChatDraft | null) {
  const openChat = useKinOpenChat();
  const openAgentChat = useKinOpenAgentChat();
  const result = useAtomValue(kinClient.leads({ environmentId, input: { orgId } }));
  const agents = draft === null ? [] : kinAskAgents(Option.getOrNull(AsyncResult.value(result)));
  const open = async (agent: KinAskAgent) => {
    if (draft === null) return;
    if (agent.chatId !== null) return openChat(environmentId, orgId, agent.chatId, draft);
    const problem = await openAgentChat(environmentId, orgId, agent.agentId, draft);
    if (problem !== null) Dialog.alert(problem);
  };
  return { agents, open };
}

/** Opens a separate direct chat with the record named in the composer, never sent on the pick. */
export function useKinAskRecord(
  target: KinWorkTarget,
  record: { readonly key: string; readonly title: string; readonly task?: true } | null,
) {
  const gt = useGT();
  const { agents, open } = useKinAsk(
    target,
    record === null ? null : record.task ? record : kinAskRecordDraft(record),
  );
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

/** A Space's menu item that opens an agent's chat with the Space attached above the composer. */
export function useKinAskSpace(
  target: KinWorkTarget,
  space: { readonly space: string; readonly title: string } | null,
): ReadonlyArray<AppBarMenuItem> {
  const m = useMessages();
  const { agents, open } = useKinAsk(target, space === null ? null : kinAskSpaceRef(space));
  const [first] = agents;
  if (first === undefined) return [];
  const item = { id: "ask-space", title: m(KIN_ASK_RECORD.askSpace) };
  if (agents.length === 1) return [{ ...item, onPress: () => void open(first) }];
  return [
    {
      ...item,
      items: agents.map((agent) => ({
        id: `ask-space-${agent.agentId}`,
        title: agent.name,
        onPress: () => void open(agent),
      })),
    },
  ];
}
