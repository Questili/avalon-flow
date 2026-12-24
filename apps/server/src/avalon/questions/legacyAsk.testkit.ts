// oxlint-disable-next-line effecttsgo/node-builtin-import -- computes the old card fixture key.
import * as NodeCrypto from "node:crypto";
import {
  AvalonChatError,
  AvalonChoiceOption,
  AvalonTrimmedText,
  AvalonWakeupId,
  STORED_ID,
} from "@t3tools/contracts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { resolveLead } from "../lead/LeadMemory.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { wordOf } from "../pulse/holds.ts";
import { laneFor } from "../reply/replyLane.ts";
import * as ChoiceCard from "../widgets/choiceCard.ts";
import { askPerson, AskPersonInput } from "./askPerson.ts";
import { reopenAsked, turnTaskKeys } from "./cardTask.ts";
import * as Questions from "./openQuestions.ts";
import { normaliseAbout } from "./rules.ts";

const LegacyAskInput = Schema.Struct({
  ...ChoiceCard.AskInput.fields,
  options: Schema.Array(
    Schema.Struct({
      label: AvalonChoiceOption.fields.label,
      kind: AvalonChoiceOption.fields.kind,
    }),
    // Fewer than two is refused in the handler, with what to do instead (`FEWER_THAN_TWO`).
  ),
  default: AvalonTrimmedText.check(Schema.isMaxLength(80)),
  by: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(10))),
  about: Schema.optional(
    Schema.Array(AvalonTrimmedText.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(8)),
  ),
  intent: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(120))),
});
const LegacyCloseInput = Schema.Struct({
  question: AvalonTrimmedText.check(Schema.isMaxLength(40)),
  outcome: Schema.Literals(["answered", "withdrawn"]),
  answer: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(200))),
});

const decodeLegacyAsk = Schema.decodeUnknownEffect(LegacyAskInput);
const decodeLegacyClose = Schema.decodeUnknownEffect(LegacyCloseInput);
const decodeLegacyPersonAsk = Schema.decodeUnknownEffect(AskPersonInput);
const LegacyResult = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const encodeLegacyResult = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeLegacyResult = Schema.decodeUnknownEffect(LegacyResult);

/** Draws a pre-upgrade card to exercise its original settlement path. Never registered as a tool. */
const makeLegacyAsk = Effect.fn("Test.legacyAsk")(function* (
  scope: McpInvocationScope,
  input: typeof LegacyAskInput.Type,
) {
  if (input.options.length < 2)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: ChoiceCard.FEWER_THAN_TWO,
    });
  const lead = yield* resolveLead(scope);
  const wakeupId = AvalonWakeupId.make(lead.wakeupId);
  const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
  if (Option.isNone(lane))
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "Avalon Flow record not found.",
    });
  // An identical call in the same wake-up is a retry and returns the same card.
  const key = NodeCrypto.createHash("sha256").update(stableStringify(input)).digest("hex");
  const { default: chosen, by, about, intent, ...card } = input;
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const chatId = lane.value.chatId;
  const asked = card;
  const options = ChoiceCard.choiceCardState(asked).options;
  // The default may name an option by the agent's words or by the server's button; "none"
  // is read first, so no option's label can take it.
  const wanted = ChoiceCard.readAs(chosen);
  const none = wanted === "none";
  const names = (label: string) => ChoiceCard.readAs(label) === wanted;
  const named = none
    ? []
    : asked.options.flatMap((option, index) =>
        names(option.label) || names(options[index]!.label) ? [index] : [],
      );
  const at = named[0];
  // A refused repeat posts nothing; an allowed one is stored in its card's own transaction.
  const planned = yield* Questions.planAsk({
    orgId: lead.orgId,
    agentId: lead.agentId,
    chatId,
    key: `${wakeupId}:${key}`,
    question: card.question,
    labels: options.map((option) => option.label),
    default: none ? "none" : at === undefined ? chosen : options[at]!.label,
    by,
    about,
    intent,
    now,
    ownerLevelAsked:
      (yield* wordOf({ orgId: lead.orgId, agentId: lead.agentId, wakeupId }))?.ownerLevel === true,
    wakeupId,
    detail: card.detail,
  });
  // Asked in a task's own turn, the card is about that task too: it can't close under it.
  const turn = { orgId: lead.orgId, agentId: lead.agentId, wakeupId };
  const plan =
    planned === undefined
      ? undefined
      : {
          ...planned,
          about: normaliseAbout([...planned.about, ...(yield* turnTaskKeys(turn))]),
        };
  const result = yield* (yield* AvalonLevelGate).ask(
    { ...lead, wakeupId },
    {
      ...asked,
      ...(plan === undefined ? {} : { untilAnswered: true as const }),
      chatId,
      clientMessageId: `${STORED_ID.ask}${wakeupId}:${key.slice(0, 32)}`,
    },
    plan === undefined
      ? undefined
      : (widget) =>
          Questions.recordAsk(plan, { widgetId: widget.widgetId, options }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
  );
  if (plan !== undefined)
    yield* reopenAsked({ ...turn, personId: plan.personId, about: plan.about });
  return plan === undefined
    ? {
        widgetId: result.widgetId,
        messageId: result.messageId,
        untaken: "group" as const,
        note: ChoiceCard.NOTHING_TIMED,
      }
    : {
        widgetId: result.widgetId,
        messageId: result.messageId,
        question: plan.questionId,
        by: DateTime.formatIso(DateTime.makeUnsafe(plan.dueAt)),
        untaken: plan.untaken,
        note: plan.note,
      };
});

const closeLegacyAsk = Effect.fn("Test.closeLegacyAsk")(function* (
  scope: McpInvocationScope,
  input: typeof LegacyCloseInput.Type,
) {
  const lead = yield* resolveLead(scope);
  const wakeupId = AvalonWakeupId.make(lead.wakeupId);
  const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
  const row = yield* Questions.readQuestion(lead.orgId, input.question);
  const asked =
    row === undefined || Option.isNone(lane)
      ? undefined
      : yield* Questions.personOfChat(lead.orgId, lane.value.chatId);
  // Its asker, or a turn in a chat with its person, finds it; only its asker closes it.
  if (row === undefined || (row.agentId !== lead.agentId && asked !== row.personId))
    return yield* new AvalonChatError({
      reason: "not_found",
      message:
        "No such open question of yours; your seat lists them. A card that asks someone and isn't your question has its own Dismiss for them; a Confirm card has its own Cancel.",
    });
  const services = Option.getOrThrow((yield* AvalonServer).services);
  const closed = yield* (yield* SqlClient.SqlClient).withTransaction(
    Questions.closeQuestion(
      {
        orgId: lead.orgId,
        agentId: lead.agentId,
        wakeupId,
        questionId: row.questionId,
        outcome: input.outcome,
        answer: input.answer,
        now: yield* Clock.currentTimeMillis,
      },
      Context.get(services, AvalonChatService),
      Context.get(services, AvalonEventQueue),
    ),
  );
  return {
    question: closed.questionId,
    state: closed.state,
    ...(!closed.changed || closed.note === undefined ? {} : { note: closed.note }),
  };
});

const capture = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.match(effect, {
    onSuccess: (value) => ({ ok: true, value: value as Record<string, unknown> }),
    onFailure: (value) => ({ ok: false, value: value as Record<string, unknown> }),
  });

export const legacyAskCall = Effect.fn("Test.legacyAskCall")(function* (
  scope: McpInvocationScope,
  name: string,
  args: unknown,
) {
  const legacy =
    name === "legacy_ask"
      ? capture(Effect.flatMap(decodeLegacyAsk(args), (input) => makeLegacyAsk(scope, input)))
      : name === "legacy_ask_close"
        ? capture(Effect.flatMap(decodeLegacyClose(args), (input) => closeLegacyAsk(scope, input)))
        : name === "legacy_ask_person"
          ? capture(
              Effect.gen(function* () {
                const lead = yield* resolveLead(scope);
                return yield* askPerson(
                  { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
                  yield* decodeLegacyPersonAsk(args),
                  { chat: yield* AvalonChatService, gate: yield* AvalonLevelGate },
                );
              }),
            )
          : undefined;
  if (legacy === undefined) return undefined;
  const result = yield* legacy;
  const text = yield* encodeLegacyResult(result.value).pipe(Effect.orDie);
  return { ok: result.ok, text, value: yield* decodeLegacyResult(text).pipe(Effect.orDie) };
});
