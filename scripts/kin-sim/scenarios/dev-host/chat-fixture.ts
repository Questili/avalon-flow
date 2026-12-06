import { KinChat, KinOrgsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../types.ts";
import { at, replace } from "./fixtures.ts";

export const chatRoute = "/kin/:environmentId/:orgId/:chiefChatId";
export const phoneChatRoute = "kin/:environmentId/:orgId/chats/:chiefChatId";
const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);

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

export function chatWidgetRules(
  type: string,
  state: unknown,
  body: string,
  rules: ReadonlyArray<SimRule> = [],
) {
  return async (sim: SimHandle) => {
    const subscriptions = [];
    for (const person of ["owner", "co-owner"]) {
      const { orgId, chatId } = await chiefChat(sim, person);
      const messageId = `dev-host-${type}-message`;
      const widgetId = `dev-host-${type}-widget`;
      const message = {
        orgId,
        chatId,
        widgetId,
        messageId,
        seq: 100,
        author: { _tag: "system" },
        authorRole: "owner",
        kind: "system",
        body,
        intent: null,
        mentions: [],
        replyTo: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        createdAt: at,
        editedAt: null,
      };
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
        replace(
          "kin.chat.subscribe",
          { _tag: "reset", lastSeq: 100, lastChangeSeq: 100 },
          { chatId },
        ),
        replace(
          "kin.chat.history",
          { messages: [message], widgets: [widget], hasMore: false },
          { chatId },
        ),
      );
    }
    await sim.setRules([...rules, ...subscriptions]);
  };
}
