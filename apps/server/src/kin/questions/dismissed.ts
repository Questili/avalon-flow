import {
  KIN_CHOICE_DISMISS_ACTION,
  KinChoiceCardState,
  KinChatError,
  KinEvent,
  KinEventId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinChatRepository } from "../chat/KinChatRepository.ts";
import type { KinChatService } from "../chat/KinChatServiceKey.ts";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { sealedOptions } from "../widgets/cardPlans.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import { sha256Hex as hash } from "../shortHash.ts";
import { type QuestionRow, openFor, readQuestion } from "./openQuestions.ts";

const decodeEvent = Schema.decodeUnknownEffect(KinEvent);
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

/** The wake-up a dismissal queues for its asker: one per dismissal, by when it closed. */
const dismissedEventId = (orgId: KinOrgId, questionId: string, at: number) =>
  KinEventId.make(`question_${hash(`${orgId}\0${questionId}\0${at}\0dismissed`).slice(0, 32)}`);

const notNow = new KinChatError({
  reason: "conflict",
  message: "That couldn't be done just now, so nothing changed. Try again.",
});

const tell = Effect.fn("KinQuestionDismissed.tell")(function* (
  orgId: KinOrgId,
  row: QuestionRow,
  at: number,
  now: number,
  kind: "dismissed" | "reopened",
) {
  const sql = yield* SqlClient.SqlClient;
  const [lead] = yield* sql<{ ownerChatId: string }>`SELECT owner_chat_id AS "ownerChatId"
    FROM kin_leads WHERE org_id = ${orgId} AND agent_id = ${row.agentId}`;
  const event = yield* decodeEvent({
    _tag: "deferral.due",
    eventId:
      kind === "dismissed"
        ? dismissedEventId(orgId, row.questionId, at)
        : KinEventId.make(
            `question_${hash(`${orgId}\0${row.questionId}\0${at}\0reopened`).slice(0, 32)}`,
          ),
    orgId,
    agentId: row.agentId,
    receivedAt: iso(now),
    provenance: { _tag: "system" },
    dedupeKey: `question-${kind}:${row.questionId}:${at}`,
    subject: {
      type: "question",
      questionId: row.questionId,
      dismissed: true,
      ...(kind === "reopened" ? { reopened: true } : {}),
      at,
    },
    lateByMs: 0,
    ...(lead === undefined || lead.ownerChatId === row.chatId
      ? {}
      : { origin: { agentId: row.agentId, chatId: row.chatId, personId: row.personId } }),
  }).pipe(Effect.orDie);
  // A retired asker has no turn to tell; anything else rolls the whole tap back.
  yield* (yield* KinEventQueue.KinEventQueue).enqueue(event).pipe(
    Effect.catchTags({
      KinEventQueueRetiredAgent: () => Effect.void,
      KinEventQueueUnknownAgent: () => Effect.void,
      KinEventQueueConflict: () => Effect.fail(notNow),
      KinEventQueueUnknownEvent: () => Effect.fail(notNow),
    }),
  );
});

/**
 * The person an open question asks dismissed its card without choosing: it closes as dismissed,
 * so nothing at its day takes a default or raises it again, and its asker is woken once to hear
 * it. Undefined when the card asks no stored question, such as one in a group chat.
 */
export const dismissQuestion = Effect.fn("KinQuestionDismissed.dismiss")(function* (
  input: {
    readonly orgId: KinOrgId;
    readonly personId: string;
    readonly now: number;
  } & ({ readonly widgetId: string } | { readonly textQuestionId: string }),
) {
  const sql = yield* SqlClient.SqlClient;
  const target =
    "widgetId" in input
      ? sql`(widget_id = ${input.widgetId} OR raise_widget_id = ${input.widgetId})`
      : sql`question_id = ${input.textQuestionId} AND kind = 'text'`;
  const [moved] = yield* sql<{ questionId: string }>`UPDATE kin_questions
    SET state = 'dismissed', closed_at = ${input.now}
    WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND state = 'open'
      AND ${target}
    RETURNING question_id AS "questionId"`;
  if (moved === undefined) return undefined;
  const row = yield* readQuestion(input.orgId, moved.questionId);
  if (row === undefined) return undefined;
  yield* tell(input.orgId, row, input.now, input.now, "dismissed");
  return row;
});

/**
 * The dismisser's Undo: the question opens again as it was, while it is still the dismissal they
 * made. Its asker's wake-up is withdrawn when it hasn't started; once it has, the asker hears
 * once more, quietly, that the question is open again. Refused once it closed another way.
 */
export const undismissQuestion = Effect.fn("KinQuestionDismissed.undismiss")(function* (input: {
  readonly orgId: KinOrgId;
  readonly widgetId: string;
  readonly personId: string;
  readonly dismissedAt: number;
  readonly now: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [asked] = yield* sql<{ questionId: string; state: string; closedAt: number | null }>`
    SELECT question_id AS "questionId", state, closed_at AS "closedAt" FROM kin_questions
    WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
      AND (widget_id = ${input.widgetId} OR raise_widget_id = ${input.widgetId})
    ORDER BY asked_at DESC, question_id LIMIT 1`;
  if (asked === undefined) return undefined;
  if (asked.state !== "dismissed" || asked.closedAt !== input.dismissedAt)
    return yield* new KinChatError({
      reason: "invalid_state",
      message: "That question was settled another way since, so it can't be opened again.",
    });
  yield* sql`UPDATE kin_questions SET state = 'open', closed_at = NULL
    WHERE org_id = ${input.orgId} AND question_id = ${asked.questionId} AND state = 'dismissed'
      AND closed_at = ${input.dismissedAt}`;
  const withdrawn = yield* sql`UPDATE kin_events SET state = 'expired'
    WHERE org_id = ${input.orgId}
      AND event_id = ${dismissedEventId(input.orgId, asked.questionId, input.dismissedAt)}
      AND state = 'queued'
    RETURNING event_id`;
  const row = yield* readQuestion(input.orgId, asked.questionId);
  if (withdrawn.length === 0 && row !== undefined)
    yield* tell(input.orgId, row, input.dismissedAt, input.now, "reopened");
  return row;
});

/**
 * Whether a dismissal's wake-up no longer stands when its turn starts: the question is not, or no
 * longer, the dismissal it was queued for. A reopened one always stands.
 */
export const dismissalGone = Effect.fn("KinQuestionDismissed.gone")(function* (
  orgId: KinOrgId,
  subject: {
    readonly questionId: string;
    readonly reopened?: true | undefined;
    readonly at?: number | undefined;
  },
) {
  if (subject.reopened === true) return false;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ state: string; closedAt: number | null }>`SELECT state,
      closed_at AS "closedAt" FROM kin_questions
    WHERE org_id = ${orgId} AND question_id = ${subject.questionId}`;
  return row === undefined || row.state !== "dismissed" || row.closedAt !== subject.at;
});

const decodeCard = Schema.decodeUnknownOption(KinChoiceCardState);

export const dismissAllQuestions = Effect.fn("KinQuestionDismissed.dismissAll")(function* (
  person: PersonIdentity,
  chat: Pick<KinChatService["Service"], "act" | "resolveWaiting">,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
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
            FROM kin_asks WHERE org_id = ${person.orgId}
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
            actionId: KIN_CHOICE_DISMISS_ACTION,
            clientActionId: `dismiss-all:${item.widgetId}:${widget.revision}`,
          })
          .pipe(
            Effect.as(true),
            Effect.catchIf(
              (error) => error._tag === "KinChatError" && error.reason === "widget_changed",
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
