import {
  KinChatError,
  type KinEngineDraftView,
  type KinEnginePublishCard,
  type KinOrgId,
  type KinPersonId,
  KinChatId,
  KinWakeupId,
  KinWidgetId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinChatService } from "../../chat/KinChatServiceKey.ts";
import { turnChat } from "../../lead/Audience.ts";
import { KinLevelGate } from "../../lead/LevelGate.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { shortHash } from "../../shortHash.ts";
import { sealPlans, type SpaceActFile } from "../../widgets/cardPlans.ts";
import type { Lead } from "../../work/leadWork.ts";
import type { Cmd } from "../types.ts";
import { prepareActCard } from "./actCard.ts";
import { canText } from "./can.ts";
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

/**
 * Closes the cards that still ask for what is live now, in whichever chat. Publishing from a
 * draft's own page answers them too, and so does publishing another draft that carried theirs.
 */
export const closeLive = Effect.fn("SpacePublishCard.closeLive")(function* <E, R>(
  orgId: KinOrgId,
  draft: (draftId: string) => Effect.Effect<Pick<KinEngineDraftView, "live" | "name">, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* KinChatService;
  const open = yield* sql<{ id: string; draftId: string }>`
    SELECT DISTINCT p.widget_id AS id, json_extract(p.plan_json, '$.draftId') AS draftId
    FROM kin_card_plans p JOIN kin_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'space_publish'`;
  for (const [draftId, cards] of Map.groupBy(open, (one) => one.draftId)) {
    const { live, name } = yield* draft(draftId);
    if (live !== true) continue;
    for (const { id } of cards)
      yield* chat.closeReplaced({
        orgId,
        widgetId: KinWidgetId.make(id),
        outcome: { title: `${name} is live`, text: "It was published from its own page." },
      });
  }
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
        const { draftId, checkId, question, backTo, can } = card;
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
            question: !more
              ? what
              : question !== undefined || can !== undefined
                ? `${card.name}: is this right?`
                : `${card.name}: is this who should see it?`,
            // The question comes last, right above its answers.
            detail: [
              card.lines.join("\n"),
              ...(can === undefined ? [] : [canText(can)]),
              ...(question === undefined ? [] : [question.ask]),
            ].join("\n\n"),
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
    /** Roles of other Spaces it can give in the same tap, or leave out. */
    readonly beside?:
      | {
          readonly yes: string;
          readonly only: string;
          readonly roles: NonNullable<Extract<ManageChange, { readonly role: string }>["beside"]>;
        }
      | undefined;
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
  const { version, question, detail, yes, beside } = shown;
  const taps =
    beside === undefined || !("role" in change)
      ? [{ label: yes, change }]
      : [
          { label: beside.yes, change: { ...change, beside: beside.roles } },
          { label: beside.only, change },
        ];
  const which = "person" in change ? `${change.role}:${change.person}` : "";
  yield* gate.ask(
    { ...lead, wakeupId: KinWakeupId.make(lead.wakeupId) },
    {
      chatId,
      clientMessageId: `space-manage:${lead.wakeupId}:${space}:${change.do}:${which}`,
      question,
      detail,
      options: [
        ...taps.map(({ label }) => ({ label, kind: "yes" as const })),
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
          plans: taps.map((one, at) => ({
            optionId: `option-${at + 1}`,
            plan: { kind: "space_manage" as const, space, version, change: one.change },
          })),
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
      ? {
          title: `${card.name} is live`,
          text:
            card.asks === undefined
              ? "Open it from Spaces."
              : "Only owners can open it now. To give it to people, open it, then Who can open it.",
          ...(card.asks === undefined ? {} : { unheld: card.asks }),
        }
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

/**
 * Puts a `space_act` card in the chat, sealed to the exact commands, records and Space versions.
 * Its words are the asker's own view, so the caller has already refused a chat others read.
 */
export const postActCard = Effect.fn("SpaceActCard.post")(function* (
  lead: Lead,
  orgId: KinOrgId,
  input: {
    readonly askerId: KinPersonId;
    readonly commands: ReadonlyArray<Cmd>;
    readonly files?: ReadonlyArray<SpaceActFile>;
  },
) {
  const { askerId, commands, files = [] } = input;
  const chat = yield* turnChat(lead);
  if (chat === undefined)
    return yield* new KinChatError({
      reason: "invalid_state",
      message: "There is no chat here to put the card in.",
    });
  const owner = yield* ownerLevel(orgId, askerId);
  const prepared = yield* prepareActCard({
    orgId,
    askerId,
    owner,
    draw: {
      agentId: lead.agentId,
      wakeupId: lead.wakeupId,
      ceiling: owner ? "owner" : "team",
      people: [askerId],
      askers: [askerId],
    },
    commands,
    files,
  });
  const { plan, question, detail, button, line } = prepared;
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* KinLevelGate;
  const chatId = KinChatId.make(chat.chatId);
  const seal = shortHash(
    toJson([
      plan.commands,
      plan.revs.map((one) => [one.id, one.rev]),
      plan.spaces.map((one) => one.version),
    ]),
    12,
  );
  const widget = yield* gate.ask(
    { ...lead, wakeupId: KinWakeupId.make(lead.wakeupId) },
    {
      chatId,
      clientMessageId: `space-act:${lead.wakeupId}:${seal}`,
      question,
      detail,
      options: [
        { label: button, kind: "yes" as const },
        { label: "Not now", kind: "no" as const },
      ],
      actions: [{ label: button, line }, undefined],
    },
    (posted) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        sealPlans({
          orgId,
          chatId,
          widgetId: KinWidgetId.make(posted.widgetId),
          now,
          plans: [{ optionId: "option-1", plan }],
        }),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  return { widget, prepared };
});
