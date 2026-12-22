import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_ASK_RECORD,
  avalonAskAgents,
  avalonAskPendingRef,
  avalonAskRecordRef,
  avalonAskSpaceRef,
  type AvalonAskAgent,
  type AvalonAskRecordKind,
} from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  avalonPendingRefAtom,
  avalonPendingRefKey,
} from "@t3tools/client-runtime/avalon/avalonPendingRef";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { ChevronDownIcon, MessageSquareIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { useAvalonOpenAgentChat, useAvalonOpenChat } from "./useAvalonOpenChat";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Agents the viewer may ask about a record, opening their chat with a structured context pill. */
export function useAvalonAskRecord(
  props: AvalonWorkTarget & {
    readonly record: {
      readonly key: string;
      readonly title: string;
      readonly task?: true;
      readonly kind?: AvalonAskRecordKind;
      readonly number?: unknown;
    };
  },
) {
  const { environmentId, orgId } = props;
  const openChat = useAvalonOpenChat();
  const openAgentChat = useAvalonOpenAgentChat();
  const result = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const agents = avalonAskAgents(Option.getOrNull(AsyncResult.value(result)));
  const ask = async (agent: AvalonAskAgent) => {
    const pending = avalonAskPendingRef(
      avalonAskRecordRef({
        ...props.record,
        ...(props.record.task ? { kind: "task" as const } : {}),
      }),
    );
    if (agent.chatId !== null) {
      appAtomRegistry.set(
        avalonPendingRefAtom(avalonPendingRefKey(environmentId, agent.chatId)),
        pending,
      );
      return openChat(environmentId, orgId, agent.chatId);
    }
    const problem = await openAgentChat(
      environmentId,
      orgId,
      agent.agentId,
      undefined,
      (chatId) => {
        appAtomRegistry.set(
          avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)),
          pending,
        );
      },
    );
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };
  return { agents, ask };
}

/** Agents the viewer may ask about a Space, opening their chat with a structured Space context pill. */
export function useAvalonAskSpace(
  props: AvalonWorkTarget & {
    readonly space: {
      readonly space: string;
      readonly page?: string | null;
      readonly title: string;
    };
  },
) {
  const { environmentId, orgId } = props;
  const openChat = useAvalonOpenChat();
  const openAgentChat = useAvalonOpenAgentChat();
  const result = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const agents = avalonAskAgents(Option.getOrNull(AsyncResult.value(result)));
  const ask = async (agent: AvalonAskAgent) => {
    const pending = avalonAskPendingRef(avalonAskSpaceRef(props.space));
    if (agent.chatId !== null) {
      appAtomRegistry.set(
        avalonPendingRefAtom(avalonPendingRefKey(environmentId, agent.chatId)),
        pending,
      );
      return openChat(environmentId, orgId, agent.chatId);
    }
    const problem = await openAgentChat(
      environmentId,
      orgId,
      agent.agentId,
      undefined,
      (chatId) => {
        appAtomRegistry.set(
          avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)),
          pending,
        );
      },
    );
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };
  return { agents, ask };
}

/** Menu items for asking an agent about a record inside an existing `MenuPopup`. */
export function AvalonAskRecordMenuItems(props: {
  readonly agents: ReadonlyArray<AvalonAskAgent>;
  readonly onAsk: (agent: AvalonAskAgent) => void;
}) {
  const [only] = props.agents;
  if (only === undefined) return null;
  if (props.agents.length === 1)
    return (
      <MenuItem onClick={() => props.onAsk(only)}>
        <MessageSquareIcon />
        {AVALON_ASK_RECORD.ask(only.name)}
      </MenuItem>
    );
  return (
    <MenuSub>
      <MenuSubTrigger>
        <MessageSquareIcon />
        {AVALON_ASK_RECORD.askWho}
      </MenuSubTrigger>
      <MenuSubPopup>
        {props.agents.map((agent) => (
          <MenuItem key={agent.agentId} onClick={() => props.onAsk(agent)}>
            {agent.name}
          </MenuItem>
        ))}
      </MenuSubPopup>
    </MenuSub>
  );
}

/**
 * Ask an agent about a record with a structured context pill over the composer: any agent the
 * viewer may message, its chat made on the pick when they have none. One agent is asked directly;
 * several are picked from a menu; none shows nothing. The chat is pushed over the record without
 * closing it first, so Back returns to the record.
 */
export function AvalonAskRecord(
  props: AvalonWorkTarget & {
    readonly record: {
      readonly key: string;
      readonly title: string;
      readonly task?: true;
      readonly kind?: AvalonAskRecordKind;
      readonly number?: unknown;
    };
    readonly disabled?: boolean;
  },
) {
  const { agents, ask } = useAvalonAskRecord(props);
  const [only] = agents;
  if (only === undefined) return null;
  if (agents.length === 1)
    return (
      <Button size="sm" variant="outline" disabled={props.disabled} onClick={() => void ask(only)}>
        <MessageSquareIcon />
        {/* Agent names run to 80 characters; a long one must not push the header off the screen. */}
        <span className="max-w-40 truncate max-sm:sr-only">{AVALON_ASK_RECORD.ask(only.name)}</span>
      </Button>
    );
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" variant="outline" disabled={props.disabled} />}>
        <MessageSquareIcon />
        {/* On a phone the label would push the button onto a row of its own under the status. */}
        <span className="max-sm:sr-only">{AVALON_ASK_RECORD.askWho}</span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {agents.map((agent) => (
          <MenuItem key={agent.agentId} onClick={() => void ask(agent)}>
            {agent.name}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
