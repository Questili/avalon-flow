import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_ASK_RECORD,
  avalonAskAgents,
  avalonAskRecordRef,
  avalonAskSpaceRef,
  type AvalonAskAgent,
} from "@t3tools/client-runtime/avalon/avalonAskRecord";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";

import type { AppBarMenuItem } from "../../../components/ui/AppBar";
import * as Dialog from "../../../components/ui/Dialog";
import { avalonClient } from "./avalonClient";
import {
  useAvalonOpenAgentChat,
  useAvalonOpenChat,
  type AvalonOpenChatDraft,
} from "./useAvalonOpenChat";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Agents the viewer may ask about `draft`, and the way to their chat with it; none for null. */
function useAvalonAsk(
  { environmentId, orgId }: AvalonWorkTarget,
  draft: AvalonOpenChatDraft | null,
) {
  const openChat = useAvalonOpenChat();
  const openAgentChat = useAvalonOpenAgentChat();
  const result = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const agents = draft === null ? [] : avalonAskAgents(Option.getOrNull(AsyncResult.value(result)));
  const open = async (agent: AvalonAskAgent) => {
    if (draft === null) return;
    if (agent.chatId !== null) return openChat(environmentId, orgId, agent.chatId, draft);
    const problem = await openAgentChat(environmentId, orgId, agent.agentId, draft);
    if (problem !== null) Dialog.alert(problem);
  };
  return { agents, open };
}

/** Opens a separate direct chat with the record named in the composer, never sent on the pick. */
export function useAvalonAskRecord(
  target: AvalonWorkTarget,
  record: { readonly key: string; readonly title: string; readonly task?: true } | null,
) {
  const gt = useGT();
  const { agents, open } = useAvalonAsk(
    target,
    record === null ? null : record.task ? record : avalonAskRecordRef(record),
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
export function useAvalonAskSpace(
  target: AvalonWorkTarget,
  space: { readonly space: string; readonly title: string } | null,
): ReadonlyArray<AppBarMenuItem> {
  const m = useMessages();
  const { agents, open } = useAvalonAsk(target, space === null ? null : avalonAskSpaceRef(space));
  const [first] = agents;
  if (first === undefined) return [];
  const item = { id: "ask-space", title: m(AVALON_ASK_RECORD.askSpace) };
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
