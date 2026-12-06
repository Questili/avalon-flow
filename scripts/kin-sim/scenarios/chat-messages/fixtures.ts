import {
  KinChat,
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

export function chatScenario(
  name: string,
  title: string,
  options: Omit<SimScenario, "id" | "title" | "as" | "open"> & {
    readonly as?: Role;
    readonly chat?: "chief" | "finance";
  },
): SimScenario {
  const { as = "owner", chat = "chief", ...rest } = options;
  return {
    id: `chat-messages.${name}`,
    title,
    as,
    open: {
      web: `chat:${chat}`,
      phone: `Home → Chats → ${chat === "chief" ? "Chief of staff" : "Finance"}`,
    },
    ...rest,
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

type MessageSpec = { readonly body: string; readonly by?: "viewer" | "agent" | "system" } & Partial<
  Omit<KinMessage, "chatId" | "orgId" | "seq" | "author" | "authorRole" | "body">
>;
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

export function backlogScene(
  name: string,
  title: string,
  options: Pick<SimScenario, "covers" | "settle" | "steps"> & {
    readonly as?: Role;
    readonly chat?: "chief" | "finance";
    readonly messages: ReadonlyArray<MessageSpec>;
    readonly cards?: ReadonlyArray<{ readonly row: number; readonly widget: WidgetSpec }>;
    readonly reactions?: ReadonlyArray<{
      readonly row: number;
      readonly emoji: KinReaction["emoji"];
      readonly from?: "agent";
    }>;
    readonly rules?: ReadonlyArray<SimRule>;
    readonly draft?: string;
    readonly working?: { readonly label: string; readonly state?: KinPresence["state"] };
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
  const agentName = chat === "chief" ? "Chief of staff" : "Finance";
  return chatScenario(name, title, {
    as,
    chat,
    ...scene,
    setup: async (sim) => {
      const orgs = decodeOrgs(await sim.rpc(as, "kin.orgs.list"));
      const who = orgs.me[0];
      const agent = orgs.orgs
        .find((org) => org.orgId === who?.orgId)
        ?.agents.find((item) => item.displayName === agentName);
      if (who === undefined || agent === undefined)
        throw new Error(`The ${as} lifecycle seed needs ${agentName}`);
      const direct = decodeChat(
        await sim.rpc(as, "kin.chats.createDirect", {
          orgId: who.orgId,
          agentId: agent.agentId,
        }),
      );
      const { orgId, chatId } = direct;
      const { members } = decodeMembers(await sim.rpc(as, "kin.chat.members", { chatId }));
      const human = members.find(
        ({ principal }) => principal._tag === "person" && principal.personId === who.personId,
      );
      const lead = members.find(
        ({ principal }) => principal._tag === "agent" && principal.agentId === agent.agentId,
      );
      if (human === undefined || lead === undefined)
        throw new Error("The direct chat must contain both seeded members");

      const rows = messages.map<KinMessage>(({ by = "agent", ...spec }, index) => {
        const seq = index + 1;
        const author: KinMessage["author"] =
          by === "agent"
            ? {
                _tag: "agent",
                agentId: agent.agentId,
                memberId: lead.memberId,
                ownerPersonId: KinPersonId.make("kin-default-owner"),
                threadId: ThreadId.make("sim-chat-messages-thread"),
              }
            : by === "viewer"
              ? {
                  _tag: "human",
                  personId: who.personId,
                  memberId: human.memberId,
                }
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
      const backlog: Backlog = {
        _tag: "backlog",
        messages: rows,
        widgets,
        lastSeq: rows.length,
        readSeq: rows.length,
        reactions: chips,
        ...(working === undefined
          ? {}
          : {
              presence: [
                {
                  agentId: agent.agentId,
                  wakeupId: KinWakeupId.make(`sim-${name}-wake`),
                  startedByPersonId: who.personId,
                  state: working.state ?? "working",
                  label: working.label,
                  startedAt: runStarted,
                  since: runStarted,
                },
              ],
            }),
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
