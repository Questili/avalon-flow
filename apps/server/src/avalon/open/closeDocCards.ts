import { type AvalonOrgId, AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { staleAsksAbout } from "../connections/ConnectionRows.ts";
import { closeQuestionsAbout } from "../questions/openQuestions.ts";

/**
 * In a deleted doc's own transaction: the cards still open about it close with it, each saying
 * why. A card for its draft can't be confirmed any more. One with an action about another doc
 * keeps it. Restoring the doc brings none back.
 */
export const closeDocCards = Effect.fn("AvalonOpen.closeDocCards")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly recordId: string;
    readonly key: string;
    /** Cards the tap deleting it settles itself. */
    readonly sparing: ReadonlyArray<string>;
    readonly now: number;
  },
  chat: Pick<AvalonChatService["Service"], "dismissArrival" | "closeReplaced">,
) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, recordId, key, now } = input;
  const title = "Deleted with its draft";
  const text = `${title}: ${key} was deleted.`;
  const asks = yield* staleAsksAbout(
    orgId,
    recordId,
    `${key} was deleted, so nothing was sent.`,
    now,
  );
  const plans = yield* sql<{ widgetId: string; target: string | null }>`SELECT
      p.widget_id AS "widgetId", json_extract(p.plan_json, '$.recordId') AS target
    FROM avalon_widgets w JOIN avalon_card_plans p ON p.org_id = w.org_id
      AND p.widget_id = w.widget_id AND p.chat_id = w.chat_id
    WHERE w.type = 'choice' AND w.closed_at IS NULL AND w.org_id = ${orgId}
      AND p.ran_message_id IS NULL
    ORDER BY p.widget_id, p.option_id`;
  const cards = [...new Set(plans.map((one) => one.widgetId))].filter(
    (widgetId) =>
      !input.sparing.includes(widgetId) &&
      plans.every((one) => one.widgetId !== widgetId || one.target === recordId),
  );
  yield* closeQuestionsAbout(
    { orgId, key, cards, sparing: input.sparing, text, closedAt: now, title },
    chat,
  );
  for (const widgetId of new Set([...asks, ...cards]))
    yield* chat.closeReplaced({
      orgId,
      widgetId: AvalonWidgetId.make(widgetId),
      outcome: { title, text },
    });
});
