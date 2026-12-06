import {
  KinChat,
  KinChatMembersResult,
  KinChatStreamEvent,
  KinOrgsListResult,
  type KinMoneyInCheckCard,
  type KinStatementPasswordCard,
  type KinStatementReviewCard,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle, SimRule } from "../../types.ts";
import { moneyAmount, replace } from "./fixtures.ts";

const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeMembers = Schema.decodeUnknownSync(KinChatMembersResult);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(KinChatStreamEvent));
const decodeEvent = Schema.decodeUnknownSync(KinChatStreamEvent);
const encodeEvent = Schema.encodeSync(KinChatStreamEvent);
export const financeChat = "chat:finance";
export const phoneFinance = "Chats → Finance";
const day = "2026-12-01";
const at = "2026-12-01T10:00:00.000Z";

type Card =
  | { readonly type: "statement_review"; readonly state: typeof KinStatementReviewCard.Encoded }
  | { readonly type: "statement_password"; readonly state: typeof KinStatementPasswordCard.Encoded }
  | { readonly type: "money_in_check"; readonly state: typeof KinMoneyInCheckCard.Encoded };

export function financeCard(card: Card | ReadonlyArray<Card>, ...rules: ReadonlyArray<SimRule>) {
  return async (sim: SimHandle) => {
    const { orgs } = decodeOrgs(await sim.rpc("owner", "kin.orgs.list"));
    const org = orgs.find(({ agents }) =>
      agents.some(({ displayName }) => displayName === "Finance"),
    );
    const agent = org?.agents.find(({ displayName }) => displayName === "Finance");
    if (!org || !agent) throw new Error("Finance is missing from the lifecycle seed");
    const { orgId } = org;
    const { chatId } = decodeChat(
      await sim.rpc("owner", "kin.chats.createDirect", { agentId: agent.agentId }),
    );
    const { members } = decodeMembers(await sim.rpc("owner", "kin.chat.members", { chatId }));
    const author = members.find(
      ({ principal }) => principal._tag === "agent" && principal.agentId === agent.agentId,
    );
    const me = members.find(({ principal }) => principal._tag === "person");
    if (!author || me?.principal._tag !== "person")
      throw new Error("Finance's direct chat has no seeded pair");
    const events = decodeEvents(await sim.rpc("owner", "kin.chat.subscribe", { chatId }));
    const backlog = events.find((event) => event._tag === "backlog");
    if (!backlog) throw new Error("Finance's direct chat supplied no backlog");
    const cards = "type" in card ? [card] : card;
    const messages = [...backlog.messages];
    const widgets = [...backlog.widgets];
    for (const [index, fixture] of cards.entries()) {
      const messageId = `money-sim-statement-message-${index}`;
      const widgetId = `money-sim-statement-widget-${index}`;
      const item = decodeEvent({
        ...backlog,
        lastSeq: backlog.lastSeq + index + 1,
        messages: [
          {
            orgId,
            chatId,
            messageId,
            seq: backlog.lastSeq + index + 1,
            widgetId,
            author: {
              _tag: "agent",
              agentId: agent.agentId,
              memberId: author.memberId,
              ownerPersonId: me.principal.personId,
              threadId: "money-sim-statement-thread",
            },
            authorRole: author.role,
            kind: "text",
            body: fixture.state.text,
            mentions: [],
            intent: null,
            replyTo: null,
            floorRunId: null,
            status: "posted",
            sentBy: null,
            createdAt: at,
            editedAt: null,
          },
        ],
        widgets: [
          {
            orgId,
            chatId,
            widgetId,
            messageId,
            widgetClass: "native",
            type: fixture.type,
            revision: 1,
            state: fixture.state,
            source: null,
            feed: null,
            awaiting: [],
            pinnedAt: null,
            closedAt: null,
            updatedAt: at,
          },
        ],
      });
      if (item._tag !== "backlog") throw new Error("Expected the simulated Finance backlog");
      messages.push(...item.messages);
      widgets.push(...item.widgets);
    }
    const event = { ...backlog, lastSeq: backlog.lastSeq + cards.length, messages, widgets };
    const reset = encodeEvent({ _tag: "reset", lastSeq: backlog.lastSeq });
    await sim.setRules([
      replace("kin.chat.subscribe", [reset, encodeEvent(event)], { chatId }),
      ...rules,
    ]);
  };
}

export const statementTitle = "Cedar Mutual ••4816, December statement";
export const statement = {
  type: "statement_review",
  state: {
    text: "Three transactions to review from Cedar Mutual.",
    statementId: "sim-cedar-december",
    hash: "sim-cedar-december-three-v1",
    title: statementTitle,
    summary: ["3 transactions. The opening and closing balances add up."],
    balance: "adds_up",
    recorded: 0,
    matched: [
      {
        row: 0,
        date: day,
        text: "Orbit Dental retainer",
        amount: moneyAmount(4_720_000),
        direction: "credit",
        target: { option: 0, kind: "invoice", key: "INV-1", label: "Retainer, Orbit Dental Care" },
      },
    ],
    choose: [
      {
        row: 1,
        date: day,
        text: "Workshop proof deposit",
        amount: moneyAmount(350_000),
        direction: "credit",
        options: [
          { option: 0, kind: "invoice", key: "INV-12", label: "Workshop cards" },
          { option: 1, kind: "invoice", key: "INV-13", label: "Workshop sample envelopes" },
        ],
      },
    ],
    unmatched: [
      {
        row: 2,
        date: day,
        text: "Moss Paperworks",
        amount: moneyAmount(222_000),
        direction: "debit",
        suggestion: "later",
      },
    ],
    categories: ["Printing", "Postage"],
    status: "open",
  },
} satisfies Card;

export const password = {
  type: "statement_password",
  state: {
    text: "This invented statement needs a password.",
    statementId: "sim-cedar-locked",
    fileName: "Cedar-December.pdf",
    status: "locked",
  },
} satisfies Card;

export const moneyIn = {
  type: "money_in_check",
  state: {
    from: "2026-11-01",
    through: "2026-11-30",
    checkedOn: day,
    title: "November money in against Cedar Mutual",
    account: "Cedar Mutual ••4816",
    counts: { matched: 1, bankOnly: 0, kinOnly: 0, differs: 0, notSeenYet: 0 },
    explained: 0,
    covered: ["Cedar Mutual ••4816: 1–30 November"],
    lines: [
      {
        id: "sim-check-inv-1",
        group: "matched",
        bank: "B-1",
        invoice: "INV-1",
        day: "2026-11-25",
        amount: moneyAmount(4_720_000),
        payments: [
          { id: "sim-payment", key: "INV-1", day: "2026-11-25", amount: moneyAmount(4_720_000) },
        ],
        text: "Orbit Dental retainer agrees with the bank.",
      },
    ],
    text: "The Cedar Mutual November check found one matching payment.",
  },
} satisfies Card;
