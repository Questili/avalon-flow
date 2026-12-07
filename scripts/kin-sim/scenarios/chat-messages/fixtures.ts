import {
  KIN_TEAM_ROOM_TEAM_ID,
  KinChat,
  KinChatListEvent,
  KinChatMembersResult,
  KinMessageId,
  KinWidgetId,
  KinWakeupId,
  ThreadId,
  KinChatStreamEvent,
  KinOrgsListResult,
  KinPersonId,
  type KinMessage,
  type KinReaction,
  type KinWidget,
  type KinPresence,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { SimRule, SimScenario } from "../../types.ts";

export const at = "2026-12-01T10:00:00.000Z";
export const method = "kin.chat.subscribe";
export const composer = "Message Chief of staff";
export const postButton = "Submit message";
type Role = SimScenario["as"];
const chatNames = { chief: "Chief of staff", finance: "Finance", team: "Team room" } as const;
type ChatName = keyof typeof chatNames;

export function chatScenario(
  name: string,
  title: string,
  options: Omit<SimScenario, "id" | "title" | "as" | "open"> & {
    readonly as?: Role;
    readonly chat?: ChatName;
  },
): SimScenario {
  const { as = "owner", chat = "chief", ...rest } = options;
  return {
    id: `chat-messages.${name}`,
    title,
    as,
    open: {
      web: `chat:${chat}`,
      phone: `Home → Chats → ${chatNames[chat]}`,
    },
    ...rest,
    webProof: {
      ...(rest.settle !== "idle" && "text" in rest.settle
        ? { witness: [{ target: `contains:${rest.settle.text}`, scroll: true }] }
        : {}),
      ...rest.webProof,
    },
  };
}

export const web = (prefix: string, ...states: ReadonlyArray<string>) =>
  states.map((state) => `web.kin-chat.${prefix}.${state}`);

export const phone = (...states: ReadonlyArray<string>) =>
  states.map((state) => `phone.chat.${state}`);

export const chatError = (
  id: string,
  method: string,
  reason: "not_allowed" | "unavailable" | "not_found" | "widget_changed",
  message: string,
): SimRule => ({
  id,
  match: { method },
  action: { kind: "fail", error: { _tag: "KinChatError", reason, message } },
});

export function hold(id: string, method: string): SimRule {
  return { id, match: { method }, action: { kind: "hang" } };
}

export function sendSteps(body: string) {
  return [
    { do: "type", target: composer, value: body },
    { do: "tap", target: postButton },
  ] as const;
}

type MessageSpec = {
  readonly body: string;
  readonly by?: "viewer" | "agent" | "finance" | "system";
} & Partial<Omit<KinMessage, "chatId" | "orgId" | "seq" | "author" | "authorRole" | "body">>;
type Backlog = Extract<KinChatStreamEvent, { _tag: "backlog" }>;
type WidgetSpec = Pick<KinWidget, "type" | "state"> &
  Partial<Pick<KinWidget, "widgetId" | "widgetClass" | "closedAt" | "updatedAt" | "awaiting">>;

const encodeEvent = Schema.encodeSync(KinChatStreamEvent);

export function backlogRule(id: string, chatId: string, event: Backlog): SimRule {
  return {
    id,
    match: { method, payloadContains: { chatId } },
    action: { kind: "replace", value: encodeEvent(event) },
  };
}
const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeMembers = Schema.decodeUnknownSync(KinChatMembersResult);

const decodeChatList = Schema.decodeUnknownSync(Schema.Array(KinChatListEvent));
export function chatListSnapshot(value: unknown) {
  const snapshot = decodeChatList(value).find((item) => item._tag === "snapshot");
  if (snapshot === undefined) throw new Error("The host did not send the chat list snapshot");
  return snapshot;
}

export function teamRoomOf(value: unknown) {
  const room = chatListSnapshot(value).chats.find((chat) => chat.teamId === KIN_TEAM_ROOM_TEAM_ID);
  if (room === undefined) throw new Error("This lifecycle viewer needs the Team room");
  return room;
}

export function backlogScene(
  name: string,
  title: string,
  options: Pick<SimScenario, "covers" | "settle" | "steps" | "webProof"> & {
    readonly as?: Role;
    readonly chat?: ChatName;
    readonly messages: ReadonlyArray<MessageSpec>;
    readonly cards?: ReadonlyArray<{ readonly row: number; readonly widget: WidgetSpec }>;
    readonly reactions?: ReadonlyArray<{
      readonly row: number;
      readonly emoji: KinReaction["emoji"];
      readonly from?: "agent";
    }>;
    readonly rules?: ReadonlyArray<SimRule>;
    readonly draft?: string;
    readonly working?: {
      readonly label: string;
      readonly state?: KinPresence["state"];
      readonly finance?: string;
    };
  },
) {
  const {
    as = "owner",
    chat = "chief",
    messages,
    cards = [],
    reactions = [],
    draft,
    working,
    rules = [],
    ...scene
  } = options;
  const agentName = chat === "team" ? chatNames.chief : chatNames[chat];
  return chatScenario(name, title, {
    as,
    chat,
    ...scene,
    setup: async (sim) => {
      const orgs = decodeOrgs(await sim.rpc(as, "kin.orgs.list"));
      const who = orgs.me[0];
      const org = orgs.orgs.find((item) => item.orgId === who?.orgId);
      const agent = org?.agents.find((item) => item.displayName === agentName);
      const finance = org?.agents.find((item) => item.displayName === chatNames.finance);
      if (who === undefined || agent === undefined)
        throw new Error(`The ${as} lifecycle seed needs ${agentName}`);
      const { orgId, chatId } =
        chat === "team"
          ? teamRoomOf(await sim.rpc(as, "kin.chats.subscribe", { resumeFrom: null }))
          : decodeChat(
              await sim.rpc(as, "kin.chats.createDirect", {
                orgId: who.orgId,
                agentId: agent.agentId,
              }),
            );
      const { members } = decodeMembers(await sim.rpc(as, "kin.chat.members", { chatId }));
      const human = members.find(
        ({ principal }) => principal._tag === "person" && principal.personId === who.personId,
      );
      const memberOf = (agentId: string | undefined) =>
        members.find(
          ({ principal }) => principal._tag === "agent" && principal.agentId === agentId,
        );
      const lead = memberOf(agent.agentId);
      const colleague = memberOf(finance?.agentId);
      if (human === undefined || lead === undefined)
        throw new Error("The fixture chat must contain the reader and its seeded agent");

      const rows = messages.map<KinMessage>(({ by = "agent", ...spec }, index) => {
        const seq = index + 1;
        const selectedAgent = by === "finance" ? finance : agent;
        const selectedMember = by === "finance" ? colleague : lead;
        if (selectedAgent === undefined || selectedMember === undefined)
          throw new Error("The fixture needs Finance in this chat");
        const author: KinMessage["author"] =
          by === "agent" || by === "finance"
            ? {
                _tag: "agent",
                agentId: selectedAgent.agentId,
                memberId: selectedMember.memberId,
                ownerPersonId: KinPersonId.make("kin-default-owner"),
                threadId: ThreadId.make(
                  by === "finance"
                    ? "sim-chat-messages-finance-thread"
                    : "sim-chat-messages-thread",
                ),
              }
            : by === "viewer"
              ? { _tag: "human", personId: who.personId, memberId: human.memberId }
              : { _tag: "system" };
        return {
          orgId,
          chatId,
          messageId: KinMessageId.make(`sim-${name}-${seq}`),
          seq,
          author,
          authorRole: by === "viewer" && as === "owner" ? "owner" : "member",
          kind: by === "system" ? "system" : "text",
          intent: null,
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: null,
          createdAt: at,
          editedAt: null,
          ...spec,
        } satisfies KinMessage;
      });
      const widgets = cards.map(({ row, widget }): KinWidget => {
        const message = rows[row];
        if (message === undefined) throw new Error(`No row ${row} for ${widget.type}`);
        const widgetId = widget.widgetId ?? KinWidgetId.make(`sim-${name}-card-${row}`);
        rows[row] = { ...message, widgetId };
        return {
          orgId,
          chatId,
          widgetId,
          messageId: message.messageId,
          widgetClass: "native",
          revision: 1,
          source: null,
          feed: null,
          awaiting: [],
          pinnedAt: null,
          closedAt: null,
          updatedAt: at,
          ...widget,
        };
      });
      const chips = reactions.map(({ row, emoji, from }): KinReaction => {
        const message = rows[row];
        if (message === undefined) throw new Error(`No row ${row} for reaction ${emoji}`);
        return {
          orgId,
          chatId,
          messageId: message.messageId,
          memberId: from === "agent" ? lead.memberId : human.memberId,
          emoji,
          createdAt: at,
          removedAt: null,
        };
      });
      const runStarted = working === undefined ? at : DateTime.formatIso(DateTime.nowUnsafe());
      const workingAgents: Array<KinPresence> = [];
      if (working !== undefined) {
        const primary: KinPresence = {
          agentId: agent.agentId,
          wakeupId: KinWakeupId.make(`sim-${name}-wake`),
          startedByPersonId: who.personId,
          state: working.state ?? "working",
          label: working.label,
          startedAt: runStarted,
          since: runStarted,
        };
        workingAgents.push(primary);
        if (working.finance !== undefined) {
          if (finance === undefined || colleague === undefined || finance.agentId === agent.agentId)
            throw new Error("A second working line needs a different agent in this chat");
          workingAgents.push({
            ...primary,
            agentId: finance.agentId,
            wakeupId: KinWakeupId.make(`sim-${name}-finance-wake`),
            label: working.finance,
          });
        }
      }
      const backlog: Backlog = {
        _tag: "backlog",
        messages: rows,
        widgets,
        lastSeq: rows.length,
        readSeq: rows.length,
        reactions: chips,
        ...(workingAgents.length === 0 ? {} : { presence: workingAgents }),
        ...(draft === undefined
          ? {}
          : {
              drafts: [{ draftId: `sim-${name}-draft`, agentId: agent.agentId, text: draft }],
            }),
      };
      await sim.setRules([backlogRule(name, chatId, backlog), ...rules]);
    },
  });
}
