import {
  type AvalonAgentId,
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { CHECK_IT } from "../lead/OutsideContent.ts";
import { waitsOnCard } from "../scheduled/controls.ts";
import { scheduledId } from "../scheduled/wait.ts";
import { shortHash } from "../shortHash.ts";
import { type AskedPlan, openHeldCards, plansOf, sealPlans } from "./cardPlans.ts";
import { yesNo } from "./choiceCard.ts";

/** What the agent hears once the card is up: what happened, and what is left to say. */
export const ON_THEIR_CARD =
  "It is on a card in their chat with you, and nothing has changed yet: their tap does it. Say in one line what the card does; they needn't write again.";

type Lead = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly ownerPersonId: AvalonPersonId;
  readonly threadId: ThreadId;
  readonly wakeupId: string;
};

/**
 * What a person asked for in a turn that had read outside text: one card in their own chat with
 * the agent, which only they can tap (`askedRun.ts`). `lines` says all of what the tap does.
 */
export const holdAsked = Effect.fn("AvalonAskedCard.hold")(function* (
  lead: Lead,
  input: {
    readonly personId: AvalonPersonId;
    /** One open card per subject: a newer one replaces it. */
    readonly subject: string;
    readonly question: string;
    readonly lines: ReadonlyArray<string>;
    readonly yes: { readonly label: string; readonly line: string };
    readonly no: { readonly label: string; readonly line: string };
    readonly does: AskedPlan["does"];
    readonly done: AskedPlan["says"];
    readonly kept: AskedPlan["says"];
  },
) {
  const service = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(service))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow is unavailable.",
    });
  const chat = service.value;
  const sql = yield* SqlClient.SqlClient;
  const { orgId, agentId } = lead;
  const { personId, subject, does } = input;
  const plans = [true, false].map((go): AskedPlan => ({
    kind: "asked",
    go,
    personId,
    subject,
    does,
    says: go ? input.done : input.kept,
  }));
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { chatId } = yield* chat.createDirect(
        { _tag: "person", orgId, personId },
        { orgId, agentId },
      );
      for (const one of yield* openHeldCards(orgId, plans[0]!)) {
        if (one.same && one.chatId === chatId) return { widgetId: one.widgetId };
        yield* chat.closeReplaced({
          orgId,
          widgetId: one.widgetId,
          outcome: { title: "Replaced", text: "A newer card came after this one." },
        });
      }
      const card = yield* chat.ask(
        {
          _tag: "agent",
          hostPosted: true,
          orgId,
          agentId,
          threadId: lead.threadId,
          ownerPersonId: lead.ownerPersonId,
        },
        {
          chatId,
          clientMessageId: `avalon-asked:${lead.wakeupId}:${shortHash(stableStringify([subject, does]), 24)}`,
          question: input.question,
          detail: [...input.lines, CHECK_IT].join("\n\n"),
          options: yesNo([input.yes, input.no]),
          actions: [input.yes, input.no],
          untilAnswered: true,
          forChat: true,
        },
      );
      yield* sealPlans({
        orgId,
        chatId,
        widgetId: card.widgetId,
        plans: plans.map((plan, i) => ({ optionId: `option-${i + 1}`, plan })),
        now: yield* Clock.currentTimeMillis,
      });
      return { widgetId: card.widgetId };
    }),
  );
});

/** A schedule that still waits for its card's Start: the open card, and what it would replace. */
export const waitingSchedule = Effect.fn("AvalonAskedCard.waitingSchedule")(function* (
  orgId: AvalonOrgId,
  itemId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [held] = yield* sql<{ pausedAt: number | null; note: string | null }>`SELECT
      paused_at AS "pausedAt", note FROM avalon_scheduled_control
    WHERE org_id = ${orgId} AND id = ${scheduledId("native", itemId)}`;
  if (held === undefined || !waitsOnCard(held)) return undefined;
  const [card] = yield* sql<{ widgetId: AvalonWidgetId }>`SELECT w.widget_id AS "widgetId"
    FROM avalon_widgets w JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
    WHERE w.org_id = ${orgId} AND w.closed_at IS NULL AND p.option_id = 'option-1'
      AND json_extract(p.plan_json, '$.kind') = 'asked'
      AND json_extract(p.plan_json, '$.does.do') = 'start'
      AND json_extract(p.plan_json, '$.does.itemId') = ${itemId} ORDER BY w.widget_id LIMIT 1`;
  const plan =
    card === undefined ? undefined : (yield* plansOf(orgId, card.widgetId)).get("option-1");
  return {
    itemId,
    widgetId: card?.widgetId,
    replaces: plan?.kind === "asked" && plan.does.do === "start" ? plan.does.replaces : undefined,
  };
});

/** Closes the card of a schedule its person changed before they tapped it. */
export const closeWaiting = Effect.fn("AvalonAskedCard.closeWaiting")(function* (
  orgId: AvalonOrgId,
  waiting: Effect.Success<ReturnType<typeof waitingSchedule>>,
) {
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (waiting?.widgetId === undefined || Option.isNone(chat)) return;
  yield* chat.value.closeReplaced({
    orgId,
    widgetId: waiting.widgetId,
    outcome: { title: "Replaced", text: "It was changed after this card went up." },
  });
});
