import {
  AVALON_CHOICE_DISMISS_ACTION,
  AvalonChoiceCardState,
  AvalonChatError,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { sealedOptions } from "../widgets/cardPlans.ts";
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
 * made. Refused once it closed another way.
 */
export const undismissQuestion = Effect.fn("AvalonQuestionDismissed.undismiss")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly widgetId: string;
  readonly personId: string;
  readonly dismissedAt: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [asked] = yield* sql<{ questionId: string; state: string; closedAt: number | null }>`
    SELECT question_id AS "questionId", state, closed_at AS "closedAt" FROM avalon_questions
    WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
      AND (widget_id = ${input.widgetId} OR raise_widget_id = ${input.widgetId})
    ORDER BY asked_at DESC, question_id LIMIT 1`;
  if (asked === undefined) return undefined;
  if (asked.state !== "dismissed" || asked.closedAt !== input.dismissedAt)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "That question was settled another way since, so it can't be opened again.",
    });
  yield* sql`UPDATE avalon_questions SET state = 'open', closed_at = NULL
    WHERE org_id = ${input.orgId} AND question_id = ${asked.questionId} AND state = 'dismissed'
      AND closed_at = ${input.dismissedAt}`;
  return yield* readQuestion(input.orgId, asked.questionId);
});

const decodeCard = Schema.decodeUnknownOption(AvalonChoiceCardState);

export const dismissAllQuestions = Effect.fn("AvalonQuestionDismissed.dismissAll")(function* (
  person: PersonIdentity,
  chat: Pick<AvalonChatService["Service"], "act" | "resolveWaiting">,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const open = yield* repo.listOpenWaiting(person);
      const now = yield* Clock.currentTimeMillis;
      const seen = new Set<string>();
      let dismissed = 0;
      let skipped = 0;
      const textMessages = new Set<string>();
      const legacyQuestions = new Set<string>();
      for (const row of yield* openFor(person.orgId, person.personId)) {
        if (row.kind === "card") {
          if (row.draft === null) {
            if (row.widgetId !== null) legacyQuestions.add(row.widgetId);
            if (row.raiseWidgetId !== null) legacyQuestions.add(row.raiseWidgetId);
          }
          continue;
        }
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
        if (seen.has(item.widgetId)) continue;
        seen.add(item.widgetId);
        const widget = Option.getOrUndefined(
          yield* repo.getWidget({
            orgId: person.orgId,
            widgetId: item.widgetId,
          }),
        );
        if (
          widget?.type !== "choice" ||
          widget.closedAt !== null ||
          !widget.awaiting.includes(person.personId)
        )
          continue;
        const card = Option.getOrUndefined(decodeCard(widget.state));
        if (card === undefined || card.answer !== null) continue;
        let ordinary = legacyQuestions.has(item.widgetId);
        if (card.askId !== undefined) {
          const [ask] = yield* sql<{ ordinary: number }>`SELECT
              json_extract(request_key, '$[0]') = 'agent' AND protected = 0 AS ordinary
            FROM avalon_asks WHERE org_id = ${person.orgId}
              AND ask_id = ${card.askId} AND person_id = ${person.personId} AND ending IS NULL
              AND expires_at > ${now}`;
          if (ask === undefined) continue;
          ordinary = ask.ordinary === 1;
        }
        // An untracked host card can block later work until someone chooses an option.
        if (
          widget.awaiting.length !== 1 ||
          !ordinary ||
          card.send !== undefined ||
          (yield* sealedOptions(person.orgId, item.widgetId)).size > 0
        ) {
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
