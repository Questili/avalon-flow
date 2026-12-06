import { KinAccessMeResult, KinChat, KinOrgsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../types.ts";
import { at, replace } from "./fixtures.ts";

export const chatRoute = "/kin/:environmentId/:orgId/:chiefChatId";
export const phoneChatRoute = "kin/:environmentId/:orgId/chats/:chiefChatId";
const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeAccess = Schema.decodeUnknownSync(KinAccessMeResult);

export async function chiefChat(sim: SimHandle, person: string) {
  const { orgs } = decodeOrgs(await sim.rpc(person, "kin.orgs.list"));
  const orgId = orgs[0]?.orgId;
  const agent = orgs[0]?.agents.find(({ displayName }) => displayName === "Chief of staff");
  if (orgId === undefined || agent === undefined)
    throw new Error("The lifecycle seed needs Chief of staff.");
  return decodeChat(
    await sim.rpc(person, "kin.chats.createDirect", { orgId, agentId: agent.agentId }),
  );
}

function message(chat: KinChat, messageId: string, body: string) {
  const { orgId, chatId } = chat;
  return {
    orgId,
    chatId,
    messageId,
    seq: 100,
    body,
    author: { _tag: "system" },
    authorRole: "owner",
    kind: "system",
    widgetId: null,
    intent: null,
    mentions: [],
    replyTo: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    createdAt: at,
    editedAt: null,
  };
}

function pageRules(
  person: string,
  chat: KinChat,
  messages: ReadonlyArray<object>,
  widgets: ReadonlyArray<object>,
) {
  const match = { chatId: chat.chatId };
  const cursor = { lastSeq: 100, lastChangeSeq: 100 };
  return [
    {
      ...replace(
        "kin.chat.subscribe",
        [
          { _tag: "reset", ...cursor, presence: [] },
          { _tag: "backlog", ...cursor, messages, widgets, presence: [] },
        ],
        match,
      ),
      id: `kin.chat.subscribe.${person}`,
    },
    replace("kin.chat.history", { messages, widgets, hasMore: false }, match),
  ];
}

export function chatWidgetRules(
  type: string,
  state: unknown,
  body: string,
  rules: ReadonlyArray<SimRule> = [],
) {
  return async (sim: SimHandle) => {
    const subscriptions = [];
    for (const person of ["owner", "co-owner"]) {
      const chat = await chiefChat(sim, person);
      const { orgId, chatId } = chat;
      const messageId = `dev-host-${type}-message`;
      const widgetId = `dev-host-${type}-widget`;
      const widget = {
        orgId,
        chatId,
        widgetId,
        messageId,
        type,
        widgetClass: "native",
        revision: 1,
        state,
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: at,
      };
      subscriptions.push(
        ...pageRules(person, chat, [{ ...message(chat, messageId, body), widgetId }], [widget]),
      );
    }
    await sim.setRules([...rules, ...subscriptions]);
  };
}

export const developerReplyText = "The samples are dry and sorted.";
export const developerQuestionText = "Did the studio check run?";

export function chatHintRules(focus: "reply" | "message", rules: ReadonlyArray<SimRule>) {
  return async (sim: SimHandle) => {
    const subscriptions = [];
    for (const person of ["owner", "co-owner"]) {
      const chat = await chiefChat(sim, person);
      const { personId } = decodeAccess(await sim.rpc(person, "kin.access.me"));
      const human = {
        ...message(chat, "studio-sample-question", developerQuestionText),
        author: { _tag: "human", personId, memberId: "studio-member" },
        sentBy: personId,
        kind: "text",
      };
      const reply = {
        ...message(chat, "studio-sample-reply", developerReplyText),
        author: {
          _tag: "agent",
          agentId: "studio-helper",
          memberId: "studio-agent-member",
          ownerPersonId: personId,
          threadId: "studio-helper-thread",
        },
        kind: "text",
        sourceWakeupId: "studio-sample-turn",
      };
      subscriptions.push(
        ...pageRules(
          person,
          chat,
          focus === "reply" ? [{ ...human, seq: 99 }, reply] : [human],
          [],
        ),
      );
    }
    await sim.setRules([...rules, ...subscriptions]);
  };
}
