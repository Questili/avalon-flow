import { isSealed } from "../replay/sealed.ts";
import {
  KIN_SOCIAL_PACK_CARD,
  KIN_SOCIAL_PACK_CARD_ACTIONS,
  KIN_SOCIAL_WEEK_CARD,
  KIN_SOCIAL_WEEK_CARD_ACTIONS,
  EnvironmentAuthorizationError,
  KinChatError,
  KinChatId,
  KinMessageId,
  KinPersonId,
  KinSocialPackCard,
  KinSocialWeekCard,
  KinWidgetId,
  type KinAgentId,
  type KinOrgId,
  type KinSocialCardPost,
  type KinSocialMedia,
  type KinSocialPackCardAction,
  type KinSocialWeekCardAction,
  type KinWidget,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError, type SqlError } from "effect/sql/SqlError";

import { resolveAttachmentRelativePath } from "../../attachmentPaths.ts";
import {
  attachmentFileExtension,
  createAttachmentId,
  parseAttachmentFileExtension,
  resolveAttachmentPathById,
} from "../../attachmentStore.ts";
import { ServerConfig } from "../../config.ts";
import { KIN_ATTACHMENT_ID_PREFIX, keptFileId } from "../chat/attachmentIds.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { effectiveAudience, turnChat } from "../lead/Audience.ts";
import { chatShared, readableFrom } from "../chat/sharing.ts";
import { isOwnerLevelSql } from "../people/KinAccess.ts";
import { textLocale, type TextClock } from "../work/companyProfile.ts";
import { ownerZone } from "../work/recordRows.ts";
import {
  accountsOf,
  digestOf,
  GIVE_UP_READING_MS,
  mediaOf,
  outcomeUnknown,
  ownerLevelGroup,
  postById,
  postsOfCard,
  UNDO_CLOSES_MS,
  whenLabel,
  type GroupRow,
  type PostRow,
} from "./rows.ts";
import { iso } from "../dayText.ts";
import { payloadHashOf } from "../operations/ActionGateway.ts";
import * as Operations from "../operations/Operations.ts";

/**
 * The owner's cards for Social: one per group a week, built from Kin's stored drafts and the
 * service's own account names, never from an agent's words; and a ready-to-post pack for what
 * Kin can't post itself. Taps run here, in the tap's transaction; the scheduler does the calls.
 */

/** What older clients show, and the only words a push carries. */
const WEEK_TEXT = "Social has posts for you to look at. Open Avalon Flow to confirm them.";
const PACK_TEXT = "Social made a ready-to-post pack. Open Avalon Flow to copy it.";

const decodeWeek = Schema.decodeUnknownEffect(KinSocialWeekCard);
const decodePack = Schema.decodeUnknownEffect(KinSocialPackCard);
export const readWeek = Schema.decodeUnknownOption(KinSocialWeekCard);
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

const isWeekAction = (actionId: string): actionId is KinSocialWeekCardAction =>
  KIN_SOCIAL_WEEK_CARD_ACTIONS.some((action) => action === actionId);
const isPackAction = (actionId: string): actionId is KinSocialPackCardAction =>
  KIN_SOCIAL_PACK_CARD_ACTIONS.some((action) => action === actionId);

const ownerLevelAwaiting = Effect.fn("KinSocialCards.awaiting")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const awaiting = yield* sql<{ personId: KinPersonId }>`SELECT m.person_id AS "personId"
    FROM kin_chat_members m JOIN kin_chats c USING (org_id, chat_id)
    JOIN kin_people p USING (org_id, person_id)
    WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND c.archived_at IS NULL
      AND m.principal_kind = 'person' AND m.left_at IS NULL
      AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}
    ORDER BY m.person_id`;
  return awaiting.map(({ personId }) => personId);
});

const ownerCardTarget = Effect.fn("KinSocialCards.target")(function* (turn: {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly wakeupId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const lane = yield* turnChat(turn);
  const refused = new KinChatError({
    reason: "not_allowed",
    message: "Social's cards need a chat only the owner or co-owners read.",
  });
  if (lane === undefined || (yield* effectiveAudience(turn)) !== "owner_only")
    return yield* refused;
  const chatId = KinChatId.make(lane.chatId);
  const awaiting = yield* ownerLevelAwaiting(turn.orgId, chatId);
  if (awaiting.length === 0 || (yield* chatShared(sql, { orgId: turn.orgId, chatId })))
    return yield* refused;
  return { chatId, awaiting };
});

/** One post as the card shows it: the account as the service named it, the time in his zone. */
const cardPost = (
  post: PostRow,
  group: GroupRow | undefined,
  clock: TextClock,
  now: number,
  media: KinSocialMedia | null,
): KinSocialCardPost | undefined => {
  const account =
    group === undefined
      ? undefined
      : accountsOf(group).find((one) => one.accountId === post.accountId);
  if (account === undefined) return undefined;
  const delivery =
    post.state === "scheduled" && post.servicePostId === null ? "scheduling" : post.state;
  const state =
    delivery === "draft" || delivery === "discarded" || delivery === "ready" ? "removed" : delivery;
  const unknown = outcomeUnknown(post);
  const undoable =
    (state === "scheduled" || state === "scheduling") && post.atMs - UNDO_CLOSES_MS > now;
  return {
    postId: post.postId,
    account,
    caption: post.caption,
    media,
    at: iso(post.atMs),
    when: whenLabel(post.atMs, clock),
    state,
    ...(unknown ? { outcomeUnknown: true } : {}),
    ...(unknown && (post.state === "scheduled" || post.state === "undoing")
      ? { checksUntil: iso(Math.max(post.atMs, post.confirmedAt ?? 0) + GIVE_UP_READING_MS) }
      : {}),
    url: post.url,
    reason:
      post.reason ??
      ((state === "scheduled" || state === "scheduling") && !undoable && !unknown
        ? "It goes out in a few minutes; Undo has closed."
        : null),
    undoUntil: undoable ? iso(post.atMs - UNDO_CLOSES_MS) : null,
  };
};

/** The card's state, as the stored rows and the group say it is now. */
const weekState = Effect.fn("KinSocialCards.weekState")(function* (
  orgId: KinOrgId,
  cardId: string,
  previous: Pick<
    KinSocialWeekCard,
    "groupId" | "group" | "title" | "confirmedAt" | "clientReview" | "replaced" | "posts"
  >,
  copied = new Map<string, KinSocialMedia>(),
) {
  const now = yield* Clock.currentTimeMillis;
  const clock = { zone: yield* ownerZone(orgId), locale: yield* textLocale(orgId) };
  const group = yield* ownerLevelGroup(orgId, previous.groupId);
  const rows = yield* postsOfCard(orgId, cardId);
  const shown = new Map(previous.posts.map((post) => [post.postId, post.media]));
  const posts = rows.flatMap((row) => {
    const source = mediaOf(row);
    const media =
      shown.get(row.postId) ??
      (source === null ? null : (copied.get(source.attachmentId) ?? source));
    return cardPost(row, group, clock, now, media) ?? [];
  });
  const proposed = rows.filter((row) => row.state === "proposed");
  return {
    text: WEEK_TEXT,
    groupId: previous.groupId,
    group: previous.group,
    title: previous.title,
    posts,
    digest: previous.confirmedAt !== null || proposed.length === 0 ? null : digestOf(proposed),
    confirmedAt: previous.confirmedAt,
    clientReview: previous.clientReview,
    replaced: previous.replaced,
  } satisfies KinSocialWeekCard;
});

/** Rebuilds a card from its rows and tells open screens; a closed card stays as it was. */
export const refreshWeekCard = Effect.fn("KinSocialCards.refresh")(function* (
  orgId: KinOrgId,
  cardId: string,
  change: (card: KinSocialWeekCard) => KinSocialWeekCard = (card) => card,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const found = yield* repo.getWidget({ orgId, widgetId: KinWidgetId.make(cardId) });
  if (Option.isNone(found) || (yield* chatShared(sql, found.value))) return;
  const card = change(yield* decodeWeek(found.value.state));
  const state = yield* weekState(orgId, cardId, card);
  const done = state.posts.every((post) => ["removed", "cancelled", "posted"].includes(post.state));
  const at = iso(yield* Clock.currentTimeMillis);
  const widget = yield* repo.updateWidget({
    ...found.value,
    audience: "owner",
    state,
    awaiting: state.digest === null || state.replaced ? [] : found.value.awaiting,
    expectedRevision: found.value.revision,
    closedAt: state.replaced || (done && state.confirmedAt !== null) ? at : null,
    updatedAt: at,
  });
  yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId, widget }));
  return widget;
});

/** Refreshes a card after a scheduled post is edited in place, reopening Confirm on that same card. */
export const refreshEditedPostCard = Effect.fn("KinSocialCards.refreshEditedPost")(function* (
  orgId: KinOrgId,
  cardId: string,
  editedMedia?: { readonly postId: string; readonly media: KinSocialMedia | null },
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const found = yield* repo.getWidget({ orgId, widgetId: KinWidgetId.make(cardId) });
  if (Option.isNone(found) || (yield* chatShared(sql, found.value))) return;
  const decoded = yield* decodeWeek(found.value.state);
  const nextMedia =
    editedMedia === undefined
      ? undefined
      : editedMedia.media === null
        ? null
        : yield* showFile(found.value, editedMedia.media);
  const card: KinSocialWeekCard = {
    ...decoded,
    confirmedAt: null,
    posts:
      editedMedia === undefined
        ? decoded.posts
        : decoded.posts.map((post) =>
            post.postId === editedMedia.postId ? { ...post, media: nextMedia ?? null } : post,
          ),
  };
  const state = yield* weekState(orgId, cardId, card);
  const awaiting =
    state.digest === null || state.replaced
      ? []
      : found.value.awaiting.length > 0
        ? found.value.awaiting
        : yield* ownerLevelAwaiting(orgId, found.value.chatId);
  const done = state.posts.every((post) => ["removed", "cancelled", "posted"].includes(post.state));
  const at = iso(yield* Clock.currentTimeMillis);
  const widget = yield* repo.updateWidget({
    ...found.value,
    audience: "owner",
    state,
    awaiting,
    expectedRevision: found.value.revision,
    closedAt: state.replaced || (done && state.confirmedAt !== null) ? at : null,
    updatedAt: at,
  });
  yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId, widget }));
  return widget;
});

/**
 * In one transaction: the group's next card in the turn's owner-level chat, its drafts on it
 * as proposed, and the group's older open card closed as replaced.
 */
export const writeWeekCard = Effect.fn("KinSocialCards.writeWeek")(function* (input: {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly wakeupId: string;
  readonly group: GroupRow;
  readonly drafts: ReadonlyArray<PostRow>;
  readonly title: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const { chatId, awaiting } = yield* ownerCardTarget(input);
  const now = yield* Clock.currentTimeMillis;
  const at = iso(now);
  const older = yield* sql<{ cardId: string }>`SELECT DISTINCT card_id AS "cardId"
    FROM kin_social_posts WHERE org_id = ${input.orgId} AND group_id = ${input.group.groupId}
      AND card_id IS NOT NULL AND state = 'proposed' ORDER BY card_id`;
  const widgetId = KinWidgetId.make(`kin-social:${input.group.groupId}:${now.toString(36)}`);
  const message = yield* repo.insertMessage({
    orgId: input.orgId,
    chatId,
    audience: "owner",
    messageId: KinMessageId.make(widgetId),
    author: { _tag: "system" },
    kind: "system",
    body: WEEK_TEXT,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: at,
    editedAt: null,
  });
  const media = new Map<string, KinSocialMedia>();
  for (const row of input.drafts) {
    const source = mediaOf(row);
    if (source !== null && !media.has(source.attachmentId))
      media.set(source.attachmentId, yield* showFile(message, source));
  }
  const ids = input.drafts.map((draft) => draft.postId);
  yield* sql`UPDATE kin_social_posts SET state = 'proposed', card_id = ${widgetId},
      updated_at = ${now}
    WHERE org_id = ${input.orgId} AND post_id IN ${sql.in(ids)}`;
  const card = yield* weekState(
    input.orgId,
    widgetId,
    {
      groupId: input.group.groupId,
      group: { kind: input.group.partyId === null ? "own" : "client", label: input.group.label },
      title: input.title,
      confirmedAt: null,
      clientReview:
        input.group.partyId === null
          ? null
          : { ok: true, notedAt: null, preview: null, making: false },
      replaced: false,
      posts: [],
    },
    media,
  );
  const widget = {
    orgId: input.orgId,
    chatId,
    messageId: message.messageId,
    widgetId,
    widgetClass: "native" as const,
    type: KIN_SOCIAL_WEEK_CARD,
    state: card,
    source: null,
    feed: null,
    awaiting,
    pinnedAt: null,
    closedAt: null,
    updatedAt: at,
  };
  yield* repo.insertWidget({ ...widget, audience: "owner" });
  for (const { cardId } of older)
    if (cardId !== widgetId)
      yield* refreshWeekCard(input.orgId, cardId, (card) => ({ ...card, replaced: true }));
  yield* sql.afterCommit(
    hub.publish({ type: "message.posted", orgId: input.orgId, message: { ...message, widgetId } }),
  );
  yield* sql.afterCommit(
    hub.publish({ type: "widget.updated", orgId: input.orgId, widget: { ...widget, revision: 1 } }),
  );
  return { cardId: widgetId, card };
});

const LABELS: Record<KinSocialWeekCardAction, string> = {
  remove: "Remove",
  confirm: "Confirm",
  undo: "Undo",
  retry: "Retry",
  preview: "Make a preview",
};

/** What a tap says before anything changes; the server finishes every tap, so none wakes Social. */
export const describeWeekTap = Effect.fn("KinSocialCards.describeWeek")(function* (
  widget: KinWidget,
  actionId: string,
  value: unknown,
) {
  const card = yield* decodeWeek(widget.state).pipe(
    Effect.mapError(() => invalid("Invalid widget state.")),
  );
  if (!isWeekAction(actionId)) return yield* invalid("Unknown card action.");
  const post =
    typeof value === "string" ? card.posts.find((one) => one.postId === value) : undefined;
  const needsPost = actionId === "remove" || actionId === "undo" || actionId === "retry";
  if (needsPost && post === undefined) return yield* invalid("That post isn't on this card.");
  const text =
    post === undefined
      ? `Tapped "${LABELS[actionId]}" on ${card.group.label}'s posts`
      : `Tapped "${LABELS[actionId]}" on the ${post.account.name} post for ${post.when}`;
  return { card, action: actionId, value, text, wake: false as const };
});

const ownerTap = Effect.fn("KinSocialCards.ownerTap")(function* (
  widget: KinWidget,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [member] =
    yield* sql`SELECT 1 FROM kin_chat_members m JOIN kin_people p USING (org_id, person_id)
    WHERE m.org_id = ${widget.orgId} AND m.chat_id = ${widget.chatId} AND m.person_id = ${personId}
      AND m.principal_kind = 'person' AND m.left_at IS NULL AND p.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("p"))} LIMIT 1`;
  if (member === undefined || (yield* chatShared(sql, widget)))
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "Only the owner or a co-owner confirms posts.",
    });
});

const isAuthError = Schema.is(EnvironmentAuthorizationError);

/**
 * A go-ahead's write, recorded as one governed operation sealed over the exact posts it covers.
 * The posts' own rows stay the hold (`Social.tla`); the record joins the tap's transaction.
 */
const governed = Effect.fnUntraced(function* (
  widget: KinWidget,
  personId: string,
  operation: "social.confirm" | "social.retry" | "social.undo",
  posts: ReadonlyArray<Pick<PostRow, "postId" | "accountId" | "caption" | "mediaJson" | "atMs">>,
  write: Effect.Effect<unknown, SqlError>,
) {
  const sealed = posts.map(({ postId, accountId, caption, mediaJson, atMs }) => ({
    postId,
    accountId,
    caption,
    mediaJson,
    atMs,
  }));
  const payloadHash = yield* payloadHashOf(sealed);
  const tapper = KinPersonId.make(personId);
  const ops = yield* Operations.resolve();
  yield* ops
    .run(
      "social.confirm",
      {
        orgId: widget.orgId,
        actor: { kind: "person", personId: tapper },
        via: `card:${widget.widgetId}`,
        chatId: widget.chatId,
        tappedBy: tapper,
      },
      {
        operation,
        target: widget.widgetId,
        args: { payloadHash, posts: sealed.map((post) => post.postId) },
        // Typed, as a busy database is worth a retry; `Operations.run` would make it a defect.
        execute: () =>
          write.pipe(
            Effect.catchIf(isSqlError, () =>
              Effect.fail(
                new KinChatError({
                  reason: "unavailable",
                  message:
                    "Avalon Flow couldn't save that just now, so nothing changed. Try again.",
                }),
              ),
            ),
          ),
      },
    )
    .pipe(
      Effect.catchIf(isAuthError, (error) =>
        Effect.fail(new KinChatError({ reason: "not_allowed", message: error.message })),
      ),
    );
});

/**
 * In the tap's transaction, for the person the server authenticated. Confirm covers exactly the
 * posts the card showed (`digest`), each checked again against its group: its account must be
 * one the group's key reaches, and its time still in the future. The scheduler hands them over
 * after the commit.
 */
export const applyWeekTap = Effect.fn("KinSocialCards.applyWeek")(function* (
  widget: KinWidget,
  tap: Effect.Success<ReturnType<typeof describeWeekTap>>,
  personId: string,
  canReadMedia: (attachmentId: string) => Effect.Effect<boolean>,
) {
  yield* ownerTap(widget, personId);
  if (
    (tap.action === "confirm" || tap.action === "retry" || tap.action === "undo") &&
    (yield* isSealed)
  )
    return yield* invalid("Publishing and cancelling posts is off in a sealed replay.");
  const sql = yield* SqlClient.SqlClient;
  const orgId = widget.orgId;
  const now = yield* Clock.currentTimeMillis;
  const clock = { zone: yield* ownerZone(orgId), locale: yield* textLocale(orgId) };
  const card = tap.card;
  if (card.replaced) return yield* invalid("A newer card for these posts replaced this one.");
  const row = typeof tap.value === "string" ? yield* postById(orgId, tap.value) : undefined;
  if (row !== undefined && row.cardId !== widget.widgetId)
    return yield* invalid("That post isn't on this card.");
  let next = card;
  switch (tap.action) {
    case "remove": {
      if (row?.state !== "proposed")
        return yield* invalid("Only a post waiting for Confirm can be removed.");
      yield* sql`UPDATE kin_social_posts SET state = 'removed', updated_at = ${now}
        WHERE org_id = ${orgId} AND post_id = ${row.postId} AND state = 'proposed'`;
      break;
    }
    case "confirm": {
      if (card.confirmedAt !== null) return yield* invalid("These posts are already confirmed.");
      const proposed = (yield* postsOfCard(orgId, widget.widgetId)).filter(
        (post) => post.state === "proposed",
      );
      if (proposed.length === 0) return yield* invalid("No posts are left to confirm.");
      // The card must still say exactly what the rows say: Confirm signs what was shown.
      if (tap.value !== card.digest || digestOf(proposed) !== card.digest)
        return yield* invalid(
          "The posts changed since this card was drawn. Look again, then Confirm.",
        );
      const proposedIds = new Set(proposed.map((post) => post.postId));
      for (const { postId, media } of card.posts) {
        if (proposedIds.has(postId) && media !== null && !(yield* canReadMedia(media.attachmentId)))
          return yield* unavailableMedia();
      }
      const group = yield* ownerLevelGroup(orgId, card.groupId);
      if (group === undefined)
        return yield* invalid(
          `${card.group.label}'s accounts were removed. Connect them again first.`,
        );
      if (group.problem !== null) return yield* invalid(`${group.label}: ${group.problem}`);
      const accounts = new Set(accountsOf(group).map((account) => account.accountId));
      for (const post of proposed) {
        if (
          post.groupId !== group.groupId ||
          post.accountId === null ||
          !accounts.has(post.accountId)
        )
          return yield* invalid(
            `A post on this card isn't for one of ${group.label}'s accounts, so nothing was scheduled.`,
          );
        if (post.atMs <= now)
          return yield* invalid(
            `${whenLabel(post.atMs, clock)} is in the past. Remove that post, or ask Social for a later time.`,
          );
      }
      yield* governed(
        widget,
        personId,
        "social.confirm",
        proposed,
        sql`UPDATE kin_social_posts
          SET state = 'scheduling', digest = ${card.digest}, confirmed_at = ${now},
            confirmed_by = ${personId}, reason = NULL, updated_at = ${now}
          WHERE org_id = ${orgId} AND card_id = ${widget.widgetId} AND state = 'proposed'`,
      );
      next = { ...card, confirmedAt: iso(now) };
      break;
    }
    case "undo": {
      if (row === undefined || (row.state !== "scheduled" && row.state !== "scheduling"))
        return yield* invalid("Only a scheduled post can be undone.");
      if (row.atMs - UNDO_CLOSES_MS <= now)
        return yield* invalid("It goes out in a few minutes, so Undo has closed.");
      yield* governed(
        widget,
        personId,
        "social.undo",
        [row],
        sql`UPDATE kin_social_posts
          SET state = 'undoing', reason = NULL, polled_at = NULL, updated_at = ${now}
          WHERE org_id = ${orgId} AND post_id = ${row.postId}`,
      );
      break;
    }
    case "retry": {
      if (row?.state !== "failed") return yield* invalid("Only a failed post can be retried.");
      const media = card.posts.find((post) => post.postId === row.postId)?.media;
      if (media !== undefined && media !== null && !(yield* canReadMedia(media.attachmentId)))
        return yield* unavailableMedia();
      // A fresh go-ahead: confirmed now, so a post whose time passed goes out now. attempt_at stays,
      // so an Undo still finds what an earlier attempt may have made.
      yield* governed(
        widget,
        personId,
        "social.retry",
        [row],
        sql`UPDATE kin_social_posts
          SET state = 'scheduling', reason = NULL, confirmed_at = ${now},
            confirmed_by = ${personId}, updated_at = ${now}
          WHERE org_id = ${orgId} AND post_id = ${row.postId} AND state = 'failed'`,
      );
      break;
    }
    case "preview": {
      if (card.clientReview === null) return yield* invalid("This card is for our own accounts.");
      next = { ...card, clientReview: { ...card.clientReview, making: true } };
      break;
    }
  }
  const state = yield* weekState(orgId, widget.widgetId, next);
  const done = state.posts.every((post) => ["removed", "cancelled", "posted"].includes(post.state));
  return { state, closed: done && state.confirmedAt !== null };
});

const unavailableMedia = () =>
  invalid(
    "Avalon Flow can't open a picture or video for this card. Re-attach it in this chat and ask Social for a new card.",
  );

/** A cross-chat copy belongs to the card's message, never to the uploader's chat. */
const showFile = Effect.fn("KinSocialCards.showFile")(function* (
  card: Pick<KinWidget, "orgId" | "chatId" | "messageId">,
  media: KinSocialMedia,
) {
  const sql = yield* SqlClient.SqlClient;
  const { attachmentsDir } = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const [source] = yield* sql<{ here: number }>`SELECT
      (a.chat_id = ${card.chatId} AND NOT EXISTS (
        SELECT 1 FROM kin_chat_members reader
        WHERE reader.org_id = a.org_id AND reader.chat_id = a.chat_id
          AND reader.principal_kind = 'person' AND reader.left_at IS NULL
          AND NOT ${readableFrom(sql, card.orgId, sql`COALESCE(reader.joined_seq, 0)`)}
      )) AS here
    FROM kin_message_attachments a
    JOIN kin_messages USING (org_id, chat_id, message_id)
    WHERE a.org_id = ${card.orgId} AND a.attachment_id = ${media.attachmentId}
      AND kin_messages.status <> 'deleted'`;
  const path = resolveAttachmentPathById({ attachmentsDir, attachmentId: media.attachmentId });
  // Its chat cleared, a post's file stays (`kin_kept_files`) and is copied onto the card as any other.
  const kept =
    source === undefined
      ? yield* sql`SELECT 1 FROM kin_kept_files WHERE org_id = ${card.orgId}
          AND attachment_id = ${keptFileId(media.attachmentId)}`
      : [];
  if ((source === undefined && kept.length === 0) || path === null)
    return yield* unavailableMedia();
  if (source?.here === 1) return media;

  const extension = attachmentFileExtension(path);
  const attachmentId = createAttachmentId(
    KIN_ATTACHMENT_ID_PREFIX.slice(0, -1),
    parseAttachmentFileExtension(media.attachmentId) ?? undefined,
  );
  const target =
    attachmentId === null
      ? null
      : resolveAttachmentRelativePath({
          attachmentsDir,
          relativePath: `${attachmentId}${extension}`,
        });
  if (attachmentId === null || target === null) return yield* unavailableMedia();
  const discard = fs.remove(target, { force: true }).pipe(Effect.ignore);
  let committed = false;
  yield* Effect.acquireRelease(
    fs.copyFile(path, target).pipe(
      Effect.onError(() => discard),
      Effect.mapError(unavailableMedia),
    ),
    () => (committed ? Effect.void : discard),
  );
  yield* (yield* KinChatRepository).attachCardFile({ ...card, attachmentId });
  yield* sql.afterCommit(
    Effect.sync(() => {
      committed = true;
    }),
  );
  return { ...media, attachmentId };
});

/** A pack: everything to post by hand, in the turn's owner-level chat. */
export const writePackCard = Effect.fn("KinSocialCards.writePack")(function* (input: {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly wakeupId: string;
  readonly packId: string;
  readonly where: string;
  readonly why: string;
  readonly caption: string;
  readonly media: KinSocialMedia | null;
  readonly atMs: number;
  readonly reminderId: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const { chatId } = yield* ownerCardTarget(input);
  const at = iso(yield* Clock.currentTimeMillis);
  const widgetId = KinWidgetId.make(`kin-social-pack:${input.packId}`);
  const message = yield* repo.insertMessage({
    orgId: input.orgId,
    chatId,
    audience: "owner",
    messageId: KinMessageId.make(widgetId),
    author: { _tag: "system" },
    kind: "system",
    body: PACK_TEXT,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: at,
    editedAt: null,
  });
  const media = input.media === null ? null : yield* showFile(message, input.media);
  const state: KinSocialPackCard = {
    text: PACK_TEXT,
    packId: input.packId,
    where: input.where,
    why: input.why,
    caption: input.caption,
    media,
    at: iso(input.atMs),
    when: whenLabel(input.atMs, {
      zone: yield* ownerZone(input.orgId),
      locale: yield* textLocale(input.orgId),
    }),
    reminderId: input.reminderId,
    posted: null,
  };
  const widget = {
    orgId: input.orgId,
    chatId,
    messageId: message.messageId,
    widgetId,
    widgetClass: "native" as const,
    type: KIN_SOCIAL_PACK_CARD,
    state,
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: at,
  };
  yield* repo.insertWidget({ ...widget, audience: "owner" });
  yield* sql.afterCommit(
    hub.publish({ type: "message.posted", orgId: input.orgId, message: { ...message, widgetId } }),
  );
  yield* sql.afterCommit(
    hub.publish({ type: "widget.updated", orgId: input.orgId, widget: { ...widget, revision: 1 } }),
  );
  return { cardId: widgetId };
});

export const describePackTap = Effect.fn("KinSocialCards.describePack")(function* (
  widget: KinWidget,
  actionId: string,
) {
  const card = yield* decodePack(widget.state).pipe(
    Effect.mapError(() => invalid("Invalid widget state.")),
  );
  if (!isPackAction(actionId)) return yield* invalid("Unknown card action.");
  return {
    card,
    action: actionId,
    text: `Tapped "Posted" on the pack for ${card.where}`,
    wake: false as const,
  };
});

export const applyPackTap = Effect.fn("KinSocialCards.applyPack")(function* (
  widget: KinWidget,
  tap: Effect.Success<ReturnType<typeof describePackTap>>,
  personId: string,
) {
  yield* ownerTap(widget, personId);
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE kin_social_posts SET state = 'posted', updated_at = ${now}
    WHERE org_id = ${widget.orgId} AND post_id = ${tap.card.packId} AND kind = 'pack'`;
  return { state: { ...tap.card, posted: iso(now) } satisfies KinSocialPackCard, closed: true };
});
