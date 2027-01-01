import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
  AvalonChatId,
  AvalonWakeupId,
  AvalonWidgetId,
  type AvalonChoicePicks,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEnginePublishCard } from "@t3tools/contracts/avalonEngine";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import type { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { cardHiddenFrom } from "../../chat/privateCards.ts";
import { turnChat } from "../../lead/Audience.ts";
import { AvalonLevelGate } from "../../lead/LevelGate.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { shortHash } from "../../shortHash.ts";
import { type CardPlan, sealPlans, type SpaceActFile } from "../../widgets/cardPlans.ts";
import type { Lead } from "../../work/leadWork.ts";
import { choiceCardState } from "../../widgets/choiceCard.ts";
import { isOwnChat } from "../service/ownAmounts.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import type { Cmd } from "../types.ts";
import { prepareActCard, resolveSpaceStore } from "./actCard.ts";
import { SpaceBuildHost, type Redraw } from "./build.ts";
import { cardText } from "./can.ts";
import type { ManageChange, Proposed } from "./govern.ts";
import { listed } from "./words.ts";

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Publish cards of one draft nobody has answered yet: a new ask replaces them. */
const unanswered = Effect.fn("SpacePublishCard.unanswered")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  draftId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT DISTINCT p.widget_id AS id
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND p.chat_id = ${chatId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'space_publish'
      AND json_extract(p.plan_json, '$.draftId') = ${draftId}`;
  return rows.map((row) => row.id);
});

/** The checks whose publish cards were all answered or closed, so nobody can tap one now. */
export const spentCards = Effect.fn("SpacePublishCard.spent")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    checkId: string;
  }>`SELECT json_extract(p.plan_json, '$.checkId') AS "checkId"
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND json_extract(p.plan_json, '$.kind') = 'space_publish'
    GROUP BY 1 HAVING SUM(w.closed_at IS NULL) = 0`;
  return new Set(rows.map((row) => row.checkId));
});

const questionOf = ({ backTo, isNew, name }: AvalonEnginePublishCard) =>
  backTo !== undefined
    ? `Go back to version ${backTo} of ${name}?`
    : `${isNew ? "Publish" : "Update"} ${name}?`;

/** Puts the publish card in the chat that asked, its button sealed to this draft and this check. */
export const postCard = Effect.fn("SpacePublishCard.post")(function* (
  lead: Lead,
  orgId: AvalonOrgId,
  card: AvalonEnginePublishCard,
  detail: string,
  more = false,
) {
  const { draftId, checkId, backTo, isNew } = card;
  const chat = yield* turnChat(lead);
  if (chat === undefined) return;
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* AvalonLevelGate;
  const chatId = AvalonChatId.make(chat.chatId);
  const older = yield* unanswered(orgId, chatId, draftId);
  const posted = yield* gate.ask(
    { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
    {
      chatId,
      spaceDraft: draftId,
      clientMessageId: `space-publish:${lead.wakeupId}:${checkId}${more ? ":more" : ""}`,
      question: questionOf(card),
      detail,
      options: [
        {
          label: backTo !== undefined ? "Go back" : isNew ? "Publish" : "Update",
          kind: "yes" as const,
        },
        { label: "Not now", kind: "no" as const },
      ],
    },
    (widget) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        sealPlans({
          orgId,
          chatId,
          widgetId: AvalonWidgetId.make(widget.widgetId),
          now,
          plans: [
            {
              optionId: "option-1",
              plan: { kind: "space_publish", draftId, checkId, ...(more ? { more } : {}) },
            },
          ],
        }),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  const replaced = older.filter((id) => id !== posted.widgetId);
  if (replaced.length) yield* gate.closeReplaced(lead, replaced, posted.widgetId);
});

/** Puts a change to a live Space in front of an owner: who may open it, or whether it runs. */
export const postManageCard = Effect.fn("SpaceManageCard.post")(function* (
  lead: Lead,
  orgId: AvalonOrgId,
  space: string,
  change: Extract<CardPlan, { readonly kind: "space_manage" }>["change"],
  shown: Proposed & { readonly picks?: AvalonChoicePicks },
) {
  const chat = yield* turnChat(lead);
  if (chat === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "There is no chat here to put the card in.",
    });
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* AvalonLevelGate;
  const chatId = AvalonChatId.make(chat.chatId);
  const { version, question, detail, yes, no, beside, also = [] } = shown;
  const giving = (roles: NonNullable<Proposed["also"]>) =>
    "role" in change && roles.length > 0 ? { ...change, beside: roles } : change;
  const taps =
    beside === undefined
      ? [{ label: yes, change: giving(also) }]
      : [
          { label: beside.yes, change: giving([...also, ...beside.roles]) },
          { label: beside.only, change: giving(also) },
        ];
  const which =
    "person" in change
      ? `${change.role}:${change.person}`
      : "plan" in change
        ? shortHash(toJson(change), 12)
        : "";
  // One plan of a person's subscriptions stands at a time: the newest.
  const older =
    change.do === "take_subscriptions"
      ? (yield* sql<{ id: string }>`SELECT DISTINCT p.widget_id AS id
          FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
          WHERE p.org_id = ${orgId} AND p.chat_id = ${chatId} AND w.closed_at IS NULL
            AND json_extract(p.plan_json, '$.change.do') = ${change.do}`).map((row) => row.id)
      : [];
  const posted = yield* gate.ask(
    { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
    {
      chatId,
      ...(shown.picks === undefined ? {} : { picks: shown.picks }),
      clientMessageId: `space-manage:${lead.wakeupId}:${space}:${change.do}:${which}`,
      question,
      detail,
      options: [
        ...taps.map(({ label }) => ({ label, kind: "yes" as const })),
        no === undefined
          ? { label: "Not now", kind: "no" as const }
          : { label: no, kind: "no" as const, refusal: "own_words" as const },
      ],
    },
    (widget) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        sealPlans({
          orgId,
          chatId,
          widgetId: AvalonWidgetId.make(widget.widgetId),
          now,
          plans: taps.map((one, at) => ({
            optionId: `option-${at + 1}`,
            plan: { kind: "space_manage" as const, space, version, change: one.change },
          })),
        }),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  const replaced = older.filter((id) => id !== posted.widgetId);
  if (replaced.length) yield* gate.closeReplaced(lead, replaced, posted.widgetId);
});

type CardChat = Pick<AvalonChatService["Service"], "closeReplaced" | "reviseChoice">;

/** The open cards of one check say what it says now. A tap on the older words is refused. */
const redrawIn = (orgId: AvalonOrgId, chat: CardChat, sql: SqlClient.SqlClient): Redraw =>
  Effect.fnUntraced(
    function* (was, { card, brief, itself }) {
      const open = yield* sql<{
        id: string;
        chatId: string;
        revision: number;
        more: number | null;
      }>`
      SELECT p.widget_id AS id, p.chat_id AS "chatId", w.revision,
        json_extract(p.plan_json, '$.more') AS more
      FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
      WHERE p.org_id = ${orgId} AND w.closed_at IS NULL
        AND json_extract(p.plan_json, '$.kind') = 'space_publish'
        AND json_extract(p.plan_json, '$.checkId') = ${was}`;
      const now = yield* Clock.currentTimeMillis;
      for (const { id, chatId, revision, more } of open) {
        const widgetId = AvalonWidgetId.make(id);
        const { draftId, checkId } = card;
        yield* chat.reviseChoice({
          orgId,
          widgetId,
          expectedRevision: revision,
          state: { question: questionOf(card), detail: cardText(brief, itself, card) },
          rebind: () =>
            sealPlans({
              orgId,
              chatId: AvalonChatId.make(chatId),
              widgetId,
              now,
              again: true,
              plans: [
                {
                  optionId: "option-1",
                  plan: {
                    kind: "space_publish",
                    draftId,
                    checkId,
                    ...(more ? { more: true } : {}),
                  },
                },
              ],
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        });
      }
    },
    (effect) =>
      Effect.catchCause(effect, (cause) =>
        Effect.logWarning("A waiting publish card couldn't be redrawn", Cause.pretty(cause)),
      ),
  );

/**
 * Closes every publish card whose tap would now publish nothing: its draft moved on, is live or is
 * gone. One the company moved under is checked `again`, and stays when it still passes.
 */
const closeUnfitCards = Effect.fn("SpacePublishCard.closeUnfit")(function* (
  orgId: AvalonOrgId,
  chat: Pick<AvalonChatService["Service"], "closeReplaced">,
  again: (draftId: string) => Effect.Effect<void>,
) {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return;
  const sql = yield* SqlClient.SqlClient;
  const open = yield* sql<{ id: string; draftId: string; checkId: string }>`SELECT DISTINCT
      p.widget_id AS id, json_extract(p.plan_json, '$.draftId') AS "draftId",
      json_extract(p.plan_json, '$.checkId') AS "checkId"
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'space_publish'`;
  for (const card of open) {
    const stands = yield* build.cardStands(orgId, card.draftId, card.checkId);
    if (stands === "open" || stands === "checking") continue;
    if (stands === "waiting") {
      yield* again(card.draftId);
      continue;
    }
    // Written again since it was read above, it answers to another check and stays.
    const same = yield* sql`SELECT 1 FROM avalon_card_plans
      WHERE org_id = ${orgId} AND widget_id = ${card.id}
        AND json_extract(plan_json, '$.checkId') = ${card.checkId}`;
    if (same.length === 0) continue;
    yield* chat.closeReplaced({
      orgId,
      widgetId: AvalonWidgetId.make(card.id),
      outcome:
        stands === "live"
          ? { title: "Published", text: "Published on its own page." }
          : stands === "gone"
            ? { title: "Discarded", text: "It was discarded." }
            : {
                title: "Out of date",
                text: `${stands === "overtaken" ? "Another Space" : "It"} changed after this card. Open it under Spaces to publish it.`,
              },
    });
  }
});

/**
 * Runs it once now, then after every draft saved or discarded and every change to a Space. A draft
 * asked about only in the app has its card put right the same way once another Space goes live.
 */
export const followPublishCards = Effect.fn("SpacePublishCard.follow")(function* (
  orgId: AvalonOrgId,
  chat: CardChat,
) {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return;
  const sql = yield* SqlClient.SqlClient;
  const redraw = redrawIn(orgId, chat, sql);
  const { seq, definition } = yield* build.store.company(orgId);
  const scope = yield* Effect.scope;
  // One at a time, or two passes close the same card.
  const closing = yield* Semaphore.make(1);
  const again = (draftId: string) =>
    build.recheck(orgId, draftId, redraw).pipe(
      Effect.andThen(closing.withPermit(closeUnfitCards(orgId, chat, () => Effect.void))),
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catchCause((cause) =>
        Effect.logWarning("A waiting publish card couldn't be checked again", Cause.pretty(cause)),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  let looked = definition;
  const pass = Effect.gen(function* () {
    yield* closing.withPermit(closeUnfitCards(orgId, chat, again));
    const company = yield* build.store.company(orgId);
    if (company.definition === looked) return;
    looked = company.definition;
    yield* Effect.forEach(yield* build.waiting(orgId), again, { discard: true });
  });
  yield* build.outgrown(orgId).pipe(Stream.runForEach(again), Effect.forkIn(scope));
  yield* Stream.succeed(undefined).pipe(
    Stream.concat(Stream.merge(build.store.changes(orgId, seq ?? 0), build.draftsMoved)),
    // While one pass runs, any number of changes ask for one more.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach(() =>
      pass.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon could not close old publish cards", Cause.pretty(cause)),
        ),
      ),
    ),
  );
}, Effect.scoped);

const offNow = new AvalonChatError({
  reason: "unavailable",
  message: "Spaces are unavailable right now.",
});
/** An owner's tap on that card. Whoever taps is asked again whether they are an owner. */
export const manageFromCard = Effect.fn("SpaceManageCard.manage")(function* (
  tap: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId },
  plan: { readonly space: string; readonly version: number; readonly change: ManageChange },
) {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return yield* offNow;
  const { orgId, personId } = tap;
  const asker = { orgId, personId, owner: yield* ownerLevel(orgId, personId) };
  return yield* build.manage(asker, plan.space, plan.version, plan.change).pipe(
    Effect.catchTags({
      AvalonChatError: (error) =>
        Effect.succeed({ title: "Nothing changed", text: error.message, refused: true as const }),
    }),
  );
});

/** An owner's tap on a publish card. A tap that no longer fits publishes nothing and says why. */
export const publishFromCard = Effect.fn("SpacePublishCard.publish")(function* (
  tap: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly chatId: string;
  },
  plan: { readonly draftId: string; readonly checkId: string; readonly more?: boolean | undefined },
) {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return yield* offNow;
  const { orgId, personId } = tap;
  const asker = { orgId, personId, owner: yield* ownerLevel(orgId, personId) };
  const sql = yield* SqlClient.SqlClient;
  const others = yield* sql`SELECT 1 FROM avalon_card_plans p
    JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND p.chat_id = ${tap.chatId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'space_publish'
      AND json_extract(p.plan_json, '$.draftId') <> ${plan.draftId} LIMIT 1`;
  const { draftId, checkId } = plan;
  return yield* build.publishInChat(asker, { draftId, checkId }).pipe(
    Effect.map((card) => ({
      title: card.version === 1 ? `${card.name} is live` : `${card.name} is updated`,
      text:
        card.asks === undefined
          ? "It is under Spaces."
          : "Only owners can open it until you share it.",
      // A new Space opens, or one that asks who gets it. After an update, while its agent carries
      // on here, or with another card to tap, whoever tapped stays in the chat.
      ...(plan.more === true || (card.asks === undefined && (card.version > 1 || others.length > 0))
        ? {}
        : {
            space: card.space,
            ...(card.asks === undefined ? {} : { unheld: card.asks }),
          }),
    })),
    Effect.catchTags({
      AvalonChatError: (error) =>
        // Checked again right now, it can still be tapped after that, so the card isn't answered.
        error.reason === "unavailable"
          ? Effect.fail(error)
          : Effect.succeed({ title: "Not published", text: error.message, refused: true as const }),
    }),
  );
});

/**
 * Puts a `space_act` card in the chat, sealed to the exact commands, records and Space versions.
 * Its words are the asker's own view, so the caller has already refused a chat others read.
 */
export const postActCard = Effect.fn("SpaceActCard.post")(function* (
  lead: Lead,
  orgId: AvalonOrgId,
  input: {
    readonly askerId: AvalonPersonId;
    readonly commands: ReadonlyArray<Cmd>;
    readonly files?: ReadonlyArray<SpaceActFile>;
    readonly more?: true | undefined;
  },
) {
  const { askerId, commands, files = [], more } = input;
  const chat = yield* turnChat(lead);
  if (chat === undefined)
    return yield* new AvalonChatError({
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
    ownChat: yield* isOwnChat(orgId, chat.chatId),
  });
  const { question, detail, button, line } = prepared;
  const asks = {
    question,
    detail,
    options: [
      { label: button, kind: "yes" as const },
      { label: "Not now", kind: "no" as const },
    ],
    actions: [{ label: button, line }, undefined],
  };
  // The chat would hide this card from the one person it waits for.
  if (!owner) {
    const shut = yield* cardHiddenFrom({
      orgId,
      personId: askerId,
      isOwner: false,
      card: choiceCardState(asks),
      ask: undefined,
      plans: [prepared.plan],
    }).pipe(Effect.provideService(SpaceRecords, yield* resolveSpaceStore));
    if (shut !== undefined)
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: `Nothing was saved, and no card was posted: ${shut}. Save the rest without it, and ask them to add this one themselves with the buttons in ${listed(prepared.plan.spaces.map((one) => one.name))}.`,
      });
  }
  const plan = more === true ? { ...prepared.plan, more } : prepared.plan;
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* AvalonLevelGate;
  const chatId = AvalonChatId.make(chat.chatId);
  const seal = shortHash(
    toJson([
      plan.commands,
      plan.revs.map((one) => [one.id, one.rev]),
      plan.spaces.map((one) => one.version),
    ]),
    12,
  );
  const widget = yield* gate.ask(
    { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
    {
      chatId,
      clientMessageId: `space-act:${lead.wakeupId}:${seal}`,
      ...asks,
    },
    (posted) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        sealPlans({
          orgId,
          chatId,
          widgetId: AvalonWidgetId.make(posted.widgetId),
          now,
          plans: [{ optionId: "option-1", plan }],
          ...(more === true ? { again: true as const } : {}),
        }),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  return { widget, prepared };
});
