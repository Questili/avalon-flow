import {
  KinChatError,
  type KinEnginePublishCard,
  type KinOrgId,
  type KinPersonId,
  KinChatId,
  KinWakeupId,
  KinWidgetId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { turnChat } from "../../lead/Audience.ts";
import { KinLevelGate } from "../../lead/LevelGate.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { shortHash } from "../../shortHash.ts";
import {
  sealPlans,
  type CardDraw,
  type SpaceActCmd,
  type SpaceActPlan,
} from "../../widgets/cardPlans.ts";
import type { Lead } from "../../work/leadWork.ts";
import {
  checkActPlan,
  prepareActCard,
  reprepareStaleAct,
  runActPlan,
  type PreparedActCard,
} from "./actCard.ts";
import { DIFFERENT_ANSWER, SpaceBuildHost } from "./build.ts";
import type { ManageChange } from "./govern.ts";

/** Publish cards of one draft nobody has answered yet: a new ask replaces them. */
const unanswered = Effect.fn("SpacePublishCard.unanswered")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
  draftId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT DISTINCT p.widget_id AS id
    FROM kin_card_plans p JOIN kin_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND p.chat_id = ${chatId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'space_publish'
      AND json_extract(p.plan_json, '$.draftId') = ${draftId}`;
  return rows.map((row) => row.id);
});

/** Puts each publish card in the chat that asked, its buttons sealed to this draft and this check. */
export const postCards = Effect.fn("SpacePublishCard.post")(function* (
  lead: Lead,
  orgId: KinOrgId,
  cards: ReadonlyArray<KinEnginePublishCard>,
) {
  const chat = yield* turnChat(lead);
  if (chat === undefined) return;
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* KinLevelGate;
  const chatId = KinChatId.make(chat.chatId);
  const [first] = cards;
  if (first === undefined) return;
  const older = yield* unanswered(orgId, chatId, first.draftId);
  const posted = yield* sql.withTransaction(
    Effect.forEach(cards, (card, at) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const { draftId, checkId, question, backTo } = card;
        const what =
          backTo === undefined
            ? `Publish ${card.name}?`
            : `Go back to version ${backTo} of ${card.name}?`;
        const answers = question?.answers ?? [];
        const more = at < cards.length - 1;
        return yield* gate.ask(
          { ...lead, wakeupId: KinWakeupId.make(lead.wakeupId) },
          {
            chatId,
            spaceDraft: draftId,
            clientMessageId: `space-publish:${lead.wakeupId}:${checkId}`,
            question: more ? `${card.name}: is this who should see it?` : what,
            // The question comes last, right above its answers.
            detail: [card.lines.join("\n"), ...(question === undefined ? [] : [question.ask])].join(
              "\n\n",
            ),
            options: [
              ...(answers.length
                ? answers.map((label) => ({ label }))
                : [{ label: more ? "Right" : "Publish", kind: "yes" as const }]),
              { label: "Not now", kind: "no" as const },
            ],
          },
          (widget) =>
            sealPlans({
              orgId,
              chatId,
              widgetId: KinWidgetId.make(widget.widgetId),
              now,
              plans: (answers.length ? answers : [undefined]).map((answer, index) => ({
                optionId: `option-${index + 1}`,
                plan: {
                  kind: "space_publish" as const,
                  draftId,
                  checkId,
                  ...(answer === undefined ? {} : { answer }),
                },
              })),
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        );
      }),
    ),
  );
  const replaced = older.filter((id) => !posted.some((widget) => widget.widgetId === id));
  if (replaced.length) yield* gate.closeReplaced(lead, replaced, posted[0]?.widgetId);
});

/** Puts a change to a live Space in front of an owner: who may open it, or whether it runs. */
export const postManageCard = Effect.fn("SpaceManageCard.post")(function* (
  lead: Lead,
  orgId: KinOrgId,
  space: string,
  change: ManageChange,
  shown: {
    readonly version: number;
    readonly question: string;
    readonly detail: string;
    readonly yes: string;
  },
) {
  const chat = yield* turnChat(lead);
  if (chat === undefined)
    return yield* new KinChatError({
      reason: "invalid_state",
      message: "There is no chat here to put the card in.",
    });
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* KinLevelGate;
  const chatId = KinChatId.make(chat.chatId);
  const { version, question, detail, yes } = shown;
  const which = "person" in change ? `${change.role}:${change.person}` : "";
  yield* gate.ask(
    { ...lead, wakeupId: KinWakeupId.make(lead.wakeupId) },
    {
      chatId,
      clientMessageId: `space-manage:${lead.wakeupId}:${space}:${change.do}:${which}`,
      question,
      detail,
      options: [
        { label: yes, kind: "yes" as const },
        { label: "Not now", kind: "no" as const },
      ],
    },
    (widget) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        sealPlans({
          orgId,
          chatId,
          widgetId: KinWidgetId.make(widget.widgetId),
          now,
          plans: [
            {
              optionId: "option-1",
              plan: { kind: "space_manage" as const, space, version, change },
            },
          ],
        }),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
});

const offNow = new KinChatError({
  reason: "unavailable",
  message: "Spaces are unavailable right now.",
});
/** An owner's tap on that card. Whoever taps is asked again whether they are an owner. */
export const manageFromCard = Effect.fn("SpaceManageCard.manage")(function* (
  tap: { readonly orgId: KinOrgId; readonly personId: KinPersonId },
  plan: { readonly space: string; readonly version: number; readonly change: ManageChange },
) {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return yield* offNow;
  const { orgId, personId } = tap;
  const asker = { orgId, personId, owner: yield* ownerLevel(orgId, personId) };
  return yield* build.manage(asker, plan.space, plan.version, plan.change).pipe(
    Effect.catchTags({
      KinChatError: (error) =>
        Effect.succeed({ title: "Nothing changed", text: error.message, refused: true as const }),
    }),
  );
});

/** An owner's tap on a publish card. A tap that no longer fits publishes nothing and says why. */
export const publishFromCard = Effect.fn("SpacePublishCard.publish")(function* (
  tap: { readonly orgId: KinOrgId; readonly personId: KinPersonId },
  plan: {
    readonly draftId: string;
    readonly checkId: string;
    readonly answer?: string | undefined;
  },
) {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return yield* offNow;
  const { orgId, personId } = tap;
  const asker = { orgId, personId, owner: yield* ownerLevel(orgId, personId) };
  return yield* Effect.gen(function* () {
    const card = yield* build.publish(asker, {
      draftId: plan.draftId,
      checkId: plan.checkId,
      ...(plan.answer === undefined ? {} : { answer: plan.answer }),
    });
    const draft = yield* build.draft(asker, plan.draftId);
    return draft.card === null
      ? { title: `${card.name} is live`, text: "Open it from Spaces." }
      : { title: "Noted", text: "One more card to read, then it goes live." };
  }).pipe(
    Effect.catchTags({
      KinChatError: (error) =>
        Effect.succeed({
          title:
            error.message === DIFFERENT_ANSWER
              ? "Not published: it gives a different answer"
              : "Not published",
          text: error.message,
          refused: true as const,
        }),
    }),
  );
});

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const postPreparedActCard = Effect.fn("SpaceActCard.postPrepared")(function* (
  lead: Lead,
  orgId: KinOrgId,
  prepared: PreparedActCard,
  options?: { readonly intro?: string; readonly replaceWidgetId?: string },
) {
  const chat = yield* turnChat(lead);
  if (chat === undefined)
    return yield* new KinChatError({
      reason: "invalid_state",
      message: "There is no chat here to put the card in.",
    });
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* KinLevelGate;
  const chatId = KinChatId.make(chat.chatId);
  const tag = shortHash(
    toJson([
      prepared.plan.commands,
      prepared.plan.revs.map((r) => r.rev),
      prepared.plan.spaces.map((s) => s.version),
      options?.intro ?? "",
    ]),
    12,
  );
  const widget = yield* gate.ask(
    { ...lead, wakeupId: KinWakeupId.make(lead.wakeupId) },
    {
      chatId,
      clientMessageId: `space-act:${lead.wakeupId}:${tag}`,
      question: prepared.question,
      detail: prepared.detail,
      options: [
        { label: prepared.button, kind: "yes" as const },
        { label: "Not now", kind: "no" as const },
      ],
      actions: [{ label: prepared.button, line: prepared.line }, undefined],
    },
    (posted) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        sealPlans({
          orgId,
          chatId,
          widgetId: KinWidgetId.make(posted.widgetId),
          now,
          plans: [{ optionId: "option-1", plan: prepared.plan }],
        }),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  if (options?.replaceWidgetId !== undefined && options.replaceWidgetId !== widget.widgetId)
    yield* gate.closeReplaced(lead, [options.replaceWidgetId], widget.widgetId);
  return { widget, prepared };
});

/** Puts a `space_act` proposal card in the chat, sealed to the exact commands, record revs and Space versions. */
export const postActCard = Effect.fn("SpaceActCard.post")(function* (
  lead: Lead,
  orgId: KinOrgId,
  input: {
    readonly askerId: KinPersonId;
    readonly commands: ReadonlyArray<SpaceActCmd>;
    readonly parse?: boolean;
    readonly intro?: string;
    readonly replaceWidgetId?: string;
  },
) {
  const owner = yield* ownerLevel(orgId, input.askerId);
  const draw: CardDraw = {
    agentId: lead.agentId,
    wakeupId: lead.wakeupId,
    ceiling: owner ? "owner" : "team",
    people: [input.askerId],
    askers: [input.askerId],
  };
  const prepared = yield* prepareActCard({
    orgId,
    askerId: input.askerId,
    owner,
    draw,
    commands: input.commands,
    ...(input.parse === undefined ? {} : { parse: input.parse }),
    ...(input.intro === undefined ? {} : { intro: input.intro }),
  });
  return yield* postPreparedActCard(lead, orgId, prepared, {
    ...(input.intro === undefined ? {} : { intro: input.intro }),
    ...(input.replaceWidgetId === undefined ? {} : { replaceWidgetId: input.replaceWidgetId }),
  });
});

/**
 * Handles a tap on a `space_act` card. Refuses unauthorized tappers (leaving the card open);
 * if a record or Space changed underneath, says what changed and — when `reask` is provided and
 * the act still fits the updated state — posts a fresh sealed card so the person can confirm again.
 */
export const actFromCard = Effect.fn("SpaceActCard.tap")(function* (
  tap: {
    readonly orgId: KinOrgId;
    readonly personId: KinPersonId;
    readonly widgetId: string;
  },
  plan: SpaceActPlan,
  options?: { readonly reask?: { readonly lead: Lead } },
) {
  const owner = yield* ownerLevel(tap.orgId, tap.personId);
  const verdict = yield* checkActPlan({ ...tap, owner }, plan);
  if (!verdict.ok) {
    if (options?.reask !== undefined) {
      const fresh = yield* reprepareStaleAct({
        orgId: tap.orgId,
        tapperId: tap.personId,
        owner,
        plan,
        changedWhy: verdict.why,
      });
      if (Option.isSome(fresh)) {
        const posted = yield* postPreparedActCard(options.reask.lead, tap.orgId, fresh.value, {
          intro: verdict.why,
        }).pipe(Effect.option);
        if (Option.isSome(posted)) {
          return {
            title: "Nothing was done",
            text: `${verdict.why}, so nothing was done. A new card is below with the updated details.`,
            refused: true as const,
            reasked: posted.value,
          };
        }
      }
    }
    return {
      title: "Nothing was done",
      text: verdict.text,
      refused: true as const,
    };
  }
  const done = yield* runActPlan({ ...tap, owner }, plan);
  return done.outcome;
});
