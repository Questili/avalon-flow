import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { canChatAudienceReadWidget } from "../../chat/privateCards.ts";
import { shortHash } from "../../shortHash.ts";

/** What an agent calls one of its cards by: a card has no name of its own, and two can ask the same. */
export const cardRef = (widgetId: string) => `C-${shortHash(widgetId, 6)}`;

const SHOWN = 8;
const plain = (words: string) => words.trim().replace(/[.?]$/, "").toLowerCase();

/** This agent's cards for a Space in this chat, newest first. A card of `avalon_ask`'s is its ask's. */
const spaceCards = Effect.fn("SpaceOwnCards.all")(function* (
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  chatId: AvalonChatId,
  openLimit?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ widgetId: AvalonWidgetId; question: string; open: number }>`SELECT
      w.widget_id AS "widgetId", json_extract(w.state_json, '$.question') AS question,
      w.closed_at IS NULL AS open
    FROM avalon_widgets w
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    WHERE w.org_id = ${orgId} AND w.chat_id = ${chatId} AND w.type = 'choice'
      AND m.author_agent_id = ${agentId} AND json_extract(w.state_json, '$.askId') IS NULL
      ${openLimit === undefined ? sql`` : sql`AND w.closed_at IS NULL`}
      AND EXISTS (SELECT 1 FROM avalon_card_plans p WHERE p.org_id = w.org_id
        AND p.widget_id = w.widget_id AND json_extract(p.plan_json, '$.kind')
          IN ('space_act', 'space_import', 'space_publish', 'space_manage', 'print_look'))
    ORDER BY m.seq DESC ${openLimit === undefined ? sql`` : sql`LIMIT ${openLimit}`}`;
});

/** What the agent is told still waits for a tap here. */
export const openCardLines = Effect.fn("SpaceOwnCards.openLines")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly chatId: AvalonChatId;
}) {
  const { orgId, agentId, chatId } = input;
  const open = yield* spaceCards(orgId, agentId, chatId, SHOWN);
  return yield* Effect.forEach(open, ({ widgetId, question }) =>
    Effect.map(canChatAudienceReadWidget({ orgId, chatId, widgetId }), (readable) =>
      readable
        ? `${cardRef(widgetId)}: your card "${question}" waits for a tap.`
        : `${cardRef(widgetId)}: a card of yours waits for a tap.`,
    ),
  );
});

/** The card of this agent's here that `said` names, by its id or its exact question. */
export const cardNamed = Effect.fn("SpaceOwnCards.named")(function* (
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  chatId: AvalonChatId,
  said: string,
) {
  const all = yield* spaceCards(orgId, agentId, chatId);
  const byId = all.filter((one) => plain(cardRef(one.widgetId)) === plain(said));
  const found = byId.length > 0 ? byId : all.filter((one) => plain(one.question) === plain(said));
  const open = found.filter((one) => one.open === 1);
  if (open.length > 1)
    return { _tag: "several", refs: open.map((one) => cardRef(one.widgetId)) } as const;
  const [card] = open;
  if (card !== undefined) return { _tag: "open", ...card } as const;
  return found.length > 0 ? ({ _tag: "closed" } as const) : undefined;
});
