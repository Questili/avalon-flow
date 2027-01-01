import {
  AVALON_CHOICE_DISMISS_ACTION,
  AvalonChoiceCardState,
  type AvalonAskId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import type { AvalonDismissedItem } from "@t3tools/contracts/avalonBell";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { canPersonReadChoiceWidget, hiddenChoiceCards } from "../chat/privateCards.ts";
import { iso } from "../dayText.ts";
import { DAY_MS, WEEK_MS } from "../durations.ts";
import { sealedOptions } from "../widgets/cardPlans.ts";
import { closedSinceAsked } from "../spaceEngine/service/chatRefs.ts";
import { AGENT_GONE, answerableAsks, SETTLED_SINCE } from "./AvalonAsks.ts";
import { openFor, readQuestion } from "./openQuestions.ts";

/**
 * The person an open question asks dismissed its card without choosing: it closes as dismissed,
 * so nothing at its day takes a default or raises it again. The asker reads it in the next turn.
 */
export const dismissQuestion = Effect.fn("AvalonQuestionDismissed.dismiss")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly personId: string;
    readonly now: number;
  } & ({ readonly widgetId: string } | { readonly textQuestionId: string }),
) {
  const sql = yield* SqlClient.SqlClient;
  const target =
    "widgetId" in input
      ? sql`(widget_id = ${input.widgetId} OR raise_widget_id = ${input.widgetId})`
      : sql`question_id = ${input.textQuestionId} AND kind = 'text'`;
  const [moved] = yield* sql<{ questionId: string }>`UPDATE avalon_questions
    SET state = 'dismissed', closed_at = ${input.now}
    WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND state = 'open'
      AND ${target}
    RETURNING question_id AS "questionId"`;
  if (moved === undefined) return undefined;
  return yield* readQuestion(input.orgId, moved.questionId);
});

/**
 * The dismisser's Undo: the question opens again as it was, while it is still the dismissal they
 * made. Refused once it closed another way, what it is about was settled, or its agent is gone.
 */
export const undismissQuestion = Effect.fn("AvalonQuestionDismissed.undismiss")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly widgetId: string;
  readonly personId: string;
  readonly dismissedAt: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [gone] = yield* sql`SELECT 1 FROM avalon_widgets g
    JOIN avalon_messages m ON m.org_id = g.org_id AND m.message_id = g.message_id
    JOIN avalon_agents a ON a.org_id = g.org_id AND a.agent_id = m.author_agent_id
    WHERE g.org_id = ${input.orgId} AND g.widget_id = ${input.widgetId}
      AND a.retired_at IS NOT NULL`;
  if (gone !== undefined) return yield* AGENT_GONE;
  const [asked] = yield* sql<{
    questionId: string;
    state: string;
    closedAt: number | null;
    about: string;
    askedAt: number;
  }>`SELECT question_id AS "questionId", state, closed_at AS "closedAt", about,
      asked_at AS "askedAt" FROM avalon_questions
    WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
      AND (widget_id = ${input.widgetId} OR raise_widget_id = ${input.widgetId})
    ORDER BY asked_at DESC, question_id LIMIT 1`;
  if (asked === undefined) return undefined;
  if (
    asked.state !== "dismissed" ||
    asked.closedAt !== input.dismissedAt ||
    (yield* closedSinceAsked(
      input.orgId,
      asked.about === "" ? [] : asked.about.split(" "),
      asked.askedAt,
    ))
  )
    return yield* SETTLED_SINCE;
  yield* sql`UPDATE avalon_questions SET state = 'open', closed_at = NULL
    WHERE org_id = ${input.orgId} AND question_id = ${asked.questionId} AND state = 'dismissed'
      AND closed_at = ${input.dismissedAt}`;
  return yield* readQuestion(input.orgId, asked.questionId);
});

const decodeCard = Schema.decodeUnknownOption(AvalonChoiceCardState);

/**
 * Whether a card is an agent's plain question to this one person, or holds a button that acts.
 * A kind of card nobody decided about is "acts". `undefined`: it no longer waits for them.
 */
export const plainQuestion = Effect.fn("AvalonQuestionDismissed.plainQuestion")(function* (
  widget: AvalonWidget | undefined,
  personId: string,
) {
  const card =
    widget?.type === "choice" &&
    widget.closedAt === null &&
    widget.awaiting.some((one) => one === personId)
      ? Option.getOrUndefined(decodeCard(widget.state))
      : undefined;
  if (widget === undefined || card === undefined || card.answer !== null) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const [asked] =
    card.askId === undefined
      ? yield* sql<{ plain: number }>`SELECT draft_json IS NULL AS plain FROM avalon_questions
          WHERE org_id = ${widget.orgId} AND person_id = ${personId} AND state = 'open'
            AND kind = 'card'
            AND (widget_id = ${widget.widgetId} OR raise_widget_id = ${widget.widgetId})`
      : yield* sql<{ plain: number }>`SELECT
            json_extract(request_key, '$[0]') = 'agent' AND protected = 0 AS plain
          FROM avalon_asks WHERE org_id = ${widget.orgId} AND ask_id = ${card.askId}
            AND person_id = ${personId} AND ending IS NULL AND expires_at > ${now}`;
  if (asked === undefined && card.askId !== undefined) return undefined;
  return asked?.plain === 1 &&
    widget.awaiting.length === 1 &&
    card.send === undefined &&
    (yield* sealedOptions(widget.orgId, widget.widgetId)).size === 0
    ? ("plain" as const)
    : ("acts" as const);
});

/** More than this many at once, and only the newest are listed. */
const LISTED = 20;

/**
 * What this person dismissed in the last week and can still open again, newest first: once a week
 * has passed, its agent may ask again, as it may at once what named nothing it is about. An owner-level ask's row names whom it waited on, who may
 * not be whoever dismissed it, so the card says who did.
 */
export const dismissedLately = Effect.fn("AvalonQuestionDismissed.lately")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const since = iso(now - WEEK_MS);
  const rows = yield* sql<AvalonDismissedItem & { readonly askId: AvalonAskId | null }>`SELECT
      g.widget_id AS "widgetId", g.revision, json_extract(g.state_json, '$.dismissed.at') AS at,
      json_extract(g.state_json, '$.question') AS question, a.ask_id AS "askId",
      COALESCE(a.agent_name, l.name, n.display_name, '') AS "from"
    FROM avalon_widgets g
    LEFT JOIN avalon_asks a ON a.org_id = g.org_id AND a.widget_id = g.widget_id
    LEFT JOIN avalon_messages m ON m.org_id = g.org_id AND m.message_id = g.message_id
    LEFT JOIN avalon_leads l ON l.org_id = g.org_id AND l.agent_id = m.author_agent_id
    LEFT JOIN avalon_agents n ON n.org_id = g.org_id AND n.agent_id = m.author_agent_id
    WHERE g.org_id = ${orgId} AND g.type = 'choice' AND g.closed_at IS NOT NULL
      AND g.widget_id IN (SELECT w.widget_id FROM avalon_waiting w WHERE w.org_id = ${orgId}
        AND w.person_id IN (SELECT person_id FROM avalon_people WHERE org_id = ${orgId})
        AND w.resolved_at >= ${since})
      AND json_extract(g.state_json, '$.dismissed.personId') = ${personId}
      AND json_extract(g.state_json, '$.dismissed.at') >= ${since}
      AND CASE WHEN a.ask_id IS NOT NULL
        THEN a.ending = 'answered' AND a.expires_at > ${now} AND NOT EXISTS (
          SELECT 1 FROM avalon_agents gone WHERE gone.org_id = a.org_id
            AND gone.agent_id = a.agent_id AND gone.retired_at IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM avalon_asks newer WHERE newer.org_id = a.org_id
            AND newer.agent_id = a.agent_id AND newer.recipient = a.recipient
            AND newer.person_id = a.person_id AND newer.question = a.question
            AND newer.asked_at > a.ended_at)
        ELSE n.retired_at IS NULL AND (json_extract(g.state_json, '$.untilAnswered') = 1
            OR g.updated_at > ${iso(now - DAY_MS)})
          AND NOT EXISTS (SELECT 1 FROM avalon_questions q WHERE q.org_id = g.org_id
            AND (q.widget_id = g.widget_id OR q.raise_widget_id = g.widget_id)
            AND q.state <> 'dismissed') END
    ORDER BY at DESC, g.widget_id LIMIT ${LISTED}`;
  const answerable = yield* answerableAsks(
    orgId,
    rows.flatMap(({ askId }) => (askId === null ? [] : [askId])),
    personId,
  );
  const items: Array<AvalonDismissedItem> = [];
  for (const { askId, ...item } of rows)
    if (
      askId === null
        ? yield* canPersonReadChoiceWidget(orgId, personId, item.widgetId)
        : answerable.has(askId)
    )
      items.push(item);
  return items;
});

export const dismissAllQuestions = Effect.fn("AvalonQuestionDismissed.dismissAll")(function* (
  person: PersonIdentity,
  chat: Pick<AvalonChatService["Service"], "act" | "resolveWaiting">,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const open = yield* repo.listOpenWaiting(person);
      const hidden = yield* hiddenChoiceCards(
        person.orgId,
        person.personId,
        open.flatMap((item) => (item.widgetId === null ? [] : [item.widgetId])),
      );
      const now = yield* Clock.currentTimeMillis;
      const seen = new Set<string>();
      let dismissed = 0;
      let skipped = 0;
      const textMessages = new Set<string>();
      for (const row of yield* openFor(person.orgId, person.personId)) {
        if (row.kind === "card") continue;
        const changed = yield* dismissQuestion({
          ...person,
          now,
          textQuestionId: row.questionId,
        });
        if (changed === undefined) continue;
        if (row.messageId !== null) textMessages.add(row.messageId);
        dismissed += 1;
      }
      for (const item of open) {
        if (item.reason !== "question") continue;
        if (item.widgetId === null) {
          if (item.messageId === null) continue;
          const counted = textMessages.has(item.messageId);
          if (!counted) {
            const message = Option.getOrUndefined(
              yield* repo.getMessage({
                orgId: person.orgId,
                messageId: item.messageId,
              }),
            );
            if (
              message?.author._tag !== "agent" ||
              message.intent !== "question" ||
              message.widgetId !== null
            )
              continue;
          }
          yield* chat.resolveWaiting(person, {
            waitingId: item.waitingId,
            resolution: "dismissed",
          });
          if (!counted) dismissed += 1;
          continue;
        }
        if (seen.has(item.widgetId) || hidden.has(item.widgetId)) continue;
        seen.add(item.widgetId);
        const widget = Option.getOrUndefined(
          yield* repo.getWidget({
            orgId: person.orgId,
            widgetId: item.widgetId,
          }),
        );
        const kind = yield* plainQuestion(widget, person.personId);
        if (widget === undefined || kind === undefined) continue;
        // An untracked host card can block later work until someone chooses an option.
        if (kind === "acts") {
          skipped += 1;
          continue;
        }
        const settled = yield* chat
          .act([person], {
            widgetId: item.widgetId,
            revision: widget.revision,
            actionId: AVALON_CHOICE_DISMISS_ACTION,
            clientActionId: `dismiss-all:${item.widgetId}:${widget.revision}`,
          })
          .pipe(
            Effect.as(true),
            Effect.catchIf(
              (error) => error._tag === "AvalonChatError" && error.reason === "widget_changed",
              () => Effect.succeed(false),
            ),
          );
        if (settled) dismissed += 1;
        else skipped += 1;
      }
      return { dismissed, skipped };
    }),
  );
});
