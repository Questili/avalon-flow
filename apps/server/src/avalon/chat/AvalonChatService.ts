import { capText } from "../text.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { laneFor } from "../reply/replyLane.ts";
import type { PendingUploadOwner } from "../../assets/AttachmentUpload.ts";
import * as Floor from "../floor/AvalonFloor.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import * as TaskCard from "../widgets/taskCard.ts";
import {
  type AvalonAskBlocks,
  CommandId,
  MessageId,
  avalonTaskCardActive,
  type AvalonTaskCardCancelInput,
  type AvalonTaskCardSteerInput,
  AVALON_ASK_SUBMIT_ACTION,
  AVALON_CHOICE_CARD_ACTION,
  AVALON_MESSAGE_BODY_MAX_LENGTH,
  AVALON_CHOICE_DISMISS_ACTION,
  AVALON_CHOICE_UNDISMISS_ACTION,
  AVALON_FIGURE_SCHEME,
  AVALON_PEOPLE_CHAT_TEAM_PREFIX,
  AVALON_REPLY_FAILURE_PREFIX,
  avalonIsPeopleChat,
  AvalonAskSubmit,
  type AvalonAskId,
  AvalonChatError,
  AvalonEmbed,
  AvalonChatId,
  type AvalonEventId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonWaitingId,
  type AvalonWakeupId,
  AvalonWidgetId,
  AvalonOwnerCheckCard,
  AvalonDeferralCard,
  AVALON_MEMORY_CHANGES_CARD,
  AVALON_DOC_CARD,
  AVALON_MAIL_RULE_CARD_TYPE,
  AVALON_MAIL_RULE_CARD_ACTIONS,
  AvalonMailRuleCardState,
  type AvalonMessageFileRef,
  type AvalonMessageRefInput,
  AvalonMessagesReactInput,
  AvalonMessagesSendInput,
  AvalonMessagesEditInput,
  AvalonMessagesDeleteInput,
  type AvalonMessagesRetryInput,
  avalonApprovalWidgetId,
  type AvalonActionId,
  AvalonWidgetsActInput,
  AvalonChoiceCardState,
  type AvalonDocCardDraft,
  AvalonDocCardState,
  type AvalonChoiceOutcome,
  type AvalonSendCard,
  type AvalonSendTry,
  AvalonAgentIntent,
  AvalonAgentMessageBody,
  type AvalonAuthor,
  AvalonAgentId,
  type ThreadId,
  type NodeId,
  type AvalonChat,
  type AvalonChatListEvent,
  type AvalonChatStreamEvent,
  type AvalonChatSubscribeInput,
  type AvalonChatsSubscribeInput,
  type AvalonOrgsListResult,
  type AvalonChatSummary,
  avalonHasActiveWakeup,
  type AvalonPresence as AvalonPresenceLine,
  type AvalonPresenceState,
  type IsoDateTime,
  type AvalonChatHistoryInput,
  type AvalonChatHistoryResult,
  type AvalonChatReadMark,
  type AvalonChatTypingInput,
  type AvalonChatMember,
  type AvalonChatsCreateDirectInput,
  type AvalonAttachment,
  type AvalonMessage,
  type AvalonMessageOrigin,
  type AvalonMessageRelay,
  type AvalonMessageWhen,
  type AvalonMessagesMarkReadInput,
  type AvalonChatsMarkUnreadInput,
  type AvalonChatsMuteInput,
  type AvalonChatsPinInput,
  type AvalonChatsClearInput,
  type AvalonChatsClearResult,
  type AvalonPersonId,
  type AvalonOrgId,
  AvalonMemoryItemId,
  avalonDeferralItemIdFromWidgetId,
  type AvalonReaction,
  type AvalonReactionEmoji,
  type AvalonWaitingItem,
  type AvalonWidget,
  AvalonCardAsker,
  AVALON_ASKER_ONLY_REFUSAL,
  AVALON_MONEY_IN_CHECK_CARD,
  AVALON_TEXT_LOCALE,
  STORED_ID,
} from "@t3tools/contracts";
import {
  AVALON_VISUAL_CARD_TYPE,
  AVALON_VISUAL_FILE_SCHEME,
  avalonVisualFileReferences,
} from "@t3tools/shared/avalonVisual";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Struct from "effect/Struct";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { validateState } from "../widgets/registry.ts";
import * as DeferralCard from "../widgets/deferralCard.ts";
import {
  AvalonEventQueue,
  handleDeletedMessageWakeups,
  handleEditedMessageWakeups,
} from "../lead/AvalonEventQueue.ts";
import { cardTapFailureId } from "../lead/cardTapDeliveries.ts";
import * as ChartCard from "../widgets/chartCard.ts";
import * as VisualCard from "../widgets/visualCard.ts";
import * as CardPlans from "../widgets/cardPlans.ts";
import * as Asks from "../questions/AvalonAsks.ts";
import * as ChoiceCard from "../widgets/choiceCard.ts";
import { TapAhead } from "./tapAhead.ts";
import {
  answerByReply,
  askedForCard,
  questionForCard,
  reopenAnsweredByDeletedReply,
} from "../questions/openQuestions.ts";
import { asPersonWaits, type AvalonDeferralGithubReader } from "../triggers/deferralGithub.ts";
import { undoDeferral } from "../triggers/AvalonTriggerService.ts";
import { START_AGAIN_ACTIONS } from "../triggers/deferrals.ts";
import { restartFollowUp } from "../triggers/startAgain.ts";
import * as ScheduledTasks from "../widgets/scheduledTaskCard.ts";
import { settleStandingReminder } from "../triggers/standingReminder.ts";
import * as ReminderCard from "../widgets/reminderCard.ts";
import { setCompanyZone } from "../triggers/routines.ts";
import { answerChange, savedCompanyName } from "../work/companyProfile.ts";
import { AvalonRefreshHub, AvalonRefreshObserver } from "./AvalonRefreshHub.ts";
import { failedReplyRequest, replaceSystemNotice } from "./systemNotice.ts";
import { docsForViewer } from "./privateDocs.ts";
import { chatsShownTo, type StoredChat } from "./recordChat.ts";
import { holds } from "../people/handoverRows.ts";
import {
  cardsForViewer,
  hiddenChoiceCards,
  OPEN_CARD_HANDOVERS,
  sendTapRefused,
} from "./privateCards.ts";
import { previewRow } from "./chatRowPreview.ts";
import { compactInboxSnapshot } from "./inboxGroupRows.ts";
import { chips as fileChips } from "../files/visibility.ts";
import { linkAccessStamp, withLinks } from "./messageLinks.ts";
import { namedForViewer } from "./namedForViewer.ts";
import {
  asWritten,
  keepCardNames,
  type NamedKey,
  namesOf,
  namesShut,
  OUTCOME_FIELD,
  refsForNobody,
} from "./refNames.ts";
import {
  attachOutsideMedia,
  decideComposedPage,
  recordMessageOutsideMedia,
  type OutsideMediaComposer,
} from "../media/messageMedia.ts";
import { makeInboxResume } from "./inboxResume.ts";
import * as Hub from "./AvalonChatHub.ts";
import { makeTypingTracker, READS_BATCH_MS } from "./typing.ts";
import { AvalonPresence, syncQueued } from "../reply/AvalonPresence.ts";
import { effectiveAudience, turnReaders } from "../lead/Audience.ts";
import { AvalonStop } from "../lead/AvalonStop.ts";
import { isOrgOwner } from "../lead/orgState.ts";
import { keepVisualPageLoad } from "./visualOutside.ts";
import {
  docFileGone as avalonDocFileGone,
  docFileServed as avalonDocFileServed,
} from "../docs/access.ts";
import { docPageSources } from "../docs/docFiles.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import { AVALON_OWNER_LEVEL, PICTURE_DOC_ORIGIN, viewerOfPeople } from "../work/teamView.ts";
import { hasTurnChanges } from "../lead/turnChanges.ts";
import * as Repository from "./AvalonChatRepository.ts";
import type { WriteAudience } from "./AvalonChatRepository.ts";
import { AVALON_RECEIPT_FILE_OWNER, AvalonAttachmentStore } from "./AvalonAttachmentStore.ts";
import { keptFileId } from "./attachmentIds.ts";
import { keptReaderChat } from "./keptFiles.ts";
import { AvalonIdentity, type AgentIdentity, type PersonIdentity } from "./AvalonIdentity.ts";
import { finishPersonJoin, onPersonJoined } from "../lead/ChatSharing.ts";
import { answerersForMessage, queueForMessage, showQueuedLine } from "../lead/queueForMessage.ts";
import {
  actorCanSeeChat,
  personCanReadChat,
  repliesForViewer,
  sightOf,
  visibleChatsForPerson,
} from "./memberAccess.ts";
import * as Reactions from "./reactions.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import * as Reach from "../lead/Reach.ts";
import {
  ownerLevelPeople,
  isOwnerLevelSql,
  ownerLevel,
  ownsAgent,
} from "../people/AvalonAccess.ts";
import { isNotificationTimeNote } from "../push/personPost.ts";
import { HELD_ID } from "../triggers/heldDelivery.ts";
import { holdFor, relayWakeup } from "../triggers/quietHold.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { arrivalNoteId } from "./arrivalNotes.ts";
import { isDismissedSystemLine } from "./messageView.ts";
import { keyMessageSourceKey, typedSql } from "./keySent.ts";
import { codingAgentSource, stampEvent } from "../lead/OutsideContent.ts";
import { CodingAgentTap, tapper } from "../work/keyCall.ts";
import { canManageGroup, chatShared, memberReads, teammateWipeBlock } from "./sharing.ts";
import { mentionsInChat } from "./mentions.ts";
import { AvalonChatService } from "./AvalonChatServiceKey.ts";
import { turnThreadSql } from "../lead/turnThread.ts";

export { AvalonChatService } from "./AvalonChatServiceKey.ts";

const decodeChoiceCard = Schema.decodeUnknownEffect(AvalonChoiceCardState);
const decodeDocCard = Schema.decodeUnknownEffect(AvalonDocCardState);
const withoutWhole = ({ whole: _whole, ...draft }: AvalonDocCardDraft) => draft;
type Identity = PersonIdentity | AgentIdentity;
type Viewers = ReadonlyArray<PersonIdentity>;
type Caller = Identity | Viewers;
type PersonCaller = PersonIdentity | Viewers;
export type ServiceError = Repository.RepositoryError;
type SendInput = AvalonMessagesSendInput & {
  readonly keyTeamMessage?: true;
  /** The coding agent a key's message came from, stamped before any wake is queued. */
  readonly keySource?: string;
  readonly intent?: AvalonAgentIntent;
  readonly floorGrant?: string | undefined;
  /** The authenticated session sending, set by the transport; only its own uploads are claimed. */
  readonly uploader?: PendingUploadOwner;
  /** Already stored in AvalonAttachmentStore (e.g. coding agent file uploads); never from wire input. */
  readonly preStoredAttachments?: ReadonlyArray<AvalonAttachment>;
  /**
   * A message for the one person in this direct chat (`AvalonLevelGate.postTo`): words checked for
   * them, not the owner's, and admitted outside the chat's floor (`AvalonFloor.admitToPerson`).
   */
  readonly placeReplyFigures?: true | "named";
  readonly reply?: true;
  readonly silent?: true;
  readonly forChat?: true;
  /** With `forChat`: another person's words the agent passes on (`avalon_relay`). */
  readonly relay?: AvalonMessageRelay;
  /** A person's words Avalon posts again for them (`avalon_hand_off`): no reply of theirs here. */
  readonly passedOn?: AvalonMessageOrigin;
  /** Their words from a group Avalon posts again here (`avalon_take_private`): no reply of theirs. */
  readonly replies?: false;
};
type WidgetUpsertInput = {
  readonly chatId: AvalonChatId;
  readonly widgetId?: AvalonWidgetId | undefined;
  readonly revision?: number | undefined;
  readonly replyTo?: AvalonMessageId | undefined;
  readonly type: string;
  readonly state: unknown;
  readonly awaiting?: ReadonlyArray<AvalonPersonId> | undefined;
  readonly closed?: boolean | undefined;
};
/** After a refused choice tap rolled back, as its own step: a redraw that offers what it lacked. */
export type ChoiceRefusedHandler = (input: {
  readonly orgId: AvalonOrgId;
  readonly widgetId: AvalonWidgetId;
  readonly error: unknown;
}) => Effect.Effect<void>;
/**
 * Server work an owner's answer on a choice card carries out, in the tap's own transaction:
 * attached by the layer that has records and documents, which the chat layer sits under.
 */
/** A deferral's committed item, or none when memory no longer has it. */
export type DeferralItemReader = (
  orgId: AvalonOrgId,
  itemId: AvalonMemoryItemId,
) => Effect.Effect<DeferralCard.DeferralCommitted, { readonly _tag: string }>;
export type ChoiceAnswerHandler = (input: {
  readonly orgId: AvalonOrgId;
  readonly widget: AvalonWidget;
  readonly personId: AvalonPersonId;
  readonly memberId: AvalonMemberId | undefined;
  readonly option: { readonly label: string; readonly kind?: "yes" | "no" | undefined };
  /** The fixed action the option runs, sealed when the card was drawn (`cardActions.ts`). */
  readonly plan?: CardPlans.CardPlan;
  readonly via: "tap" | "reaction";
  readonly now: number;
  /** The try the person's sent-mail tick acknowledges (`AvalonWidgetsActInput.checkedSent`). */
  readonly checkedSent?: AvalonSendTry;
  /** Outside-read stamp carried from the ask (`AvalonAsks.answer`). */
  readonly outsideSource?: string;
}) => Effect.Effect<
  AvalonChoiceOutcome | undefined,
  AvalonChatError | Repository.RepositoryError | SqlError.SqlError | Schema.SchemaError
>;
/** Runs before a tap's transaction, for work too long to hold everyone else's writes (`tapAhead.ts`). */
export type ChoiceAheadHandler = (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly widgetId: AvalonWidgetId;
  readonly optionId: string;
  readonly personId: AvalonPersonId;
}) => Effect.Effect<unknown>;
const decodeMailRuleCard = Schema.decodeUnknownOption(AvalonMailRuleCardState);

export type MailRuleTapHandler = (input: {
  readonly identity: PersonIdentity;
  readonly widget: AvalonWidget;
  readonly revision: number;
  readonly action: (typeof AVALON_MAIL_RULE_CARD_ACTIONS)[number];
  readonly tapId: AvalonMessageId;
}) => Effect.Effect<AvalonMailRuleCardState, AvalonChatError | SqlError.SqlError>;
/**
 * Server work a person's Dismiss on a choice card, or their Undo of it, carries out in its own
 * transaction: the open question it asks closes as dismissed or opens again (`dismissed.ts`).
 */
export type ChoiceDismissHandler = (input: {
  readonly orgId: AvalonOrgId;
  readonly widget: AvalonWidget;
  readonly personId: AvalonPersonId;
  readonly undo: boolean;
  /** When the dismissal being made, or undone, closed the card. */
  readonly dismissedAt: number;
  readonly now: number;
}) => Effect.Effect<
  void,
  AvalonChatError | Repository.RepositoryError | SqlError.SqlError | Schema.SchemaError
>;
type WaitingInput = Pick<
  AvalonWaitingItem,
  "chatId" | "personId" | "messageId" | "widgetId" | "reason"
>;

export type AvalonChatServiceShape = {
  readonly attachMailRuleTap: (
    handler: MailRuleTapHandler,
  ) => Effect.Effect<void, never, Scope.Scope>;
  /** `refused`: after a refused tap on a choice card rolled back, as its own step. */
  readonly attachChoiceAnswers: (
    handler: ChoiceAnswerHandler,
    refused?: ChoiceRefusedHandler,
    dismissed?: ChoiceDismissHandler,
    ahead?: ChoiceAheadHandler,
  ) => Effect.Effect<void, never, Scope.Scope>;
  /**
   * Reads a deferral's committed item for a card tap, attached by the lead runtime that owns
   * memory. The tap reads it before its transaction, so it never waits on the memory lock there.
   */
  readonly attachDeferralItems: (
    read: DeferralItemReader,
    github?: typeof AvalonDeferralGithubReader.Service,
  ) => Effect.Effect<void, never, Scope.Scope>;
  readonly dismissArrival: (input: {
    readonly orgId: AvalonOrgId;
    readonly key: string;
  }) => Effect.Effect<void, ServiceError>;
  readonly dismissCardTapFailures: (input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly eventIds: ReadonlyArray<AvalonEventId>;
  }) => Effect.Effect<void, ServiceError>;
  readonly replaceSystemNotice: (
    input: Parameters<typeof replaceSystemNotice>[0],
  ) => Effect.Effect<void, ServiceError>;
  readonly notice: (input: {
    readonly messageId: AvalonMessageId;
    readonly sourceWakeupId?: AvalonWakeupId;
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly body: string;
    /** Files Avalon already stored, such as a worker's screenshots; never a member's upload. */
    readonly attachments?: ReadonlyArray<AvalonAttachment>;
    readonly askRef?: NonNullable<AvalonMessage["askRef"]>;
    readonly waitingFor?: AvalonPersonId;
    /** What `body` quotes of an agent's words (`quoting`), written again for each reader. */
    readonly names?: ReadonlyArray<NamedKey>;
    /** Who `body` is for (`WriteAudience`), checked against the chat in the write's transaction. */
    readonly audience: WriteAudience;
    /** Posted as this lead while it is in the chat, such as a relay held through quiet hours. */
    readonly from?: AvalonAgentId;
    /** A row one agent sent into another's chat, or the answer carried back (`AvalonMessageRelay`). */
    readonly relay?: AvalonMessageRelay;
    /** The agent and wake-up that wrote `body`: their outside reads decide its outside pictures. */
    readonly composedIn?: OutsideMediaComposer;
    /** Shown, but never pushed or counted as unread. */
    readonly silent?: true;
    /** The time `body` names, which each reader's client puts on their own clock. */
    readonly when?: AvalonMessageWhen;
  }) => Effect.Effect<
    { readonly message: AvalonMessage; readonly waiting: AvalonWaitingItem | null },
    ServiceError
  >;
  readonly resolveNotice: (input: {
    readonly orgId: AvalonOrgId;
    readonly waitingId: AvalonWaitingId;
    readonly resolution: "answered" | "closed";
  }) => Effect.Effect<void, ServiceError>;
  readonly orgs: (
    identities: ReadonlyArray<PersonIdentity>,
  ) => Effect.Effect<AvalonOrgsListResult, ServiceError>;
  readonly subscribe: (
    identity: PersonCaller,
    input: AvalonChatSubscribeInput,
  ) => Stream.Stream<AvalonChatStreamEvent, ServiceError>;
  readonly subscribeChats: (
    identities: ReadonlyArray<PersonIdentity>,
    input: Omit<AvalonChatsSubscribeInput, "resumeFrom">,
    wire?: Pick<AvalonChatsSubscribeInput, "resumeFrom">,
  ) => Stream.Stream<AvalonChatListEvent, ServiceError>;
  readonly mute: (
    identity: PersonCaller,
    input: AvalonChatsMuteInput,
  ) => Effect.Effect<AvalonChatMember, ServiceError>;
  /** The caller's own read mark, back to just before the last message from someone else. */
  readonly markUnread: (
    identity: PersonCaller,
    input: AvalonChatsMarkUnreadInput,
  ) => Effect.Effect<void, ServiceError>;
  /** Pins or unpins a chat on the caller's own list; nobody else's row changes. */
  readonly pin: (
    identity: PersonCaller,
    input: AvalonChatsPinInput,
  ) => Effect.Effect<AvalonChatMember, ServiceError>;
  /**
   * Empties a chat for everyone in it, for good; memory, members and settings stay. The
   * organisation's owner or a co-owner clears a group; a direct chat with a lead is cleared by the one
   * person in it. A lead's turn answering a deleted message stops without a reply.
   */
  readonly clear: (
    identity: PersonCaller,
    input: AvalonChatsClearInput,
  ) => Effect.Effect<AvalonChatsClearResult, ServiceError>;
  readonly createDirect: (
    identity: PersonCaller,
    input: AvalonChatsCreateDirectInput,
  ) => Effect.Effect<AvalonChat, ServiceError>;
  readonly retryReply: (
    caller: PersonCaller,
    input: AvalonMessagesRetryInput,
  ) => Effect.Effect<void, ServiceError>;
  readonly send: (identity: Caller, input: SendInput) => Effect.Effect<AvalonMessage, ServiceError>;
  readonly editMessage: (
    caller: PersonCaller,
    input: AvalonMessagesEditInput,
  ) => Effect.Effect<AvalonMessage, ServiceError>;
  readonly deleteMessage: (
    caller: PersonCaller,
    input: AvalonMessagesDeleteInput,
  ) => Effect.Effect<AvalonMessage, ServiceError>;
  readonly markLapsedQuestion: (
    input: Parameters<Repository.AvalonChatRepository["Service"]["markLapsedQuestion"]>[0],
  ) => Effect.Effect<void, ServiceError>;
  /** A wake-up's one reply in a chat grows by a later segment of the same turn, in place. */
  readonly extendReply: (
    agent: AgentIdentity,
    input: {
      readonly chatId: AvalonChatId;
      readonly messageId: AvalonMessageId;
      readonly body: string;
      /** An earlier turn's message: joined only while nothing but Avalon's lines came after it. */
      readonly onlyIfLast?: true;
    },
  ) => Effect.Effect<AvalonMessage, ServiceError>;
  /** Whether this person is in the chat whose message carries the stored file. */
  readonly attachmentReadable: (
    caller: PersonCaller,
    attachmentId: string,
  ) => Effect.Effect<boolean, ServiceError>;
  readonly read: (
    identity: AgentIdentity,
    input: {
      readonly chatId: AvalonChatId;
      readonly afterSeq?: number | undefined;
      readonly beforeSeq?: number | undefined;
      readonly limit?: number | undefined;
      /** Just this message, in this chat, as a page holding it would show it. */
      readonly messageId?: AvalonMessageId | undefined;
    },
  ) => Effect.Effect<ReadonlyArray<AvalonMessage>, ServiceError>;
  readonly history: (
    identity: Caller,
    input: AvalonChatHistoryInput,
    messageIds?: ReadonlyArray<AvalonMessageId>,
    options?: { readonly allowTaskViewer?: boolean | undefined },
  ) => Effect.Effect<AvalonChatHistoryResult, ServiceError>;
  readonly markRead: (
    identity: Caller,
    input: AvalonMessagesMarkReadInput,
  ) => Effect.Effect<void, ServiceError>;
  readonly typing: (
    identity: Caller,
    input: AvalonChatTypingInput,
  ) => Effect.Effect<void, ServiceError>;
  readonly upsertWidget: (
    identity: Identity,
    input: WidgetUpsertInput,
  ) => Effect.Effect<AvalonWidget, ServiceError>;
  readonly controlTaskCard: (
    caller: PersonCaller,
    input: AvalonTaskCardCancelInput | AvalonTaskCardSteerInput,
  ) => Effect.Effect<void, ServiceError, ThreadManagementService | ServerEnvironment>;
  readonly createTaskCard: (input: {
    readonly workKey?: string;
    readonly workRecordId?: string;
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly audience: WriteAudience;
    readonly authorAgentId: AvalonAgentId;
    readonly threadId: ThreadId;
    /** T3's id for the delegated task, which task_cancel takes; else the thread's. */
    readonly taskId?: NodeId;
    readonly title: string;
    readonly model: string | null;
    readonly brief?: string;
  }) => Effect.Effect<AvalonWidget, ServiceError, OrchestratorV2 | ServerEnvironment>;
  readonly reviseChoice: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly expectedRevision: number;
    readonly state: Pick<AvalonChoiceCardState, "question" | "detail"> &
      Partial<Pick<AvalonChoiceCardState, "options">>;
    readonly rebind: (widget: AvalonWidget) => Effect.Effect<void, SqlError.SqlError>;
  }) => Effect.Effect<AvalonWidget, ServiceError>;
  /**
   * Server-only: closes an unanswered choice card, as replaced by a newer one for the same
   * thing, or with `outcome` saying what became of it (an open question's default taken).
   */
  readonly closeReplaced: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly outcome?: AvalonChoiceOutcome;
    /** The newer card that replaces it: its answer is told on this one too. */
    readonly by?: AvalonWidgetId;
    /** Its title once closed, where the open one said it was still open. */
    readonly question?: string;
  }) => Effect.Effect<void, ServiceError>;
  /**
   * Server-only: a choice card `closeReplaced` closed with an outcome takes taps again, as it was
   * asked, from `awaiting`. False when it is not such a card.
   */
  readonly reopenClosed: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly awaiting: ReadonlyArray<AvalonPersonId>;
  }) => Effect.Effect<boolean, ServiceError>;
  readonly reopenAnswered: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly revision: number;
    readonly personId: AvalonPersonId;
    readonly optionId: string;
  }) => Effect.Effect<boolean, ServiceError>;
  /** Server-only: what became of a send card's Confirm: sending, then sent or failed. */
  readonly setSendOutcome: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly outcome: NonNullable<AvalonSendCard["outcome"]>;
    /** "chat" when the chat turned shared since the Confirm: the caller passes no reason. */
    readonly audience?: "owner" | "chat";
  }) => Effect.Effect<AvalonWidget, ServiceError>;
  /** Server-only: a draft's doc card was sent up; from then on it says to whom, once. */
  readonly setDocCardSent: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly sent: NonNullable<NonNullable<AvalonDocCardState["draft"]>["sent"]>;
  }) => Effect.Effect<AvalonWidget, ServiceError>;
  /** Server-only: the owner asked for changes first on what a draft's card sent up; it is sendable again. */
  readonly setDocCardChangesFirst: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly changesFirst: NonNullable<NonNullable<AvalonDocCardState["draft"]>["changesFirst"]>;
  }) => Effect.Effect<AvalonWidget, ServiceError>;
  /**
   * Server-only: what a draft's card sent up changed before it was approved; it is sendable
   * again, with the doc's title and client as they are now, which Send to checks.
   */
  readonly setDocCardChanged: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly changed: NonNullable<NonNullable<AvalonDocCardState["draft"]>["changed"]>;
    readonly now?: {
      readonly title: string;
      readonly client: NonNullable<AvalonDocCardState["draft"]>["client"];
    };
  }) => Effect.Effect<AvalonWidget, ServiceError>;
  /**
   * Server-only, in the doc write's transaction: its draft cards take the doc's new text (a long
   * one's opening, with `whole`). Without one, who may read it changed: open chats read every card
   * of it again, as its viewer may see it now (`docsForViewer`).
   */
  readonly refreshDocCards: (input: {
    readonly orgId: AvalonOrgId;
    readonly recordId: string;
    readonly text?: string;
    readonly whole?: NonNullable<AvalonDocCardState["draft"]>["whole"];
  }) => Effect.Effect<void, ServiceError>;
  /** Server-only: refused unless this person may post a message in this chat now (`send`'s check). */
  readonly mayPost: (
    person: PersonIdentity,
    chatId: AvalonChatId,
  ) => Effect.Effect<void, ServiceError>;
  /**
   * Server-only: the owner switched an unanswered send card's From. Bound to the revision he
   * saw, and keeps the card's posted time, so its expiry doesn't move.
   */
  readonly setSendCard: (input: {
    readonly orgId: AvalonOrgId;
    readonly widgetId: AvalonWidgetId;
    readonly revision: number;
    readonly detail: string;
    readonly send: AvalonSendCard;
  }) => Effect.Effect<AvalonWidget, ServiceError>;
  readonly act: (
    identity: PersonCaller,
    input: AvalonWidgetsActInput,
  ) => Effect.Effect<AvalonMessage, ServiceError>;
  /**
   * The person decided an approval card on their own tap (signed approve or reject): their read
   * mark reaches the card's message, in a chat of theirs.
   */
  readonly answeredApproval: (
    people: Viewers,
    actionId: AvalonActionId,
  ) => Effect.Effect<void, ServiceError>;
  /** Whether `act` would let this person tap the card at all: an active writing member who reads it. */
  readonly canTap: (
    identity: PersonIdentity,
    input: { readonly widgetId: AvalonWidgetId },
  ) => Effect.Effect<void, ServiceError>;
  /** Posts a lead's choice card under the same floor and flood rules as its text replies. */
  /**
   * Turns the caller's reaction on or off; one per member per message, so a new one replaces
   * theirs. An owner's 👍/👎 answers a yes/no choice card like a tap, and on the lead's latest
   * question wakes it as a soft reply; a 👎 elsewhere wakes it once. Privileged cards refuse.
   */
  readonly react: (
    identity: Caller,
    // `chatId` pins the message to one chat: `avalon_react` passes its wake-up's lane.
    input: AvalonMessagesReactInput & { readonly chatId?: AvalonChatId },
  ) => Effect.Effect<AvalonReaction, ServiceError>;
  readonly postAsk: (
    identity: AgentIdentity,
    input: {
      readonly chatId: AvalonChatId;
      readonly personId: AvalonPersonId;
      readonly state: AvalonChoiceCardState;
      readonly clientMessageId: string;
      /** Stored for this card alone; they show above it. */
      readonly files?: ReadonlyArray<AvalonAttachment>;
      /** Group-hosted work approval: visible to every member in the group. */
      readonly forChat?: true;
      /** Avalon's own unprompted card: it waits in Needs you but never rings. */
      readonly silent?: true;
    },
  ) => Effect.Effect<AvalonWidget, ServiceError>;
  readonly readAsk: (
    caller: Viewers,
    askId: AvalonAskId,
  ) => Effect.Effect<
    { askId: AvalonAskId; chatId: AvalonChatId; widget: AvalonWidget },
    ServiceError
  >;
  readonly mootAsks: (input: Asks.MootInput) => Effect.Effect<number, ServiceError>;
  /** A card Avalon asks through the ask record (`AvalonAsks.open`, host source), and where it is. */
  readonly openHostAsk: (
    input: HostAsk,
  ) => Effect.Effect<
    { askId: AvalonAskId; widgetId: AvalonWidgetId; messageId: AvalonMessageId; retry: boolean },
    ServiceError
  >;
  readonly reviseHostAsk: (
    input: Parameters<Asks.AvalonAsks["Service"]["revise"]>[0],
  ) => Effect.Effect<{ readonly askId: AvalonAskId; readonly revision: number }, ServiceError>;
  readonly sweepAsks: (orgId: AvalonOrgId, now: number) => Effect.Effect<void, ServiceError>;
  readonly ask: (
    identity: AgentIdentity,
    input: ChoiceCard.AskInput & {
      readonly chatId: AvalonChatId;
      readonly clientMessageId: string;
      /** For the one person whose chat it is, its words already checked for them (`askTo`). */
      readonly forChat?: true;
      /** Avalon's own unprompted card: it waits in Needs you but never rings. */
      readonly silent?: true;
      /** Avalon's card about a mail rule, written for the chat as its proposal is (`mailRuleAudience`). */
      readonly mailRule?: true;
    },
  ) => Effect.Effect<AvalonWidget, ServiceError>;
  /** A card Avalon fills from stored rows, such as a doc card; no tap answers it. */
  readonly showCard: (
    identity: AgentIdentity,
    input: {
      readonly chatId: AvalonChatId;
      readonly clientMessageId: string;
      readonly type: typeof AVALON_DOC_CARD;
      readonly state: unknown;
      /** The turn's own: `evidence` in a turn nobody's message woke, as a chart posts. */
      readonly intent?: "answer" | "evidence";
    },
  ) => Effect.Effect<AvalonWidget, ServiceError>;
  readonly showMailRule: (
    identity: AgentIdentity,
    input: {
      readonly chatId: AvalonChatId;
      readonly state: AvalonMailRuleCardState;
      /** Older open proposals this one changes: each closes as replaced, so only one can be tapped. */
      readonly replaces?: ReadonlyArray<AvalonWidgetId>;
    },
  ) => Effect.Effect<AvalonWidget, ServiceError>;
  /** `avalon_chart`'s card: the agent's own message in that chat, limited like any other post. */
  readonly chart: (
    identity: AgentIdentity,
    input: ChartCard.ChartInput & {
      readonly chatId: AvalonChatId;
      readonly clientMessageId: string;
      /** The intent the turn's text reply carries: an answer, or evidence when nobody asked. */
      readonly intent: "answer" | "evidence";
    },
  ) => Effect.Effect<AvalonWidget | { readonly figure: string }, ServiceError>;
  /** `avalon_visual`'s card: the page is kept as a file of that chat and the card points at it. */
  readonly visual: (
    identity: AgentIdentity,
    input: VisualCard.VisualInput & {
      readonly chatId: AvalonChatId;
      readonly clientMessageId: string;
      readonly intent: "answer" | "evidence";
      /** What the page names (`pageFor`), to judge each later reader of it by. */
      readonly names?: ReadonlyArray<NamedKey>;
    },
  ) => Effect.Effect<AvalonWidget | { readonly figure: string }, ServiceError>;
  /**
   * `avalon_picture`'s image and its doc's chip, on the turn's reply in that chat, or on a message
   * of its own outside one. `attachmentId` is the image it carries: a retry's is the earlier one.
   */
  readonly picture: (
    identity: AgentIdentity,
    input: {
      readonly chatId: AvalonChatId;
      readonly clientMessageId: string;
      readonly intent: "answer" | "evidence";
      readonly attachment: AvalonAttachment;
      readonly doc: Repository.PictureDoc;
    },
  ) => Effect.Effect<
    { readonly placed: "reply" | "message"; readonly attachmentId: string },
    ServiceError
  >;
  /**
   * Before a batch of `avalon_picture`'s images is made: the agent may post in the chat, and how
   * many of them, in order, the reply (or the turn's messages, outside one) has room for, those
   * placed already included. With room for none, it fails.
   */
  readonly pictureRoom: (
    identity: AgentIdentity,
    input: { readonly chatId: AvalonChatId; readonly clientMessageIds: ReadonlyArray<string> },
  ) => Effect.Effect<number, ServiceError>;
  readonly replyCard: (
    agent: AgentIdentity,
    chatId: AvalonChatId,
  ) => Effect.Effect<AvalonMessageId | null, ServiceError>;
  readonly settleFigures: (
    agent: AgentIdentity,
    chatId: AvalonChatId,
    intent: "answer" | "evidence",
  ) => Effect.Effect<void, ServiceError>;
  readonly discardFigures: (input: {
    orgId: AvalonOrgId;
    agentId: AvalonAgentId;
    wakeupId: NonNullable<AgentIdentity["wakeupId"]>;
    chatId?: AvalonChatId;
  }) => Effect.Effect<number, ServiceError>;
  readonly setChoiceOutcome: (
    agent: AgentIdentity,
    input: { chatId: AvalonChatId; text: string },
  ) => Effect.Effect<boolean, ServiceError>;
  /** What the route serving a chat's page needs: the org it belongs to and that chat's files. */
  readonly visualSources: (attachmentId: string) => Effect.Effect<
    Option.Option<{
      readonly orgId: AvalonOrgId;
      readonly files: ReadonlyArray<{
        readonly attachmentId: string;
        readonly mimeType: string | null;
      }>;
    }>,
    ServiceError
  >;
  readonly addWaiting: (
    identity: Identity,
    input: WaitingInput,
  ) => Effect.Effect<AvalonWaitingItem, ServiceError>;
  readonly resolveWaiting: (
    identity: Identity,
    input: { readonly waitingId: AvalonWaitingId; readonly resolution: string },
  ) => Effect.Effect<AvalonWaitingItem, ServiceError>;
};

const decodeRead = Schema.decodeUnknownEffect(
  Schema.Struct({
    chatId: AvalonChatId,
    afterSeq: Schema.optional(
      Schema.Number.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
      ),
    ),
    beforeSeq: Schema.optional(
      Schema.Number.check(
        Schema.isInt(),
        Schema.isGreaterThan(0),
        Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
      ),
    ),
    limit: Schema.optional(
      Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(100)),
    ),
    messageId: Schema.optional(AvalonMessageId),
  }),
);
const decodeChatId = Schema.decodeEffect(AvalonChatId);
const decodeMemberId = Schema.decodeEffect(AvalonMemberId);
const decodeMessageId = Schema.decodeEffect(AvalonMessageId);
const decodeWidgetId = Schema.decodeEffect(AvalonWidgetId);
const decodeWaitingId = Schema.decodeEffect(AvalonWaitingId);
const decodeSend = Schema.decodeEffect(AvalonMessagesSendInput);
const decodeEdit = Schema.decodeEffect(AvalonMessagesEditInput);
const decodeDelete = Schema.decodeEffect(AvalonMessagesDeleteInput);
const encodeMentions = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(AvalonMemberId)));
const decodeAgentSend = Schema.decodeEffect(
  Schema.Struct({
    ...AvalonMessagesSendInput.fields,
    body: AvalonAgentMessageBody,
  }),
);
const decodeIntent = Schema.decodeEffect(AvalonAgentIntent);
const decodeOwnerCheckCard = Schema.decodeUnknownEffect(AvalonOwnerCheckCard);
const decodeDeferralCard = Schema.decodeUnknownEffect(AvalonDeferralCard);
const decodeDeferralCardOption = Schema.decodeUnknownOption(AvalonDeferralCard);
const decodeAct = Schema.decodeEffect(AvalonWidgetsActInput);
const decodeReact = Schema.decodeEffect(AvalonMessagesReactInput);
const decodeChoice = Schema.decodeUnknownEffect(AvalonChoiceCardState);
/** Cards a reaction may land on; every other type (approval, level, review, deferral) refuses. */
const REACTABLE_WIDGETS = new Set(["choice", "task", "routine"]);
const SERVER_POST_ID_PREFIX = STORED_ID.serverPost;
const decodeAsker = Schema.decodeUnknownOption(Schema.Struct({ askedBy: AvalonCardAsker }));
/** Who asked for a shared chat's own reminder or routine, from its card (`AvalonCardAsker`). */
const chatOwnAsker = (widget: AvalonWidget) => {
  if (widget.type === "deferral") {
    const card = Option.getOrUndefined(decodeDeferralCardOption(widget.state));
    return card?.onDue === "remind" ? card.askedBy : undefined;
  }
  return widget.type === "reminder" || widget.type === "scheduled_task"
    ? Option.getOrUndefined(decodeAsker(widget.state))?.askedBy
    : undefined;
};
const decodeAskSubmit = Schema.decodeUnknownEffect(AvalonAskSubmit);
const askUnavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const encodeAction = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const DEFERRAL_DECISIONS: ReadonlySet<string> = new Set([
  "start_now",
  "monday",
  "cancel",
  "start_again",
]);
const decodeTapBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      widgetId: Schema.String,
      revision: Schema.Number,
      actionId: Schema.String,
      value: Schema.optional(Schema.Unknown),
      ask: Schema.optional(Schema.Boolean),
    }),
  ),
);
const invalidState = new AvalonChatError({
  reason: "invalid_state",
  message: "Invalid chat input.",
});
/** A card answer the host can't take: words past a message's bound are said as such. */
const answerRefusal = (value: unknown) => {
  const words =
    typeof value === "object" && value !== null && "words" in value ? value.words : undefined;
  return typeof words === "string" && words.length > AVALON_MESSAGE_BODY_MAX_LENGTH
    ? new AvalonChatError({
        reason: "invalid_state",
        message: `Too long to send: ${words.length.toLocaleString(AVALON_TEXT_LOCALE)} of ${AVALON_MESSAGE_BODY_MAX_LENGTH.toLocaleString(AVALON_TEXT_LOCALE)} characters.`,
      })
    : invalidState;
};
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const inactiveTask = invalid("This task is no longer active.");
const relayPerson = (message: AvalonMessage) =>
  message.relay?.kind === "sent_by" ? message.relay.personId : undefined;

/** How a dismissed card's waiting rows read as resolved. */
const DISMISSED = "dismissed";
/** An agent's question in words that its card in the same chat now asks. */
const ON_CARD = "asked on its card";
const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});
const retryUnavailable = new AvalonChatError({
  reason: "invalid_state",
  message: "This reply can no longer be retried.",
});
const isAvalonChatError = Schema.is(AvalonChatError);
// Live inserts also advance change_seq, so refresh the client's frozen change cursor well under
// resume's 200-message reset cap.
const checkpointEvery = 100;
const PREVIEW_LOOKBACK = 20;
const BOOKKEEPING_TEXT = /^(?:(?:Remembered|Forgot|Updated|Replaced|Memory): |Deferred to )/;
const deferralCardOption = Schema.decodeUnknownOption(AvalonDeferralCard);
/** A person's mute with no end: it lasts until they unmute. */
const AVALON_MUTED_FOREVER = "9999-12-31T23:59:59.999Z";
/** Guests never write; a muted agent stays silent until its mute ends. */
const mayWrite = (member: AvalonChatMember, agent: boolean, now: number) =>
  member.role !== "guest" &&
  !(agent && member.mutedUntil !== null && Date.parse(member.mutedUntil) > now);
const isPicturedGroup = (chat: AvalonChat) =>
  (chat.kind === "team_group" || chat.kind === "project_group") && !avalonIsPeopleChat(chat);
/** A group's picture: three of its present members, the viewer only when too few others. */
const groupFaces = (rows: ReadonlyArray<AvalonChatMember>, viewer: string) => {
  const present = rows.filter((row) => row.leftAt === null);
  return {
    shown: [
      ...present.filter((row) => row.memberId !== viewer),
      ...present.filter((row) => row.memberId === viewer),
    ]
      .slice(0, 3)
      .map((row) => row.principal),
    count: present.length,
  };
};
const notAllowed = new AvalonChatError({
  reason: "not_allowed",
  message: "Chat operation not allowed.",
});
const requireRecord = Effect.fn("AvalonChatService.requireRecord")(function* <A, E, R>(
  effect: Effect.Effect<Option.Option<A>, E, R>,
) {
  const value = yield* effect;
  return Option.isSome(value) ? value.value : yield* notFound;
});

/** A card tap's failure as the client sees it: the refusal, a storage error, or a stale card. */
const cardTapError = (cause: AvalonChatError | SqlError.SqlError | Schema.SchemaError) =>
  isAvalonChatError(cause)
    ? cause
    : SqlError.isSqlError(cause)
      ? toPersistenceSqlError("AvalonChatService.cardTap")(cause)
      : new AvalonChatError({ reason: "invalid_state", message: "Invalid widget state." });

/** What the host asks on a card of its own (`AvalonAsks.open`, host source), drawn by `render`. */
type HostAsk = {
  readonly source: "host";
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly to: Asks.Recipient;
  readonly about: ReadonlyArray<string>;
  readonly dueAt?: number;
  /** When it stops taking answers, if not due + 7 days (`AvalonAsks.open`'s ceiling holds). */
  readonly expiresAt?: number;
  readonly clientId: string;
  /** The chat an agent asked from; without one Avalon asks for itself and wakes no agent. */
  readonly askerChatId?: AvalonChatId;
  readonly render: () => Pick<ChoiceCard.AskInput, "question" | "detail" | "options"> & {
    /** What the card shows and its buttons, where the default blocks would leave words out. */
    readonly blocks?: AvalonAskBlocks;
    readonly plans?: ReadonlyArray<
      | { readonly plan: CardPlans.CardPlan; readonly label: string; readonly line: string }
      | undefined
    >;
    readonly extras?: Pick<ChoiceCard.AskInput, "askedBy" | "whileOpen" | "draft" | "draftDoc">;
  };
};

const askError = (cause: unknown) =>
  isAvalonChatError(cause) ? cause : toPersistenceSqlError("AvalonChatService.askRecord")(cause);

const dismissError = (
  cause: AvalonChatError | Repository.RepositoryError | SqlError.SqlError | Schema.SchemaError,
) => (SqlError.isSqlError(cause) || Schema.isSchemaError(cause) ? cardTapError(cause) : cause);

const taskCardWidgetId = (input: { readonly chatId: AvalonChatId; readonly threadId: ThreadId }) =>
  encodeAction([input.chatId, input.threadId]).pipe(
    Effect.orDie,
    Effect.map((key) => AvalonWidgetId.make(`task:${key}`)),
  );

/** Presence states of an agent run still under way, for the chat list's `working`. */
const WORKING_PRESENCE: ReadonlySet<AvalonPresenceState> = new Set([
  "starting",
  "thinking",
  "working",
  "writing",
  "stalled",
]);

/** Earliest last-output time of any stalled agent run in the chat; undefined while none is stalled. */
function earliestStalledSince(lines: ReadonlyArray<AvalonPresenceLine>): IsoDateTime | undefined {
  let earliest: { readonly iso: IsoDateTime; readonly ms: number } | undefined;
  for (const line of lines) {
    if (line.state !== "stalled") continue;
    const ms = Date.parse(line.since);
    if (Number.isNaN(ms)) continue;
    if (earliest === undefined || ms < earliest.ms) earliest = { iso: line.since, ms };
  }
  return earliest?.iso;
}

/** A card is off a person's list while its chat hides it; one that can't be judged is too. */
const hiddenCards = (identity: PersonIdentity, widgetIds: ReadonlyArray<AvalonWidgetId>) =>
  hiddenChoiceCards(identity.orgId, identity.personId, widgetIds).pipe(
    Effect.orElseSucceed(() => new Set(widgetIds)),
  );

/**
 * What waits on a person in chats they are still in: the chat list's rule, and the open list's.
 * With `others`, after them, what of someone else's they may see (`listOwnersOpenWaiting`).
 */
export const waitingFor = Effect.fn("AvalonChatService.waitingFor")(function* (
  identity: PersonIdentity,
  options?: { readonly others: boolean },
) {
  const repo = yield* Repository.AvalonChatRepository;
  const sqlOpt = yield* Effect.serviceOption(SqlClient.SqlClient);
  const waiting: Array<AvalonWaitingItem> = [];
  for (const item of yield* repo.listOpenWaiting(identity))
    if (Option.isSome(yield* repo.activeMember({ ...item, principal: identity })))
      waiting.push(item);
  const combined =
    options?.others === true
      ? [...waiting, ...(yield* repo.listOwnersOpenWaiting(identity))]
      : waiting;
  if (combined.length === 0 || Option.isNone(sqlOpt)) return combined;
  const visible = yield* visibleChatsForPerson(
    identity,
    combined.map((item) => item.chatId),
  ).pipe(
    Effect.provideService(SqlClient.SqlClient, sqlOpt.value),
    Effect.orElseSucceed(() => new Set<AvalonChatId>()),
  );
  // Someone else's row is here by its own rule, for a holder who may not be in its chat.
  const hidden = yield* hiddenCards(
    identity,
    waiting.flatMap((item) => (item.widgetId === null ? [] : [item.widgetId])),
  ).pipe(Effect.provideService(SqlClient.SqlClient, sqlOpt.value));
  return combined.filter(
    (item) => visible.has(item.chatId) && (item.widgetId === null || !hidden.has(item.widgetId)),
  );
});

/** Someone else's row leaving a viewer's list: its ids and that it is settled, nothing it says. */
const waitingGone = (
  item: AvalonWaitingItem,
  resolvedAt: NonNullable<AvalonWaitingItem["resolvedAt"]>,
  resolution: AvalonWaitingItem["resolution"],
): AvalonWaitingItem => ({
  waitingId: item.waitingId,
  orgId: item.orgId,
  personId: item.personId,
  chatId: item.chatId,
  messageId: item.messageId,
  widgetId: item.widgetId,
  reason: item.reason,
  createdAt: item.createdAt,
  resolvedAt,
  resolution,
});

const make = Effect.gen(function* () {
  const floor = yield* Floor.AvalonFloor;
  const cards = yield* TaskCard.TaskCardIndex;
  const repo = yield* Repository.AvalonChatRepository;
  const asks = yield* Asks.AvalonAsks;
  const hub = yield* Hub.AvalonChatHub;
  const presence = yield* Effect.serviceOption(AvalonPresence);
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const typingTracker = makeTypingTracker();
  const clearUpdates = Option.match(settings, {
    onNone: () => Effect.succeed(false),
    onSome: (service) =>
      service.getSettings.pipe(
        Effect.map((value) => value.avalonClearUpdatesAfterReply),
        Effect.orElseSucceed(() => false),
      ),
  });
  // Absent where no attachments directory exists; a send with files is then refused.
  const attachmentStore = yield* Effect.serviceOption(AvalonAttachmentStore);
  const stop = yield* Effect.serviceOption(AvalonStop);
  const identities = yield* Effect.serviceOption(AvalonIdentity);
  // A deferral card's [Start now] hands its work to the lead's queue in the tap's transaction.
  const queue = yield* Effect.serviceOption(AvalonEventQueue);
  const dailyTurns = yield* LeadAccess.dailyTurns;
  /** For a stream event; left out of a chat that was never cleared. */
  const clearedAt = (clearedSeq: number) => (clearedSeq > 0 ? { clearedSeq } : {});
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  // Absent outside the server's layer: a chat list then hears no change of role while open.
  const refreshes = yield* Effect.serviceOption(AvalonRefreshHub);
  const resumeInbox = makeInboxResume();
  let onChoice: ChoiceAnswerHandler | undefined;
  let onMailRuleTap: MailRuleTapHandler | undefined;
  let onRefused: ChoiceRefusedHandler | undefined;
  let onDismiss: ChoiceDismissHandler | undefined;
  let onAhead: ChoiceAheadHandler | undefined;
  let deferralItems:
    | {
        readonly read: DeferralItemReader;
      }
    | undefined;
  const instanceClock = yield* Clock.Clock;
  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(
      Effect.provideService(Clock.Clock, instanceClock),
      Effect.mapError((cause) =>
        SqlError.isSqlError(cause)
          ? toPersistenceSqlError("AvalonChatService.transaction")(cause)
          : cause,
      ),
    );
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const reopenChoice = Effect.fn("AvalonChatService.reopenChoice")(function* (
    existing: AvalonWidget,
    state: AvalonChoiceCardState,
    awaiting: ReadonlyArray<AvalonPersonId>,
  ) {
    const at = yield* now;
    const widget = yield* repo.updateWidget({
      ...existing,
      audience: "chat",
      state,
      awaiting,
      expectedRevision: existing.revision,
      closedAt: null,
      updatedAt: at,
    });
    for (const personId of new Set(widget.awaiting)) {
      const item: AvalonWaitingItem = {
        orgId: existing.orgId,
        chatId: widget.chatId,
        waitingId: yield* decodeWaitingId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
        personId,
        messageId: widget.messageId,
        widgetId: widget.widgetId,
        reason: "question",
        createdAt: at,
        resolvedAt: null,
        resolution: null,
      };
      if (yield* repo.addWaiting(item)) {
        const added = Option.getOrElse(yield* repo.getWaiting(item), () => item);
        yield* hub.publish({ type: "waiting.updated", orgId: existing.orgId, item: added });
      }
    }
    yield* hub.publish({ type: "widget.updated", orgId: existing.orgId, widget });
  });
  const identityFor = Effect.fn("AvalonChatService.identityFor")(function* (
    caller: Caller,
    target: {
      readonly orgId?: AvalonOrgId;
      readonly chatId?: AvalonChatId;
      readonly widgetId?: AvalonWidgetId | undefined;
    },
  ) {
    if ("_tag" in caller) return caller;
    for (const identity of caller) {
      if (target.orgId !== undefined && target.orgId !== identity.orgId) continue;
      if (
        target.chatId !== undefined &&
        Option.isNone(yield* repo.getChat({ ...identity, chatId: target.chatId }))
      )
        continue;
      if (
        target.widgetId !== undefined &&
        Option.isNone(yield* repo.getWidget({ ...identity, widgetId: target.widgetId }))
      )
        continue;
      return identity;
    }
    return yield* notFound;
  });
  const personFor = Effect.fn("AvalonChatService.personFor")(function* (
    caller: PersonCaller,
    target: Parameters<typeof identityFor>[1],
  ) {
    const person = yield* identityFor(caller, target);
    return person._tag === "person" ? person : yield* notFound;
  });
  const activeMemberAndTask = Effect.fn("AvalonChatService.activeMemberAndTask")(function* (
    identity: Identity,
    chatId: AvalonChatId,
  ) {
    if (identity._tag === "person") {
      if (
        !(yield* personCanReadChat(identity.orgId, identity.personId, chatId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        return yield* notFound;
      const member = yield* requireRecord(
        repo.activeMember({ orgId: identity.orgId, chatId, principal: identity }),
      );
      const [chat] = yield* sql<{ taskRecordId: string | null }>`SELECT
          task_record_id AS "taskRecordId"
        FROM avalon_chats WHERE org_id = ${identity.orgId} AND chat_id = ${chatId} LIMIT 1`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatService.activeMemberFor")),
      );
      if (chat === undefined) return yield* notFound;
      return { member, taskRecordId: chat.taskRecordId };
    }
    const [chat] = yield* sql<{ taskRecordId: string | null }>`SELECT
        task_record_id AS "taskRecordId"
      FROM avalon_chats WHERE org_id = ${identity.orgId} AND chat_id = ${chatId} LIMIT 1`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatService.activeMemberFor")),
    );
    if (chat === undefined) return yield* notFound;
    const member = yield* requireRecord(
      repo.activeMember({ orgId: identity.orgId, chatId, principal: identity }),
    );
    if (
      !(yield* actorCanSeeChat(identity, chatId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ))
    )
      return yield* notFound;
    return { member, taskRecordId: chat.taskRecordId };
  });
  const activeMemberFor = (identity: Identity, chatId: AvalonChatId) =>
    activeMemberAndTask(identity, chatId).pipe(Effect.map(({ member }) => member));
  const memberAndTaskFor = Effect.fn("AvalonChatService.memberAndTaskFor")(function* (
    identity: Identity,
    chatId: AvalonChatId,
  ) {
    const found = yield* activeMemberAndTask(identity, chatId);
    if (identity._tag === "agent") {
      const agent = yield* requireRecord(repo.getAgent(identity));
      const thread = yield* requireRecord(repo.getAgentThread(identity));
      if (
        agent.retiredAt !== null ||
        thread.endedAt !== null ||
        thread.agentId !== agent.agentId ||
        agent.ownerPersonId !== identity.ownerPersonId ||
        !(
          identity.hostPosted === true ||
          (identity.wakeupId !== undefined
            ? yield* repo.wakeupRunning({ ...identity, wakeupId: identity.wakeupId })
            : identity.caller !== undefined &&
              (yield* repo.hasRunningWakeup({ ...identity, caller: identity.caller })))
        )
      )
        return yield* notAllowed;
    }
    return found;
  });
  const memberFor = (identity: Identity, chatId: AvalonChatId) =>
    memberAndTaskFor(identity, chatId).pipe(Effect.map(({ member }) => member));
  /** Seen up to `seq` (and answered, with `answered`); open screens and pushes hear when seen moved. */
  const moveMarks = Effect.fn("AvalonChatService.moveMarks")(function* (
    member: AvalonChatMember,
    seq: number,
    answered: boolean,
  ) {
    const previous = yield* repo.getReadState(member);
    const previousSeq = Option.isSome(previous) ? previous.value.lastReadSeq : 0;
    yield* repo.markRead({ ...member, seq, updatedAt: yield* now, answered });
    const updated = yield* requireRecord(repo.getReadState(member));
    if (Option.isSome(previous) && updated.lastReadSeq === previous.value.lastReadSeq) {
      return { moved: false, previousSeq };
    }
    yield* hub.publish({
      type: "read.updated",
      orgId: member.orgId,
      chatId: member.chatId,
      memberId: member.memberId,
      seq: updated.lastReadSeq,
    });
    return { moved: true, previousSeq };
  });
  /** A person answered here (a send, a reaction, a card answer): answered, and seen, up to `seq`. */
  const markAnswered = Effect.fn("AvalonChatService.markAnswered")(function* (
    member: AvalonChatMember,
    seq: number,
  ) {
    if (member.principal._tag !== "person") return;
    yield* moveMarks(member, seq, true);
  });
  /**
   * Another person's direct chat with a lead: the lead reads it only on a turn that person's
   * message there woke, never on its owner's. Stored rows decide.
   */
  const leadMayRead = Effect.fn("AvalonChatService.leadMayRead")(
    function* (agent: AgentIdentity, chatId: AvalonChatId) {
      const rows = yield* sql`SELECT 1 FROM avalon_chats c
        WHERE c.org_id = ${agent.orgId} AND c.chat_id = ${chatId} AND c.kind = 'direct'
          AND c.direct_key <> ${LeadAccess.directKey(agent.ownerPersonId, agent.agentId)}
        LIMIT 1`;
      if (rows.length === 0) return true;
      const asked = yield* sql`SELECT 1 FROM avalon_events e
        JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
          AND w.agent_id = e.agent_id AND w.status = 'running'
        WHERE e.org_id = ${agent.orgId} AND e.agent_id = ${agent.agentId}
          AND (w.wakeup_id = ${agent.wakeupId ?? null}
            OR (${agent.wakeupId ?? null} IS NULL AND w.thread_id = ${agent.threadId}))
          AND e.tag IN ('chat.message', 'widget.action')
          AND json_extract(e.json, '$.chatId') = ${chatId}
        LIMIT 1`;
      return asked.length > 0;
    },
    Effect.mapError(toPersistenceSqlError("AvalonChatService.leadMayRead")),
  );
  /** The turn an agent acts in now; undefined when it runs none. */
  const turnOf = Effect.fn("AvalonChatService.turnOf")(function* (agent: AgentIdentity) {
    const [row] =
      agent.wakeupId !== undefined
        ? [{ wakeupId: agent.wakeupId }]
        : yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
            WHERE org_id = ${agent.orgId} AND agent_id = ${agent.agentId}
              AND thread_id = ${agent.threadId} AND status = 'running'
            ORDER BY wakeup_id`;
    return row === undefined
      ? undefined
      : { orgId: agent.orgId, agentId: agent.agentId, wakeupId: row.wakeupId };
  });
  /** Whether the calling lead's running turn is shared (`effectiveAudience`); none found is. */
  const sharedTurn = Effect.fn("AvalonChatService.sharedTurn")(
    function* (agent: AgentIdentity) {
      const turn = yield* turnOf(agent);
      if (turn === undefined) return true;
      return (
        (yield* effectiveAudience(turn).pipe(Effect.provideService(SqlClient.SqlClient, sql))) ===
        "shared"
      );
    },
    Effect.mapError(toPersistenceSqlError("AvalonChatService.sharedTurn")),
  );
  /** For an agent's read: whoever its turn is for, so it is told only what they all may open. */
  const readFor = Effect.fn("AvalonChatService.readFor")(
    function* (identity: Identity) {
      if (identity._tag !== "agent") return { turnReaders: undefined };
      const turn = yield* turnOf(identity);
      return turn === undefined
        ? { turnReaders: undefined }
        : {
            turnReaders: yield* turnReaders(turn).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            ),
          };
    },
    Effect.mapError(toPersistenceSqlError("AvalonChatService.readFor")),
  );
  /** Who reads a doc a message points at: a person, or a lead's turn by its stored audience. */
  const docViewer = (identity: Identity) =>
    identity._tag === "agent"
      ? Effect.all([sharedTurn(identity), readFor(identity)]).pipe(
          Effect.map(([shared, readers]) => ({
            sharedTurn: shared,
            turnReaders: readers.turnReaders ?? null,
          })),
        )
      : Effect.succeed(identity);
  const redactForViewer = (
    orgId: AvalonOrgId,
    viewer:
      | { readonly personId: AvalonPersonId }
      | {
          readonly sharedTurn: boolean;
          readonly turnReaders: ReadonlyArray<AvalonPersonId> | null;
        },
    page: {
      readonly messages: ReadonlyArray<AvalonMessage>;
      readonly widgets: ReadonlyArray<AvalonWidget>;
    },
  ) =>
    docsForViewer(orgId, viewer, page).pipe(
      // Before the cards are judged, so one isn't shut for words this viewer reads another way.
      Effect.flatMap((next) => namedForViewer(orgId, viewer, next)),
      Effect.flatMap((next) => cardsForViewer(orgId, viewer, next)),
      Effect.flatMap((next) =>
        repliesForViewer(orgId, viewer, next.messages).pipe(
          Effect.map((messages) => ({ ...next, messages })),
        ),
      ),
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonChatService.privateDocs")),
    );
  /** A person's words are the chat's; a lead's are the owner's alone on an owner-only turn. */
  // A mail rule card stays owner-only in an owner's direct chat; a teammate's own reads as shared.
  const mailRuleAudience = (orgId: AvalonOrgId, chatId: AvalonChatId) =>
    chatShared(sql, { orgId, chatId }).pipe(
      Effect.map((shared): WriteAudience => (shared ? "chat" : "owner")),
      Effect.mapError(toPersistenceSqlError("AvalonChatService.mailRuleAudience")),
    );
  const authorAudience = (identity: Identity) =>
    identity._tag === "agent"
      ? sharedTurn(identity).pipe(
          Effect.map((shared): WriteAudience => (shared ? "chat" : "owner")),
        )
      : Effect.succeed<WriteAudience>("chat");
  const authorFor = (identity: Identity, member: AvalonChatMember): AvalonAuthor =>
    identity._tag === "person"
      ? { _tag: "human", personId: identity.personId, memberId: member.memberId }
      : {
          _tag: "agent",
          agentId: identity.agentId,
          ownerPersonId: identity.ownerPersonId,
          threadId: identity.threadId,
          memberId: member.memberId,
        };
  /**
   * Whether a two-party chat joins a pair that may not message each other now (`Reach`): checked
   * at every write, so no member row, promotion or demotion carries a write across it.
   */
  const pairClosed = Effect.fn("AvalonChatService.pairClosed")(
    function* (identity: Identity, member: AvalonChatMember) {
      const others = yield* sql<{ personId: AvalonPersonId | null; agentId: AvalonAgentId | null }>`
        SELECT m.person_id AS "personId", m.agent_id AS "agentId" FROM avalon_chats c
        JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.left_at IS NULL AND m.member_id <> ${member.memberId}
        WHERE c.org_id = ${member.orgId} AND c.chat_id = ${member.chatId}
          AND (c.kind = 'direct' OR (c.kind = 'team_group'
            AND substr(c.team_id, 1, ${AVALON_PEOPLE_CHAT_TEAM_PREFIX.length}) = ${AVALON_PEOPLE_CHAT_TEAM_PREFIX}))
        ORDER BY m.member_id`;
      const other = others.length === 1 ? others[0] : undefined;
      if (other === undefined) return false;
      const party =
        other.agentId !== null
          ? Reach.agent(other.agentId)
          : other.personId !== null
            ? Reach.person(other.personId)
            : undefined;
      if (party === undefined) return false;
      const self =
        identity._tag === "person"
          ? Reach.person(identity.personId)
          : Reach.agent(identity.agentId);
      return (
        (yield* Reach.mayReach(member.orgId, self, party).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        )) === "restricted"
      );
    },
    Effect.mapError(toPersistenceSqlError("AvalonChatService.pairClosed")),
  );
  /** A person's direct chat with an agent that can answer: retired, or no lead to wake, refuses. */
  const answerable = Effect.fn("AvalonChatService.answerable")(function* (
    person: PersonIdentity,
    chatId: AvalonChatId,
  ) {
    const [agent] = yield* sql<{ name: string; retired: number; lead: number }>`
        SELECT a.display_name AS name, a.retired_at IS NOT NULL AS retired,
          a.role = 'lead' AS lead
        FROM avalon_chats c
        JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'agent' AND m.left_at IS NULL
        JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
        WHERE c.org_id = ${person.orgId} AND c.chat_id = ${chatId} AND c.kind = 'direct'
        ORDER BY a.agent_id LIMIT 1`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatService.answerable")),
    );
    if (agent === undefined || (agent.retired === 0 && agent.lead === 1)) return;
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message:
        agent.retired === 1
          ? `${agent.name} has been retired, so this wasn't sent.`
          : `${agent.name} doesn't answer messages here, so this wasn't sent.`,
    });
  });
  const canWrite = Effect.fn("AvalonChatService.canWrite")(function* (
    identity: Identity,
    member: AvalonChatMember,
  ) {
    if (!mayWrite(member, identity._tag === "agent", yield* Clock.currentTimeMillis))
      return yield* notAllowed;
    if (yield* pairClosed(identity, member)) return yield* notAllowed;
  });
  /**
   * The owner side of a chat: a person in it who is owner level now. The stored `owner` role only
   * says who runs a group (a teammate who made it, too), so it is not asked.
   */
  const ownerSide = Effect.fn("AvalonChatService.ownerSide")(function* (
    identity: Identity,
    member: AvalonChatMember,
  ) {
    if (identity._tag !== "person" || member.role === "guest") return false;
    return yield* ownerLevel(identity.orgId, identity.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  });
  const ownDirectChat = Effect.fn("AvalonChatService.ownDirectChat")(
    function* (identity: PersonIdentity, chatId: AvalonChatId) {
      const prefix = `${identity.personId}:`;
      const rows = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${identity.orgId}
        AND chat_id = ${chatId} AND kind = 'direct'
        AND substr(direct_key, 1, ${prefix.length}) = ${prefix} LIMIT 1`;
      return rows.length > 0;
    },
    Effect.mapError(toPersistenceSqlError("AvalonChatService.ownDirectChat")),
  );
  /**
   * The doc versions holding this file, as the asset route serves them: by the one rule for a
   * doc's file (`docFileServed`), the owner level too, but never while the file is in Trash or
   * once deleted for good. `pictures` picks a picture's versions (and its images on replies).
   */
  const docVersionsServed = Effect.fn("AvalonChatService.docVersionsServed")(function* (
    person: PersonIdentity,
    attachmentId: string,
    pictures: boolean,
    keptImages?: ReadonlyArray<string>,
  ) {
    const owner = yield* ownerLevel(person.orgId, person.personId);
    const rows = yield* sql<{ served: number }>`SELECT
          (r.record_id IS NOT NULL AND ${owner ? sql`NOT ${avalonDocFileGone(sql)}` : avalonDocFileServed(sql, person.personId, keptImages)}) AS served
        FROM avalon_doc_versions pv LEFT JOIN avalon_docs r ON r.org_id = pv.org_id AND r.record_id = pv.record_id
        WHERE pv.org_id = ${person.orgId}
          AND ${pictures ? sql`r.origin_key LIKE ${`${PICTURE_DOC_ORIGIN}%`}` : sql`1 = 1`}
          AND (pv.record_id, pv.version) IN (SELECT record_id, version FROM avalon_doc_versions
              WHERE org_id = ${person.orgId} AND file_attachment_id = ${attachmentId}
            UNION SELECT record_id, version FROM avalon_picture_images
              WHERE org_id = ${person.orgId} AND attachment_id = ${attachmentId}
                AND ${pictures ? sql`1 = 1` : sql`1 = 0`})
        ORDER BY pv.record_id, pv.version`;
    return rows.length === 0 ? undefined : rows.some((row) => row.served === 1);
  });
  /**
   * A doc version's file only where `docVersionsServed` lets it, and then still narrower: mail
   * saved for one person is theirs alone, the owner's included; a made file is the asking
   * person's or its agent's owner's, and the company's mail the owner level's. A file a doc's
   * markdown shows, or the company's logo, is read by the org's owner.
   */
  const docFileReadable = (caller: PersonCaller, attachmentId: string) =>
    Effect.forEach("_tag" in caller ? [caller] : caller, (person) =>
      Effect.gen(function* () {
        const served = yield* docVersionsServed(person, attachmentId, false);
        if (served === false) return false;
        const [imported] = yield* sql<{ privateTo: string | null }>`SELECT
            json_extract(file_json, '$.source.privateTo') AS "privateTo"
          FROM avalon_doc_versions
          WHERE org_id = ${person.orgId} AND file_attachment_id = ${attachmentId}
            AND json_extract(file_json, '$.source.kind') = 'mail'
          LIMIT 1`;
        if (imported !== undefined)
          return imported.privateTo === null
            ? yield* ownerLevel(person.orgId, person.personId)
            : imported.privateTo === person.personId;
        const made = yield* sql`SELECT 1 FROM avalon_doc_versions v
          JOIN avalon_doc_jobs j ON j.org_id = v.org_id AND j.worker_id = v.worker_id
          LEFT JOIN avalon_agents a ON a.org_id = j.org_id AND a.agent_id = j.agent_id
          WHERE v.org_id = ${person.orgId} AND v.file_attachment_id = ${attachmentId}
            AND (a.owner_person_id = ${person.personId} OR j.asked_by_person_id = ${person.personId})
          LIMIT 1`;
        if (made.length > 0) return true;
        const shown = yield* sql`SELECT 1 FROM avalon_doc_files f
          JOIN avalon_docs r ON r.org_id = f.org_id AND r.record_id = f.record_id
          WHERE f.org_id = ${person.orgId} AND f.attachment_id = ${attachmentId}
            AND NOT ${avalonDocFileGone(sql)}
          UNION ALL SELECT 1 FROM avalon_company_profile
          WHERE org_id = ${person.orgId}
            AND json_extract(profile_json, '$.logo.attachmentId') = ${attachmentId}
          LIMIT 1`;
        return shown.length > 0 && (yield* isOrgOwner(person.orgId, person.personId));
      }),
    ).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.map((found) => found.some(Boolean)),
      Effect.mapError(toPersistenceSqlError("AvalonChatService.docFileReadable")),
    );
  /** A file kept once its chat was cleared opens for whom it did then (`keptFiles.ts`). */
  const keptReaderSees = Effect.fn("AvalonChatService.keptReaderSees")(
    function* (identity: PersonIdentity, attachmentId: string) {
      const reader = yield* keptReaderChat(sql, identity.orgId, identity.personId, attachmentId);
      if (reader === undefined) return false;
      // A deleted chat is seen as its row was: a task chat's file only while the task is.
      return reader.standing === 1
        ? yield* actorCanSeeChat(identity, reader.chatId)
        : yield* sightOf(identity, reader.teamId, reader.taskRecordId);
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  /**
   * A picture version's file or its image in the chat, by `docVersionsServed`; undefined when the
   * file is no picture's. An image whose chat was cleared counts as read by whom it still opens
   * for as a kept file, and by nobody else.
   */
  const pictureReadable = (caller: PersonCaller, attachmentId: string) =>
    Effect.forEach("_tag" in caller ? [caller] : caller, (person) =>
      Effect.gen(function* () {
        const served = yield* docVersionsServed(person, attachmentId, true);
        if (served !== false) return served;
        const kept = yield* sql<{ id: string }>`SELECT DISTINCT img.attachment_id AS id
          FROM avalon_picture_images img JOIN avalon_kept_file_readers kr ON kr.org_id = img.org_id
            AND kr.attachment_id = lower(img.attachment_id) AND kr.person_id = ${person.personId}
          WHERE img.org_id = ${person.orgId} AND img.record_id IN (SELECT record_id
              FROM avalon_doc_versions WHERE org_id = ${person.orgId} AND file_attachment_id = ${attachmentId}
            UNION SELECT record_id FROM avalon_picture_images
              WHERE org_id = ${person.orgId} AND attachment_id = ${attachmentId})
          ORDER BY id`;
        const seen: Array<string> = [];
        for (const { id } of kept) if (yield* keptReaderSees(person, id)) seen.push(id);
        return (
          seen.length > 0 && (yield* docVersionsServed(person, attachmentId, true, seen)) === true
        );
      }),
    ).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.map((found) =>
        found.every((one) => one === undefined) ? undefined : found.some((one) => one === true),
      ),
      Effect.mapError(toPersistenceSqlError("AvalonChatService.pictureReadable")),
    );
  /** Whether the member may read the message: nothing from before they joined. */
  const readable = (member: AvalonChatMember, messageId: string, floorOf?: string) =>
    memberReads(sql, { orgId: member.orgId, memberId: member.memberId, messageId, floorOf }).pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatService.readable")),
    );
  /** The card a person's tap is on, and their membership: active, writing, and reading it. */
  const tapTarget = Effect.fn("AvalonChatService.tapTarget")(function* (
    identity: PersonIdentity,
    widgetId: AvalonWidgetId,
  ) {
    const widget = yield* requireRecord(repo.getWidget({ orgId: identity.orgId, widgetId }));
    const member = yield* memberFor(identity, widget.chatId);
    yield* canWrite(identity, member);
    if (!(yield* readable(member, widget.messageId))) return yield* notFound;
    return { widget, member };
  });
  const terminalChoiceOutcome = Effect.fn("AvalonChatService.terminalChoiceOutcome")(function* (
    widget: AvalonWidget,
  ) {
    const { state } = widget;
    const row = yield* questionForCard(widget).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(cardTapError),
    );
    const expired = ChoiceCard.choiceExpired(widget, yield* Clock.currentTimeMillis);
    const timed = Predicate.hasProperty(state, "untilAnswered") && state.untilAnswered === true;
    // Long-lived Undo and leaver cards use untilAnswered too, with their own posting keys.
    const orphan =
      row === undefined &&
      timed &&
      (yield* repo.getMessage(widget)).pipe(
        Option.exists((message) =>
          [STORED_ID.ask, STORED_ID.askFor, STORED_ID.askedHeld, STORED_ID.questionRaise].some(
            (prefix) => message.clientMessageId?.startsWith(prefix),
          ),
        ),
      );
    const outcome: AvalonChoiceOutcome | undefined = expired
      ? { title: "Question expired", text: "This question expired without an answer." }
      : orphan
        ? { title: "Question closed", text: "This question is no longer available." }
        : row !== undefined && row.state !== "open"
          ? { title: "Question closed", text: "This question was already settled." }
          : undefined;
    return outcome;
  });
  /** `readable`, and for a shared turn nothing below the chat's history floor, as `read` gives it. */
  const callerReads = Effect.fn("AvalonChatService.callerReads")(function* (
    identity: Identity,
    member: AvalonChatMember,
    messageId: string,
  ) {
    const floorOf =
      identity._tag === "agent" && (yield* sharedTurn(identity)) ? member.chatId : undefined;
    return yield* readable(member, messageId, floorOf);
  });
  const resolve = Effect.fn("AvalonChatService.resolve")(function* (
    item: AvalonWaitingItem,
    resolution: string,
  ) {
    if (yield* repo.resolveWaiting({ ...item, resolution, resolvedAt: yield* now })) {
      const updated = yield* requireRecord(repo.getWaiting(item));
      yield* sql.afterCommit(
        hub.publish({ type: "waiting.updated", orgId: item.orgId, item: updated }),
      );
      return updated;
    }
    return item;
  });
  const resolveRelayedRequest = Effect.fn("AvalonChatService.resolveRelayedRequest")(function* (
    message: AvalonMessage,
    relayKey: string,
  ) {
    const sender = relayPerson(message);
    const wakeupId = relayWakeup(relayKey);
    if (sender === undefined || wakeupId === undefined || message.author._tag !== "agent") return;
    const { orgId, chatId } = message;
    const { agentId } = message.author;
    const [request] = yield* sql<{ waitingId: AvalonWaitingId }>`SELECT w.waiting_id AS "waitingId"
      FROM avalon_chats c
      JOIN avalon_chat_members recipient ON recipient.org_id = c.org_id AND recipient.chat_id = c.chat_id
        AND recipient.principal_kind = 'person' AND recipient.left_at IS NULL
        AND c.direct_key = recipient.person_id || ':' || ${agentId}
      JOIN avalon_waiting w ON w.org_id = c.org_id AND w.person_id = ${sender}
        AND w.reason = 'question' AND w.widget_id IS NULL AND w.resolved_at IS NULL
      JOIN avalon_messages r ON r.org_id = w.org_id AND r.message_id = w.message_id
        AND r.chat_id = w.chat_id AND r.status = 'posted' AND r.author_agent_id = ${agentId}
        AND json_extract(r.relay_json, '$.kind') = 'sent_by'
        AND json_extract(r.relay_json, '$.personId') = recipient.person_id
      JOIN avalon_events e ON e.org_id = w.org_id AND e.agent_id = ${agentId}
        AND e.wakeup_id = ${wakeupId} AND json_extract(e.json, '$.origin') IS NULL
      JOIN avalon_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
        AND m.chat_id = w.chat_id AND m.seq > r.seq
        AND m.status = 'posted' AND m.author_person_id = w.person_id
        AND ${sql.literal(typedSql("m"))}
        AND ((e.tag = 'chat.message' AND m.kind = 'text' AND trim(m.body) <> '')
          OR (e.tag = 'widget.action' AND m.kind = 'widget_action'
            AND json_extract(e.json, '$.chatId') = m.chat_id
            AND EXISTS (SELECT 1 FROM avalon_widgets card WHERE card.org_id = m.org_id
              AND card.widget_id = m.widget_id AND card.chat_id = w.chat_id)))
      WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.kind = 'direct'
        AND w.chat_id <> c.chat_id
        AND (m.reply_to IS NULL OR m.reply_to = r.message_id
          OR NOT EXISTS (SELECT 1 FROM avalon_messages other WHERE other.org_id = m.org_id
            AND other.message_id = m.reply_to
            AND json_extract(other.relay_json, '$.kind') = 'sent_by'
            AND json_extract(other.relay_json, '$.personId') IS NOT NULL))
        AND NOT EXISTS (SELECT 1 FROM avalon_messages sent WHERE sent.org_id = c.org_id
          AND sent.chat_id = c.chat_id AND sent.author_agent_id = ${agentId}
          AND sent.seq < ${message.seq}
          AND (sent.client_message_id = ${Repository.storedClientId("send", relayKey)}
            OR (substr(sent.message_id, 1, ${HELD_ID.length}) = ${HELD_ID}
              AND EXISTS (SELECT 1 FROM avalon_held_posts h
                WHERE h.hold_id = substr(sent.message_id, ${HELD_ID.length + 1})
                  AND h.org_id = c.org_id AND h.chat_id = c.chat_id AND h.kind = ${relayKey}
                  AND h.agent_id = ${agentId}))))
      ORDER BY CASE WHEN e.tag = 'chat.message' AND m.reply_to = r.message_id THEN 0 ELSE 1 END,
        r.seq, w.waiting_id LIMIT 1`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatService.resolveRelayedRequest")),
    );
    if (request !== undefined)
      yield* resolve(yield* requireRecord(repo.getWaiting({ orgId, ...request })), "answered");
  });

  const closeTerminalChoice = Effect.fn("AvalonChatService.closeTerminalChoice")(function* (
    widget: AvalonWidget,
    outcome: AvalonChoiceOutcome,
  ) {
    const card = yield* decodeChoiceCard(widget.state).pipe(Effect.mapError(cardTapError));
    const at = yield* now;
    const closed = yield* repo.updateWidget({
      ...widget,
      audience: "chat",
      state: { ...card, outcome },
      awaiting: [],
      expectedRevision: widget.revision,
      closedAt: at,
      updatedAt: at,
    });
    for (const item of yield* repo.waitingForWidget(closed)) yield* resolve(item, "closed");
    yield* sql.afterCommit(
      hub.publish({ type: "widget.updated", orgId: widget.orgId, widget: closed }),
    );
  });
  const add = Effect.fn("AvalonChatService.add")(function* (
    identity: Identity,
    input: WaitingInput,
  ) {
    const member = yield* memberFor(identity, input.chatId);
    yield* canWrite(identity, member);
    const waitingId = yield* decodeWaitingId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie);
    const item: AvalonWaitingItem = {
      ...input,
      orgId: identity.orgId,
      waitingId,
      createdAt: yield* now,
      resolvedAt: null,
      resolution: null,
    };
    if (yield* repo.addWaiting(item)) {
      // As stored, so a card's row has its question.
      const added = Option.getOrElse(yield* repo.getWaiting(item), () => item);
      const publish = hub.publish({ type: "waiting.updated", orgId: identity.orgId, item: added });
      yield* added.askId === undefined ? publish : sql.afterCommit(publish);
      return added;
    }
    const existing = (yield* repo.listOpenWaiting({
      orgId: identity.orgId,
      personId: input.personId,
    })).find((row) => row.widgetId === input.widgetId && row.chatId === input.chatId);
    if (existing === undefined) return yield* notFound;
    return existing;
  });
  /**
   * One thing waiting is one row: an agent's question asked in words and on its card in the same
   * chat is the card. That person's open question rows there from that agent, cards included.
   */
  const agentTextQuestions = Effect.fn("AvalonChatService.agentTextQuestions")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly personId: AvalonPersonId;
    readonly agentId: AvalonAgentId;
  }) {
    const open = yield* repo.listOpenWaiting({ orgId: input.orgId, personId: input.personId });
    const rows: Array<AvalonWaitingItem> = [];
    for (const item of open) {
      if (item.chatId !== input.chatId || item.reason !== "question" || item.messageId === null)
        continue;
      const asked = yield* repo.getMessage({ orgId: input.orgId, messageId: item.messageId });
      if (
        Option.isSome(asked) &&
        asked.value.author._tag === "agent" &&
        asked.value.author.agentId === input.agentId &&
        relayPerson(asked.value) === undefined
      )
        rows.push(item);
    }
    return rows;
  });
  const post = Effect.fn("AvalonChatService.post")(function* (
    identity: Identity,
    member: AvalonChatMember,
    input: {
      readonly chatId: AvalonChatId;
      readonly body: string;
      readonly attachments?: ReadonlyArray<AvalonAttachment> | undefined;
      readonly refs?: ReadonlyArray<AvalonMessageRefInput> | undefined;
      readonly fileRefs?: ReadonlyArray<AvalonMessageFileRef> | undefined;
      readonly intent: AvalonAgentIntent | null;
      readonly mentions: ReadonlyArray<AvalonMemberId>;
      readonly replyTo: AvalonMessageId | null;
      readonly widgetId: AvalonWidgetId | null;
      readonly kind: "text" | "widget_action";
      readonly publish?: boolean;
      readonly serverCard?: true;
      readonly placeReplyFigures?: true | "named" | undefined;
      readonly pictureRefs?: ReadonlyArray<Repository.PictureDoc> | undefined;
      readonly floorRunId?: string | null;
      readonly clientId: { readonly kind: "send" | "act"; readonly id: string } | null;
      readonly forChat?: boolean;
      /** A mail rule card's write audience (`mailRuleAudience`). */
      readonly serverMailRule?: WriteAudience;
      readonly relay?: AvalonMessageRelay | undefined;
      readonly passedOn?: AvalonMessageOrigin | undefined;
      readonly keySource?: string | undefined;
      /** False for a tap whose fixed action the server ran: it answers nothing else here. */
      readonly replies?: false;
      readonly silent?: true | undefined;
    },
  ) {
    // A reply the caller names must be one it may read; a hidden one reads as missing.
    if (
      input.kind === "text" &&
      input.replyTo !== null &&
      !(yield* callerReads(identity, member, input.replyTo))
    )
      return yield* notFound;
    const id = SecureRandom.uuidV4Unsafe();
    const messageId = yield* decodeMessageId(
      input.serverCard === true ? `${SERVER_POST_ID_PREFIX}${id}` : id,
    ).pipe(Effect.orDie);
    const message = yield* repo.insertMessage({
      orgId: identity.orgId,
      audience:
        input.serverMailRule !== undefined
          ? input.serverMailRule
          : input.forChat === true
            ? "chat"
            : yield* authorAudience(identity),
      caller: identity._tag === "agent" ? identity.caller : undefined,
      wakeupId: identity._tag === "agent" ? identity.wakeupId : undefined,
      placeReplyFigures: input.placeReplyFigures,
      ...(input.pictureRefs === undefined ? {} : { pictureRefs: input.pictureRefs }),
      ...(identity._tag === "agent" && identity.hostPosted === true
        ? {
            serverPosted:
              input.serverMailRule !== undefined ? ("mail_rule" as const) : (true as const),
          }
        : {}),
      chatId: input.chatId,
      messageId,
      author: authorFor(identity, member),
      kind: input.kind,
      body: input.body,
      ...(input.attachments === undefined || input.attachments.length === 0
        ? {}
        : { attachments: input.attachments }),
      ...(input.refs === undefined || input.refs.length === 0 ? {} : { refs: input.refs }),
      ...(input.fileRefs === undefined || input.fileRefs.length === 0
        ? {}
        : { fileRefs: input.fileRefs }),
      intent: input.intent,
      mentions: input.mentions,
      replyTo: input.replyTo,
      widgetId: input.widgetId,
      floorRunId: input.floorRunId ?? null,
      ...(input.forChat === true && input.relay !== undefined ? { relay: input.relay } : {}),
      ...(identity._tag === "person" && input.passedOn !== undefined
        ? { origin: input.passedOn }
        : {}),
      ...(input.silent === true ? { silent: true as const } : {}),
      status: "posted",
      sentBy: null,
      clientMessageId: input.clientId,
      createdAt: yield* now,
      editedAt: null,
    });
    if (message.messageId !== messageId) return message;
    // A group message queues its wakes below, and each copies this stamp as it is queued.
    yield* stampEvent(identity.orgId, keyMessageSourceKey(message.messageId), input.keySource).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonChatService.keySource")),
    );
    const codingAgentPrefix = codingAgentSource("");
    const viaLabel =
      input.keySource !== undefined && input.keySource.startsWith(codingAgentPrefix)
        ? input.keySource.slice(codingAgentPrefix.length).trim().slice(0, 80)
        : "";
    const stampedMessage: AvalonMessage =
      viaLabel === "" ? message : { ...message, viaCodingAgent: { label: viaLabel } };
    let queuedInSend = false;
    if (stampedMessage.author._tag === "human") {
      const chat = yield* requireRecord(repo.getChat(member));
      yield* floor.open(stampedMessage, chat);
      if (
        chat.kind !== "direct" &&
        stampedMessage.kind === "text" &&
        stampedMessage.origin === undefined &&
        Option.isSome(queue)
      ) {
        const queuedAgents = yield* queueForMessage(stampedMessage, {
          dailyTurns,
          catchingUp: false,
        }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(Repository.AvalonChatRepository, repo),
          Effect.provideService(Hub.AvalonChatHub, hub),
          Effect.provideService(AvalonEventQueue, queue.value),
          Effect.mapError((error) =>
            SqlError.isSqlError(error)
              ? toPersistenceSqlError("AvalonChatService.queueForMessage")(error)
              : error,
          ),
        );
        queuedInSend = true;
        if (queuedAgents.length > 0 && Option.isSome(presence)) {
          yield* sql.afterCommit(
            Effect.forEach(
              queuedAgents,
              (agentId) =>
                showQueuedLine(presence, identity.orgId, stampedMessage.chatId, agentId).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                ),
              { discard: true },
            ),
          );
        }
      }
    }
    if (input.publish === false) return stampedMessage;
    if (
      identity._tag === "agent" &&
      identity.wakeupId !== undefined &&
      input.clientId?.kind === "send" &&
      relayWakeup(input.clientId.id) === identity.wakeupId
    )
      yield* resolveRelayedRequest(stampedMessage, input.clientId.id);
    yield* hub.publish({
      type: "message.posted",
      orgId: identity.orgId,
      message: stampedMessage,
      ...(queuedInSend ? { queued: true as const } : {}),
    });
    if (message.author._tag === "agent" && message.intent === "question") {
      const chat = yield* requireRecord(repo.getChat(member));
      const members = yield* repo.listMembers(member);
      for (const recipient of members) {
        if (recipient.leftAt !== null || recipient.principal._tag !== "person") continue;
        if (chat.kind !== "direct" && !message.mentions.includes(recipient.memberId)) continue;
        const asked = yield* agentTextQuestions({
          orgId: identity.orgId,
          chatId: message.chatId,
          personId: recipient.principal.personId,
          agentId: message.author.agentId,
        });
        if (asked.some((item) => item.widgetId !== null)) continue;
        yield* add(identity, {
          chatId: message.chatId,
          personId: recipient.principal.personId,
          messageId: message.messageId,
          widgetId: null,
          reason: "question",
        });
      }
    }
    if (identity._tag === "person" && message.origin === undefined && input.replies !== false) {
      // Their words answer an agent's question asked in text here before them.
      yield* answerByReply({
        orgId: identity.orgId,
        chatId: message.chatId,
        personId: identity.personId,
        now: Date.parse(message.createdAt),
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("AvalonChatService.answerByReply")),
      );
      const relays: Array<AvalonWaitingItem> = [];
      for (const item of yield* repo.listOpenWaiting(identity)) {
        if (
          item.chatId !== message.chatId ||
          item.reason !== "question" ||
          item.messageId === null ||
          item.askId !== undefined
        )
          continue;
        // A card still taking taps waits for its tap, such as a send card's Confirm.
        if (item.widgetId !== null) {
          const card = yield* repo.getWidget({ orgId: identity.orgId, widgetId: item.widgetId });
          if (
            Option.isSome(card) &&
            card.value.closedAt === null &&
            ((Predicate.hasProperty(card.value.state, "askId") &&
              card.value.state.askId !== undefined) ||
              !ChoiceCard.choiceExpired(card.value, Date.parse(yield* now)))
          )
            continue;
        }
        const question = yield* requireRecord(
          repo.getMessage({ orgId: identity.orgId, messageId: item.messageId }),
        );
        if (question.seq >= message.seq) continue;
        if (relayPerson(question) !== undefined) relays.push(item);
        else yield* resolve(item, "answered");
      }
      // Words that don't say which of several requests they answer close none: each closes once
      // word goes back to whoever asked (`resolveRelayedRequest`), as an owner's always does.
      const answered =
        message.replyTo === null
          ? relays.length === 1
            ? relays
            : []
          : relays.filter((item) => item.messageId === message.replyTo);
      if (
        answered.length > 0 &&
        message.kind === "text" &&
        !(yield* ownerLevel(identity.orgId, identity.personId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        for (const item of answered) yield* resolve(item, "answered");
    }
    return stampedMessage;
  });
  /** After a refused tap rolled back: what its card's answers hand on, such as a redraw. */
  const refusedTap = (caller: PersonCaller, input: AvalonWidgetsActInput, error: unknown) => {
    const refused = onRefused;
    if (refused === undefined || !isAvalonChatError(error) || error.reason !== "conflict")
      return Effect.void;
    return personFor(caller, input).pipe(
      Effect.flatMap((identity) =>
        refused({ orgId: identity.orgId, widgetId: input.widgetId, error }),
      ),
      Effect.ignore,
    );
  };
  /** A tap can refuse after rolling back, or after committing the closure of a settled card. */
  const refusedAfter = <E, R>(
    effect: Effect.Effect<AvalonMessage | AvalonChatError, E, R>,
    caller: PersonCaller,
    input: AvalonWidgetsActInput,
  ) =>
    transaction(effect).pipe(
      Effect.tapError((error) => refusedTap(caller, input, error)),
      Effect.map((result) =>
        isAvalonChatError(result) ? Result.fail(result) : Result.succeed(result),
      ),
      Effect.flatMap(Effect.fromResult),
    );
  // A tap, or an owner's yes/no reaction mapped to its option: the same checks and compare-and-set.
  const actOn = Effect.fn("AvalonChatService.actOn")(function* (
    identity: PersonIdentity,
    member: AvalonChatMember,
    widget: AvalonWidget,
    request: AvalonWidgetsActInput,
    reaction: { readonly emoji: AvalonReactionEmoji } | null,
    committed?: DeferralCard.DeferralCommitted,
  ) {
    if (widget.type === "chart" || widget.type === AVALON_VISUAL_CARD_TYPE)
      return yield* invalidState;
    // A deferral tap that committed answers its exact repeat as it did, whatever the card shows now.
    if (widget.type === "deferral") {
      const repeat = yield* repo.findClientMessage({
        ...member,
        kind: "act",
        clientId: request.clientActionId,
      });
      const sent = Option.flatMap(repeat, (message) => decodeTapBody(message.body));
      if (
        Option.isSome(repeat) &&
        Option.isSome(sent) &&
        repeat.value.author._tag === "human" &&
        repeat.value.author.personId === identity.personId &&
        repeat.value.widgetId === request.widgetId &&
        sent.value.widgetId === request.widgetId &&
        sent.value.revision === request.revision &&
        sent.value.actionId === request.actionId &&
        sent.value.value === request.value
      )
        return repeat.value;
    }
    const choice = widget.type === "choice" ? yield* ChoiceCard.readChoice(widget, request) : null;
    if (
      choice !== null &&
      (yield* sendTapRefused(identity.orgId, request.widgetId, choice.card, identity.personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("AvalonChatService.sendTapRefused")),
      ))
    )
      return yield* notAllowed;
    const reminder =
      widget.type === "reminder"
        ? yield* ReminderCard.describeReminderTap(widget, request.actionId, request.value)
        : null;
    const scheduled =
      widget.type === "scheduled_task"
        ? yield* ScheduledTasks.describeScheduledTaskTap(
            widget,
            request.actionId,
            request.value,
          ).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.mapError(cardTapError))
        : null;
    const deferral =
      widget.type === "deferral" &&
      request.actionId !== "undo" &&
      request.actionId !== "start_again"
        ? yield* DeferralCard.describeDeferralTap(widget, request.actionId, request.value)
        : null;
    const tap = choice ?? reminder ?? scheduled ?? deferral;
    // An option that runs a fixed action runs it for a tap only, never for a reaction.
    const sealed =
      choice === null
        ? undefined
        : yield* CardPlans.planFor({
            orgId: identity.orgId,
            chatId: widget.chatId,
            widgetId: widget.widgetId,
            optionId: choice.option.optionId,
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.mapError(cardTapError));
    if (sealed !== undefined && reaction === null && sealed.plan === undefined)
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message:
          "This button's action is no longer offered, so nothing was done. Dismiss the card.",
      });
    if (sealed !== undefined && reaction !== null)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "This option runs only from a tap on it.",
      });
    // A question asked for another chat answers there: its tap starts no turn here.
    const runs =
      (sealed?.plan !== undefined &&
        !(
          (sealed.plan.kind === "space_publish" ||
            sealed.plan.kind === "space_act" ||
            sealed.plan.kind === "space_import" ||
            sealed.plan.kind === "agent_create") &&
          sealed.plan.more === true
        )) ||
      (choice !== null &&
        (yield* askedForCard(identity.orgId, widget.widgetId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(cardTapError),
        )));
    const key = yield* CodingAgentTap;
    const body = yield* encodeAction({
      widgetId: request.widgetId,
      revision: request.revision,
      actionId: request.actionId,
      ...(request.value === undefined ? {} : { value: request.value }),
      ...(tap === null
        ? {}
        : { text: key === undefined ? tap.text : `My coding agent “${key.label}”: ${tap.text}` }),
      // The server finished this tap itself, so it doesn't wake the lead.
      ...((reminder ?? scheduled)?.wake === false || runs || deferral !== null
        ? { handled: true }
        : {}),
    }).pipe(Effect.mapError(() => invalidState));
    const previous = yield* repo.findClientMessage({
      ...member,
      kind: "act",
      clientId: request.clientActionId,
    });
    if (Option.isSome(previous)) {
      if (
        previous.value.author._tag !== "human" ||
        previous.value.author.personId !== identity.personId ||
        previous.value.widgetId !== request.widgetId ||
        previous.value.body !== body
      )
        return yield* notAllowed;
      return previous.value;
    }
    // Its action ran once already: any later tap, from any session, gets that tap's answer.
    if (sealed?.ran != null)
      return yield* requireRecord(
        repo.getMessage({ orgId: identity.orgId, messageId: sealed.ran }),
      );
    if (widget.revision !== request.revision)
      return yield* new AvalonChatError({
        reason: "widget_changed",
        message: REFUSAL_WORDS.cardChanged,
      });
    if (widget.type === "deferral" && request.actionId === "start_again") {
      if (widget.closedAt === null) return yield* invalidState;
      const card = yield* decodeDeferralCard(widget.state).pipe(
        Effect.mapError(() => invalidState),
      );
      // Only a card closed on a stopped run carries Start again (`START_AGAIN_ACTIONS`).
      if (card.itemId !== request.value || card.actions?.includes("start_again") !== true)
        return yield* invalidState;
      const isOwner = yield* ownerLevel(identity.orgId, identity.personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      // The same sight, state and subject checks, and the restarter's reach.
      const restarted = yield* restartFollowUp(
        identity.orgId,
        {
          personId: identity.personId,
          viewer: isOwner ? AVALON_OWNER_LEVEL : viewerOfPeople([identity.personId]),
        },
        card.itemId,
        committed === undefined ? undefined : Option.getOrUndefined(committed)?.head,
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(Repository.AvalonChatRepository, repo),
        Effect.provideService(Hub.AvalonChatHub, hub),
        Effect.provideService(AvalonRefreshObserver, refresh),
        Effect.mapError((error) =>
          isAvalonChatError(error)
            ? error
            : toPersistenceSqlError("AvalonChatService.startAgainDeferral")(error),
        ),
      );
      if (!restarted)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "This follow-up can't be started again.",
        });
      const restartBody = yield* encodeAction({
        widgetId: request.widgetId,
        revision: request.revision,
        actionId: request.actionId,
        ...(request.value === undefined ? {} : { value: request.value }),
        text: `Tapped "Start again" on "${card.title}"`,
        handled: true,
      }).pipe(Effect.mapError(() => invalidState));
      return yield* post(identity, member, {
        chatId: widget.chatId,
        kind: "widget_action",
        body: restartBody,
        intent: null,
        mentions: [],
        replyTo: widget.messageId,
        widgetId: widget.widgetId,
        clientId: { kind: "act", id: request.clientActionId },
        replies: false,
      });
    }
    if (widget.closedAt !== null) {
      if (choice !== null)
        return yield* new AvalonChatError({
          reason: "widget_changed",
          message: "This question was already settled.",
        });
      return yield* invalidState;
    }
    if (widget.type === "deferral" && request.actionId === "undo") {
      const card = yield* decodeDeferralCard(widget.state).pipe(
        Effect.mapError(() => invalidState),
      );
      if (card.phase !== undefined || card.itemId !== request.value) return yield* invalidState;
      const undone = yield* undoDeferral({
        orgId: identity.orgId,
        itemId: card.itemId,
        dueAt: Date.parse(card.dueAt),
        now: yield* Clock.currentTimeMillis,
        stoppedBy: identity.personId,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("AvalonChatService.undoDeferral")),
      );
      if (!undone)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "Too late to undo: Avalon Flow already acted on this reminder.",
        });
      const at = yield* now;
      if (card.onDue === "remind")
        yield* settleStandingReminder(
          { orgId: identity.orgId, widgetId: widget.widgetId, at },
          "undone",
        ).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(Repository.AvalonChatRepository, repo),
          Effect.provideService(Hub.AvalonChatHub, hub),
          Effect.mapError(dismissError),
        );
      const closed = yield* repo.updateWidget({
        ...widget,
        // A tap's results are the card's own words, shown to whoever may tap it.
        audience: "chat",
        state: { ...card, closed: "undone", actions: START_AGAIN_ACTIONS },
        expectedRevision: widget.revision,
        closedAt: at,
        updatedAt: at,
      });
      yield* sql.afterCommit(
        hub.publish({ type: "widget.updated", orgId: identity.orgId, widget: closed }),
      );
    }
    if (deferral !== null) {
      if (Option.isNone(queue))
        return yield* new AvalonChatError({
          reason: "unavailable",
          message: "Avalon Flow is unavailable.",
        });
      const refused = yield* DeferralCard.applyDeferralTap(
        widget,
        deferral,
        {
          personId: identity.personId,
          memberId: member.memberId,
          // By company access, not chat role: an agent's owner who is a teammate starts nothing.
          owner: yield* ownerLevel(identity.orgId, identity.personId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        },
        committed,
        yield* Clock.currentTimeMillis,
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(Repository.AvalonChatRepository, repo),
        Effect.provideService(Hub.AvalonChatHub, hub),
        Effect.provideService(AvalonEventQueue, queue.value),
        Effect.mapError(dismissError),
      );
      // The card was drawn again from its item: that commits, and the tap is refused after.
      if (refused !== undefined) return refused;
    }
    if (reminder !== null || scheduled !== null) {
      const nowMs = yield* Clock.currentTimeMillis;
      let applied: { readonly state: unknown; readonly closed: boolean } | null = null;
      if (reminder !== null) {
        const state = yield* ReminderCard.applyReminderTap(
          widget,
          reminder,
          nowMs,
          identity.personId,
        ).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(Repository.AvalonChatRepository, repo),
          Effect.provideService(Hub.AvalonChatHub, hub),
          Effect.mapError(dismissError),
        );
        applied = state === null ? null : { state, closed: false };
      } else if (scheduled !== null)
        applied = yield* ScheduledTasks.applyScheduledTaskTap(
          widget,
          scheduled,
          nowMs,
          identity.personId,
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.mapError(cardTapError));
      if (applied !== null) {
        const at = yield* now;
        const updated = yield* repo.updateWidget({
          ...widget,
          audience: "chat",
          state: applied.state,
          expectedRevision: widget.revision,
          closedAt: applied.closed ? at : widget.closedAt,
          updatedAt: at,
        });
        yield* sql.afterCommit(
          hub.publish({ type: "widget.updated", orgId: identity.orgId, widget: updated }),
        );
      }
    }
    const answer =
      choice === null
        ? null
        : yield* ChoiceCard.settleChoice(widget, choice, {
            personId: identity.personId,
            now: yield* Clock.currentTimeMillis,
            emoji: reaction?.emoji ?? null,
          });
    // A profile or shell change a lead asked for lands only here, from the owner's own answer on its card.
    const asked =
      choice === null
        ? undefined
        : {
            orgId: identity.orgId,
            widgetId: widget.widgetId,
            personId: identity.personId,
            confirmed: choice.option.kind === "yes",
            via: reaction === null ? ("tap" as const) : ("reaction" as const),
            now: yield* Clock.currentTimeMillis,
          };
    const changed =
      asked === undefined
        ? undefined
        : yield* answerChange({ ...asked, setZone: setCompanyZone }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(AvalonRefreshObserver, refresh),
            Effect.mapError(cardTapError),
          );
    if (sealed !== undefined && onChoice === undefined)
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Avalon Flow is unavailable.",
      });
    const handled =
      choice === null || onChoice === undefined
        ? undefined
        : yield* onChoice({
            orgId: identity.orgId,
            widget,
            personId: identity.personId,
            memberId: member.memberId,
            option: choice.option,
            ...(sealed?.plan === undefined ? {} : { plan: sealed.plan }),
            via: reaction === null ? "tap" : "reaction",
            now: yield* Clock.currentTimeMillis,
            ...(request.checkedSent === undefined ? {} : { checkedSent: request.checkedSent }),
          }).pipe(
            Effect.mapError((cause) =>
              SqlError.isSqlError(cause) || Schema.isSchemaError(cause)
                ? cardTapError(cause)
                : cause,
            ),
          );
    const message = yield* post(identity, member, {
      chatId: widget.chatId,
      kind: "widget_action",
      body,
      intent: null,
      mentions: [],
      replyTo: widget.messageId,
      widgetId: widget.widgetId,
      clientId: { kind: "act", id: request.clientActionId },
      ...(runs ? { replies: false as const } : {}),
      keySource: key === undefined ? undefined : codingAgentSource(key.label),
    });
    if (sealed !== undefined && choice !== null)
      yield* CardPlans.markRan({
        orgId: identity.orgId,
        widgetId: widget.widgetId,
        optionId: choice.option.optionId,
        messageId: message.messageId,
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.mapError(cardTapError));
    for (const item of yield* repo.listOpenWaiting(identity))
      if (item.widgetId === widget.widgetId) yield* resolve(item, "acted");
    if (answer !== null) {
      const decidedBy = {
        personId: identity.personId,
        ...(yield* tapper((yield* requireRecord(repo.getPerson(identity))).displayName)),
      };
      const outcome = changed ?? handled;
      // Compare-and-set on the revision the tap saw: the first answer settles the card.
      const answered = yield* repo.updateWidget({
        ...widget,
        audience: "chat",
        state: {
          ...answer,
          decidedBy,
          ...(outcome === undefined ? {} : { outcome }),
          ...(outcome !== undefined && "alone" in outcome && outcome.alone === true
            ? { detail: null }
            : {}),
        },
        awaiting: [],
        closedAt: answer.answer?.answeredAt ?? (yield* now),
        expectedRevision: widget.revision,
        updatedAt: yield* now,
      });
      for (const item of yield* repo.waitingForWidget(answered)) yield* resolve(item, "answered");
      yield* sql.afterCommit(
        hub.publish({ type: "widget.updated", orgId: identity.orgId, widget: answered }),
      );
      // A refused tap chose nothing: the card it replaced reads only as replaced.
      const settled = changed ?? handled;
      if (choice !== null && !(settled !== undefined && "refused" in settled && settled.refused))
        yield* tellReplaced(answered, { name: decidedBy.name, label: choice.option.label });
    }
    return message;
  });
  const actOnMailRule = Effect.fn("AvalonChatService.actOnMailRule")(function* (
    identity: PersonIdentity,
    member: AvalonChatMember,
    widget: AvalonWidget,
    request: AvalonWidgetsActInput,
  ) {
    const action = AVALON_MAIL_RULE_CARD_ACTIONS.find((action) => action === request.actionId);
    if (action === undefined || request.value !== undefined) return yield* invalidState;
    if (onMailRuleTap === undefined)
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Avalon Flow is unavailable.",
      });
    const body = yield* encodeAction({
      widgetId: widget.widgetId,
      revision: request.revision,
      actionId: action,
      text: action === "turn_on" ? "Turn on" : "Not now",
      handled: true,
    }).pipe(Effect.mapError(() => invalidState));
    const previous = yield* repo.findClientMessage({
      ...member,
      kind: "act",
      clientId: request.clientActionId,
    });
    // The same tap sent again, as an offline retry does, gets the answer the first one got.
    if (Option.isSome(previous))
      return previous.value.widgetId === widget.widgetId && previous.value.body === body
        ? previous.value
        : yield* notAllowed;
    const message = yield* post(identity, member, {
      chatId: widget.chatId,
      kind: "widget_action",
      body,
      intent: null,
      mentions: [],
      replyTo: widget.messageId,
      widgetId: widget.widgetId,
      clientId: { kind: "act", id: request.clientActionId },
      replies: false,
      publish: false,
    });
    const state = yield* onMailRuleTap({
      identity,
      widget,
      revision: request.revision,
      action,
      tapId: message.messageId,
    }).pipe(Effect.mapError(cardTapError));
    const at = yield* now;
    const updated = yield* repo.updateWidget({
      ...widget,
      audience: yield* mailRuleAudience(identity.orgId, widget.chatId),
      expectedRevision: widget.revision,
      state,
      closedAt: at,
      updatedAt: at,
    });
    yield* sql.afterCommit(
      Effect.andThen(
        hub.publish({ type: "message.posted", orgId: identity.orgId, message }),
        hub.publish({ type: "widget.updated", orgId: identity.orgId, widget: updated }),
      ),
    );
    return message;
  });
  const actAsk = Effect.fn("AvalonChatService.actAsk")(function* (
    identity: PersonIdentity,
    widget: AvalonWidget,
    request: AvalonWidgetsActInput,
  ): Effect.fn.Return<AvalonMessage | AvalonChatError, ServiceError> {
    const card = yield* decodeChoiceCard(widget.state).pipe(Effect.mapError(cardTapError));
    if (card.askId === undefined) return yield* notFound;
    const companyAsk = yield* asks
      .ownerTap(widget, identity.personId)
      .pipe(Effect.mapError(askError));
    const inHome =
      !companyAsk || Option.isSome(yield* repo.activeMember({ ...widget, principal: identity }));
    const member = inHome ? (yield* tapTarget(identity, widget.widgetId)).member : undefined;
    const input =
      request.actionId === AVALON_CHOICE_DISMISS_ACTION
        ? { button: AVALON_CHOICE_DISMISS_ACTION, dismiss: true as const }
        : request.actionId === AVALON_CHOICE_CARD_ACTION && typeof request.value === "string"
          ? { button: request.value }
          : request.actionId === AVALON_ASK_SUBMIT_ACTION
            ? yield* decodeAskSubmit(request.value).pipe(
                Effect.mapError(() => answerRefusal(request.value)),
              )
            : undefined;
    if (input === undefined) return yield* invalidState;
    const handler = onChoice;
    const tapAt = yield* Clock.currentTimeMillis;
    const settled = yield* asks
      .answer({
        ...input,
        orgId: identity.orgId,
        askId: card.askId,
        personId: identity.personId,
        via: "tap",
        revision: request.revision,
        clientActionId: request.clientActionId,
        ...(request.checkedSent === undefined ? {} : { checkedSent: request.checkedSent }),
        run: (plan, checkedSent) =>
          handler === undefined
            ? Effect.fail(askUnavailable)
            : handler({
                orgId: identity.orgId,
                widget,
                personId: identity.personId,
                memberId: member?.memberId,
                option: { label: input.button },
                plan,
                via: "tap",
                now: tapAt,
                ...(checkedSent === undefined ? {} : { checkedSent }),
              }).pipe(
                Effect.mapError(askError),
                Effect.filterOrFail(Predicate.isNotUndefined, () => askUnavailable),
              ),
        decided: ({ label, outsideSource }) =>
          handler === undefined
            ? Effect.void
            : handler({
                orgId: identity.orgId,
                widget,
                personId: identity.personId,
                memberId: member?.memberId,
                option: { label },
                ...(outsideSource === undefined ? {} : { outsideSource }),
                via: "tap",
                now: tapAt,
              }).pipe(Effect.asVoid, Effect.mapError(askError)),
      })
      .pipe(Effect.mapError(askError));
    if (isAvalonChatError(settled)) return settled;
    if (member === undefined) return yield* requireRecord(repo.getMessage(widget));
    if (settled.replayed) {
      const previous = yield* repo.findClientMessage({
        ...member,
        kind: "act",
        clientId: request.clientActionId,
      });
      return Option.isSome(previous) && previous.value.widgetId === widget.widgetId
        ? previous.value
        : yield* requireRecord(repo.getMessage(widget));
    }
    const key = yield* CodingAgentTap;
    const body = yield* encodeAction({
      widgetId: widget.widgetId,
      revision: request.revision,
      actionId: request.actionId,
      // Not `text`: the agent reads that as the person's own words, and the card's result already tells it.
      ...(settled.said === undefined
        ? {}
        : {
            answer:
              key === undefined ? settled.said : `My coding agent “${key.label}”: ${settled.said}`,
          }),
      handled: true,
      ask: true,
    }).pipe(Effect.mapError(() => invalidState));
    const message = yield* post(identity, member, {
      chatId: member.chatId,
      kind: "widget_action",
      body,
      intent: null,
      mentions: [],
      replyTo: widget.messageId,
      widgetId: widget.widgetId,
      replies: false,
      publish: false,
      keySource: key === undefined ? undefined : codingAgentSource(key.label),
      clientId: { kind: "act", id: request.clientActionId },
    });
    const at = (yield* requireRecord(repo.getMessage(widget))).seq;
    yield* sql.afterCommit(markAnswered(member, at).pipe(Effect.ignore));
    yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId: identity.orgId, message }));
    return message;
  });
  /** A tap's own checks and effects, inside its transaction (`act` reads memory before it). */
  const actInside = Effect.fnUntraced(function* (
    caller: PersonCaller,
    input: AvalonWidgetsActInput,
    committed: DeferralCard.DeferralCommitted | undefined,
  ) {
    const identity = yield* personFor(caller, input);
    const request = yield* decodeAct(input).pipe(Effect.mapError(() => invalidState));
    const candidate = yield* requireRecord(
      repo.getWidget({ ...identity, widgetId: request.widgetId }),
    );
    if (candidate.type === "choice" && Predicate.hasProperty(candidate.state, "askId")) {
      const result = yield* actAsk(identity, candidate, request);
      return isAvalonChatError(result) ? result : { askMessage: result };
    }
    const { widget, member } = yield* tapTarget(identity, request.widgetId);
    if (widget.type === AVALON_MAIL_RULE_CARD_TYPE)
      return yield* actOnMailRule(identity, member, widget, request);
    const handover = OPEN_CARD_HANDOVERS.get(widget.type);
    if (
      handover !== undefined &&
      !(yield* holds(identity.orgId, identity.personId, handover).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ))
    )
      return yield* notAllowed;
    if (
      widget.type === "choice" &&
      widget.closedAt === null &&
      widget.awaiting.includes(identity.personId) &&
      (request.actionId === AVALON_CHOICE_CARD_ACTION ||
        request.actionId === AVALON_CHOICE_DISMISS_ACTION)
    ) {
      const outcome = yield* terminalChoiceOutcome(widget);
      const dismiss = request.actionId === AVALON_CHOICE_DISMISS_ACTION;
      if (outcome !== undefined && (!dismiss || !Predicate.hasProperty(widget.state, "send"))) {
        yield* closeTerminalChoice(widget, outcome);
        if (dismiss) return yield* requireRecord(repo.getMessage(widget));
        // The refusal is sent after commit so the card closes even though the tap did not answer it.
        return new AvalonChatError({ reason: "widget_changed", message: outcome.text });
      }
    }
    if (
      widget.type === "choice" &&
      (request.actionId === AVALON_CHOICE_DISMISS_ACTION ||
        request.actionId === AVALON_CHOICE_UNDISMISS_ACTION)
    )
      return yield* dismissOn(identity, widget, request);
    if (widget.type === "approval")
      return yield* new AvalonChatError({
        reason: "use_approvals",
        message: "Confirm this on the card itself.",
      });
    const owning = yield* ownerSide(identity, member);
    if (widget.type === "owner_check") {
      if (!owning) return yield* notAllowed;
      const card = yield* decodeOwnerCheckCard(widget.state).pipe(
        Effect.mapError(() => invalidState),
      );
      if (
        !["keep", "update", "drop"].includes(request.actionId) ||
        !card.items.some((item) => item.itemId === request.value)
      )
        return yield* invalidState;
    }
    // A shared chat's own reminder or routine is its asker's, the owner's or a co-owner's.
    const asker = chatOwnAsker(widget);
    // A shared chat's own: its setter, or the owner or a co-owner by their live access.
    // Start again is decided once, by its own rule (`restartFollowUp`).
    if (
      asker !== undefined &&
      !(widget.type === "deferral" && request.actionId === "start_again") &&
      asker.personId !== identity.personId &&
      !(yield* ownerLevel(identity.orgId, identity.personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ))
    )
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: AVALON_ASKER_ONLY_REFUSAL,
      });
    // Reminders and scheduled tasks act for the owner, so only the owner taps them, except a
    // reminder in someone's own direct chat: theirs to finish or snooze.
    if (
      (widget.type === "reminder" || widget.type === "scheduled_task") &&
      !owning &&
      asker === undefined &&
      !(widget.type === "reminder" && (yield* ownDirectChat(identity, widget.chatId)))
    )
      return yield* notAllowed;
    // A deferral is the company's: its taps are a live owner's or co-owner's, by company access,
    // never by owning the chat. Its asker may Undo their own shared-chat reminder; Start again is
    // its setter's, the owner level's in its chat, or the stopper's own (`FollowUps` decides).
    if (
      widget.type === "deferral" &&
      request.actionId !== "start_again" &&
      !(request.actionId === "undo" && asker?.personId === identity.personId) &&
      !(yield* ownerLevel(identity.orgId, identity.personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ))
    )
      return yield* notAllowed;
    return yield* actOn(identity, member, widget, request, null, committed);
  });
  /** Every answer a person gives on a card passes here: their read mark reaches its message. */
  const answeredCard = Effect.fn("AvalonChatService.answeredCard")(function* (
    caller: PersonCaller,
    input: AvalonWidgetsActInput,
  ) {
    const identity = yield* personFor(caller, input);
    const { widget, member } = yield* tapTarget(identity, input.widgetId);
    const card = yield* requireRecord(repo.getMessage(widget));
    yield* markAnswered(member, card.seq);
  });
  /** Before the tap's transaction: the committed item a deferral card's decision tap acts on. */
  const committedDeferral = Effect.fn("AvalonChatService.committedDeferral")(function* (
    caller: PersonCaller,
    input: AvalonWidgetsActInput,
  ) {
    const attached = deferralItems;
    if (attached === undefined || !DEFERRAL_DECISIONS.has(input.actionId)) return undefined;
    const identity = yield* personFor(caller, input).pipe(Effect.option);
    if (Option.isNone(identity)) return undefined;
    const itemId = avalonDeferralItemIdFromWidgetId(identity.value.orgId, input.widgetId);
    if (itemId === null) return undefined;
    const { orgId } = identity.value;
    return yield* attached.read(orgId, AvalonMemoryItemId.make(itemId)).pipe(
      asPersonWaits,
      Effect.orElseSucceed(() => undefined),
    );
  });
  /** Before the tap's transaction: what the answer to an open choice card works out ahead of it. */
  const choiceAheadOf = Effect.fn("AvalonChatService.choiceAhead")(
    function* (caller: PersonCaller, input: AvalonWidgetsActInput) {
      if (onAhead === undefined || typeof input.value !== "string") return undefined;
      const identity = yield* personFor(caller, input);
      const { widget } = yield* tapTarget(identity, input.widgetId);
      if (widget.type !== "choice" || widget.closedAt !== null) return undefined;
      return yield* onAhead({
        orgId: identity.orgId,
        chatId: widget.chatId,
        widgetId: widget.widgetId,
        optionId: input.value,
        personId: identity.personId,
      });
      // A tap that isn't allowed is refused where every tap is.
    },
    Effect.orElseSucceed(() => undefined),
  );
  /** The cards a newer one replaced say what was chosen on it, once (`closeReplaced`'s `by`). */
  const tellReplaced = Effect.fn("AvalonChatService.tellReplaced")(function* (
    newer: AvalonWidget,
    decided: { readonly name: string; readonly label: string },
  ) {
    const rows = yield* sql<{ widgetId: AvalonWidgetId }>`SELECT widget_id AS "widgetId"
      FROM avalon_widgets WHERE org_id = ${newer.orgId} AND type = 'choice'
        AND json_extract(state_json, '$.replacedBy.widgetId') = ${newer.widgetId}
        AND json_extract(state_json, '$.replacedBy.decided') IS NULL
      ORDER BY widget_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatService.tellReplaced")),
    );
    for (const row of rows) {
      const older = yield* requireRecord(repo.getWidget({ orgId: newer.orgId, ...row }));
      const card = yield* decodeChoiceCard(older.state).pipe(Effect.mapError(() => invalidState));
      const widget = yield* repo.updateWidget({
        ...older,
        audience: "chat",
        state: {
          ...card,
          replacedBy: {
            widgetId: newer.widgetId,
            decided: { name: capText(decided.name, 200), label: capText(decided.label, 80) },
          },
        },
        expectedRevision: older.revision,
        updatedAt: yield* now,
      });
      yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId: newer.orgId, widget }));
    }
  });
  /**
   * A person's Dismiss on an open choice card that asks them, or their Undo of it: the card closes
   * without an answer and leaves what waits on them, or opens again as it was. Posts nothing, so
   * no turn is woken by the chat; what the question asked is the handler's (`onDismiss`).
   */
  const dismissOn = Effect.fn("AvalonChatService.dismissOn")(function* (
    identity: PersonIdentity,
    widget: AvalonWidget,
    request: AvalonWidgetsActInput,
  ) {
    const card = yield* decodeChoiceCard(widget.state).pipe(Effect.mapError(() => invalidState));
    const undo = request.actionId === AVALON_CHOICE_UNDISMISS_ACTION;
    const mine = card.dismissed?.personId === identity.personId;
    const message = () =>
      requireRecord(repo.getMessage({ orgId: identity.orgId, messageId: widget.messageId }));
    // A repeat from another device or a retry finds it already as asked: nothing more happens.
    if (
      undo
        ? card.dismissed === undefined && widget.closedAt === null
        : mine ||
          (widget.closedAt !== null &&
            card.answer === null &&
            card.send === undefined &&
            card.outcome !== undefined)
    )
      return yield* message();
    if (widget.revision !== request.revision)
      return yield* new AvalonChatError({
        reason: "widget_changed",
        message: REFUSAL_WORDS.cardChanged,
      });
    if (card.send !== undefined) return yield* notAllowed;
    if (onDismiss === undefined)
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Avalon Flow is unavailable.",
      });
    const nowMs = yield* Clock.currentTimeMillis;
    // Unanswered cards are never rewritten in time: `updatedAt` stays when it was posted.
    if (!undo) {
      if (card.answer !== null || card.dismissed !== undefined || widget.closedAt !== null)
        return yield* new AvalonChatError({
          reason: "widget_changed",
          message: "This question was already settled.",
        });
      if (!widget.awaiting.includes(identity.personId)) return yield* notAllowed;
      const at = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
      yield* onDismiss({
        orgId: identity.orgId,
        widget,
        personId: identity.personId,
        undo: false,
        dismissedAt: nowMs,
        now: nowMs,
      }).pipe(Effect.mapError(dismissError));
      const name = (yield* requireRecord(repo.getPerson(identity))).displayName;
      const closed = yield* repo.updateWidget({
        ...widget,
        audience: "chat",
        state: {
          ...card,
          dismissed: { personId: identity.personId, ...(yield* tapper(capText(name, 200))), at },
        },
        awaiting: [],
        expectedRevision: widget.revision,
        closedAt: at,
      });
      for (const item of yield* repo.waitingForWidget(closed))
        if (yield* repo.resolveWaiting({ ...item, resolution: DISMISSED, resolvedAt: at }))
          yield* sql.afterCommit(
            hub.publish({
              type: "waiting.updated",
              orgId: identity.orgId,
              item: { ...item, resolution: DISMISSED, resolvedAt: at },
            }),
          );
      yield* sql.afterCommit(
        hub.publish({ type: "widget.updated", orgId: identity.orgId, widget: closed }),
      );
      return yield* message();
    }
    if (card.dismissed === undefined || card.answer !== null || widget.closedAt === null)
      return yield* invalid("This card isn't dismissed, so there is nothing to undo.");
    if (!mine)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Only the person who dismissed it can undo that.",
      });
    if (ChoiceCard.choiceExpired(widget, nowMs))
      return yield* invalid("This question expired, so it can't be opened again.");
    yield* onDismiss({
      orgId: identity.orgId,
      widget,
      personId: identity.personId,
      undo: true,
      dismissedAt: Date.parse(card.dismissed.at),
      now: nowMs,
    }).pipe(Effect.mapError(dismissError));
    // It waits again on whoever it waited on when it was dismissed.
    const before = yield* sql<{ personId: AvalonPersonId }>`SELECT DISTINCT person_id AS "personId"
      FROM avalon_waiting WHERE org_id = ${identity.orgId} AND widget_id = ${widget.widgetId}
        AND resolution = ${DISMISSED} AND resolved_at = ${card.dismissed.at}
      ORDER BY person_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatService.dismissOn")),
    );
    const awaiting = before.length === 0 ? [identity.personId] : before.map((row) => row.personId);
    const { dismissed: _dismissed, ...asked } = card;
    const opened = yield* repo.updateWidget({
      ...widget,
      audience: "chat",
      state: asked,
      awaiting,
      expectedRevision: widget.revision,
      closedAt: null,
    });
    const at = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    for (const personId of awaiting) {
      const item: AvalonWaitingItem = {
        orgId: identity.orgId,
        chatId: opened.chatId,
        waitingId: yield* decodeWaitingId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
        personId,
        messageId: opened.messageId,
        widgetId: opened.widgetId,
        reason: "question",
        createdAt: at,
        resolvedAt: null,
        resolution: null,
      };
      if (yield* repo.addWaiting(item)) {
        const added = Option.getOrElse(yield* repo.getWaiting(item), () => item);
        yield* sql.afterCommit(
          hub.publish({ type: "waiting.updated", orgId: identity.orgId, item: added }),
        );
      }
    }
    yield* sql.afterCommit(
      hub.publish({ type: "widget.updated", orgId: identity.orgId, widget: opened }),
    );
    return yield* message();
  });
  const setChoiceOutcome = Effect.fn("AvalonChatService.setChoiceOutcome")(function* (
    agent: AgentIdentity,
    input: { chatId: AvalonChatId; text: string },
  ) {
    if (agent.wakeupId === undefined) return false;
    const member = yield* memberFor(agent, input.chatId);
    yield* canWrite(agent, member);
    const rows = yield* sql<{ widgetId: string; personId: AvalonPersonId }>`SELECT DISTINCT
        m.widget_id AS "widgetId", m.author_person_id AS "personId"
        FROM avalon_events e JOIN avalon_messages m ON m.org_id = e.org_id
          AND m.message_id = json_extract(e.json, '$.messageId') AND m.kind = 'widget_action'
        JOIN avalon_widgets w ON w.org_id = m.org_id AND w.widget_id = m.widget_id AND w.type = 'choice'
        WHERE e.org_id = ${agent.orgId} AND e.agent_id = ${agent.agentId} AND e.wakeup_id = ${agent.wakeupId}
          AND e.tag = 'widget.action' AND m.chat_id = ${input.chatId}
          AND m.author_kind = 'human' AND m.author_person_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM avalon_events h WHERE h.org_id = e.org_id
            AND h.agent_id = e.agent_id AND h.wakeup_id = e.wakeup_id AND h.tag = 'chat.message')
        LIMIT 2`.pipe(Effect.mapError(toPersistenceSqlError("AvalonChatService.setChoiceOutcome")));
    const row = rows.length === 1 ? rows[0] : undefined;
    if (row === undefined) return false;
    const found = yield* repo.getWidget({
      orgId: agent.orgId,
      widgetId: AvalonWidgetId.make(row.widgetId),
    });
    if (Option.isNone(found)) return false;
    const widget = found.value;
    const state = yield* decodeChoice(widget.state).pipe(Effect.mapError(cardTapError));
    if (state.answer === null || state.outcome !== undefined || state.send !== undefined)
      return false;
    // A widget outcome has no reply message for the turn's receipt to attach to.
    const owner = yield* ownerLevel(agent.orgId, row.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (
      yield* hasTurnChanges(
        owner ? AVALON_OWNER_LEVEL : viewerOfPeople([row.personId]),
        agent.orgId,
        agent.wakeupId,
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("AvalonChatService.setChoiceOutcome")),
      )
    )
      return false;
    const label = state.options.find((option) => option.optionId === state.answer?.optionId)?.label;
    if (label === undefined) return false;
    const text = yield* refsForNobody(agent.orgId, input.text).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonChatService.setChoiceOutcome")),
    );
    if (text !== input.text)
      yield* keepCardNames(
        agent.orgId,
        widget.messageId,
        [{ text, key: input.text, card: true, field: OUTCOME_FIELD }],
        true,
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("AvalonChatService.setChoiceOutcome")),
      );
    const saved = yield* repo.updateWidget({
      ...widget,
      state: { ...state, outcome: { title: `You chose “${label}”`, text } },
      expectedRevision: widget.revision,
      audience: yield* authorAudience(agent),
      updatedAt: yield* now,
    });
    yield* sql.afterCommit(
      hub.publish({ type: "widget.updated", orgId: agent.orgId, widget: saved }),
    );
    return true;
  }, transaction);

  // Earlier versions posted Avalon's own notes (a memory change, a reminder it set) as system rows.
  // No feed draws them, so none is a chat's last line.
  const isBookkeeping = (
    candidate: {
      readonly systemText: string | null;
      readonly systemWidgetId: AvalonWidgetId | null;
    },
    widgets: ReadonlyMap<AvalonWidgetId, AvalonWidget>,
  ) => {
    if (candidate.systemWidgetId === null)
      return candidate.systemText !== null && BOOKKEEPING_TEXT.test(candidate.systemText);
    const widget = widgets.get(candidate.systemWidgetId);
    if (widget === undefined) return false;
    if (widget.type === AVALON_MEMORY_CHANGES_CARD) return true;
    if (widget.type !== "deferral") return false;
    const phase = Option.getOrUndefined(deferralCardOption(widget.state))?.phase;
    // A card still asking the owner something is theirs to see.
    return !(widget.closedAt === null && (phase === "heads_up" || phase === "asked"));
  };

  const unlinkedRows = Effect.fn("AvalonChatService.unlinkedRows")(function* (
    identity: PersonIdentity,
    entries: ReadonlyArray<{
      readonly chat: StoredChat;
      readonly member: AvalonChatMember;
      readonly unread: number;
    }>,
    preview?: {
      readonly fullMessageIds?: ReadonlySet<AvalonMessageId>;
      readonly bodyLengths?: Map<AvalonMessageId, number>;
    },
  ) {
    if (entries.length === 0) return [];
    const { orgId, personId } = identity;
    const shown = yield* chatsShownTo(
      orgId,
      personId,
      entries.map(({ chat }) => chat),
    ).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonChatService.recordRefs")),
    );
    const history = yield* repo.previewCandidates({
      orgId,
      personId,
      chatIds: entries.map(({ chat }) => chat.chatId),
      limit: PREVIEW_LOOKBACK,
    });
    const historyByChat = Map.groupBy(history, (message) => message.chatId);
    const widgetIds = [
      ...new Set(
        history.flatMap((message) =>
          message.status !== "dismissed" && message.systemWidgetId !== null
            ? [message.systemWidgetId]
            : [],
        ),
      ),
    ];
    const widgets = widgetIds.length === 0 ? [] : yield* repo.listWidgetsById({ orgId, widgetIds });
    const byWidgetId = new Map(widgets.map((widget) => [widget.widgetId, widget]));
    const messageIds = entries.flatMap(({ chat }) => {
      const preview = historyByChat
        .get(chat.chatId)
        ?.find((message) => message.status !== "dismissed" && !isBookkeeping(message, byWidgetId));
      return preview === undefined ? [] : [preview.messageId];
    });
    const messages =
      messageIds.length === 0
        ? []
        : yield* repo.previewMessages({
            orgId,
            personId,
            messageIds,
            ...(preview === undefined ? {} : { preview }),
          });
    const viewed = yield* redactForViewer(orgId, identity, { messages, widgets: [] });
    const lastByChat = new Map(viewed.messages.map((message) => [message.chatId, message]));
    if (viewed.messages.length < messages.length) {
      const missingFallbacks = entries.flatMap(({ chat }) => {
        if (lastByChat.has(chat.chatId) || (historyByChat.get(chat.chatId)?.length ?? 0) <= 1)
          return [];
        const candidates = (historyByChat.get(chat.chatId) ?? []).filter(
          (message) => message.status !== "dismissed" && !isBookkeeping(message, byWidgetId),
        );
        const fallbackIds = candidates.slice(1).map((message) => message.messageId);
        return fallbackIds.length === 0 ? [] : [{ chatId: chat.chatId, fallbackIds }];
      });
      const allFallbackIds = [
        ...new Set(missingFallbacks.flatMap(({ fallbackIds }) => fallbackIds)),
      ];
      if (allFallbackIds.length > 0) {
        const loaded = yield* repo.previewMessages({
          orgId,
          personId,
          messageIds: allFallbackIds,
          ...(preview === undefined ? {} : { preview }),
        });
        const byId = new Map(
          (yield* redactForViewer(orgId, identity, { messages: loaded, widgets: [] })).messages.map(
            (message) => [message.messageId, message],
          ),
        );
        for (const { chatId, fallbackIds } of missingFallbacks) {
          const found = fallbackIds.map((id) => byId.get(id)).find((m) => m !== undefined);
          if (found !== undefined) lastByChat.set(chatId, found);
        }
      }
    }
    const memberChatIds = entries.flatMap(({ chat }) =>
      chat.kind === "direct" || avalonIsPeopleChat(chat) || isPicturedGroup(chat)
        ? [chat.chatId]
        : [],
    );
    const members =
      memberChatIds.length === 0
        ? []
        : yield* repo.listMembersInChats({ orgId, chatIds: memberChatIds });
    const membersByChat = Map.groupBy(members, (member) => member.chatId);
    const labels = entries.map(({ chat, member }) => {
      const last = lastByChat.get(chat.chatId);
      const author = last?.author;
      // A chat between two people is called by the other one's name, for each of them.
      const other = avalonIsPeopleChat(chat)
        ? membersByChat
            .get(chat.chatId)
            ?.find((row) => row.principal._tag === "person" && row.principal.personId !== personId)
            ?.principal
        : undefined;
      return {
        authorId:
          chat.kind !== "direct" && author?._tag === "human" && author.memberId !== member.memberId
            ? author.personId
            : undefined,
        otherId: other?._tag === "person" ? other.personId : undefined,
      };
    });
    const personIds = [
      ...new Set(
        labels.flatMap(({ authorId, otherId }) =>
          [authorId, otherId].filter((id) => id !== undefined),
        ),
      ),
    ];
    const people = personIds.length === 0 ? [] : yield* repo.listPeople({ orgId, personIds });
    const names = new Map(people.map((person) => [person.personId, person.displayName]));
    const missed = entries.flatMap(({ chat }) =>
      chat.lastMessageAt !== null && historyByChat.get(chat.chatId)?.[0]?.seq !== chat.lastSeq
        ? [chat.chatId]
        : [],
    );
    const latest =
      missed.length === 0 ? [] : yield* repo.peopleActivity({ orgId, chatIds: missed });
    const activity = new Map(latest.map((row) => [row.chatId, row]));
    return entries.map(({ chat, member, unread }, index): AvalonChatSummary => {
      const { authorId, otherId } = labels[index]!;
      const authorName = authorId === undefined ? undefined : names.get(authorId);
      const otherName = otherId === undefined ? undefined : names.get(otherId);
      const corrected = activity.get(chat.chatId);
      const lines = Option.isSome(presence) ? presence.value.lines(orgId, chat.chatId) : [];
      const activeWakeups = lines
        .filter(avalonHasActiveWakeup)
        .map(({ agentId, wakeupId }) => ({ agentId, wakeupId }));
      const stalledSince = earliestStalledSince(lines);
      return {
        ...shown[index]!,
        lastMessageAt: corrected === undefined ? chat.lastMessageAt : corrected.at,
        ...(otherName === undefined ? {} : { title: otherName }),
        // A group carries only the viewer's membership; a pair also says who it is with.
        members:
          chat.kind === "direct" || avalonIsPeopleChat(chat)
            ? (membersByChat.get(chat.chatId) ?? [])
            : [member],
        lastMessage: lastByChat.get(chat.chatId) ?? null,
        ...(authorName === undefined ? {} : { lastAuthorName: authorName }),
        unread,
        working: lines.some((line) => WORKING_PRESENCE.has(line.state)),
        ...(stalledSince === undefined ? {} : { stalledSince }),
        ...(activeWakeups.length === 0 ? {} : { activeWakeups }),
        ...(isPicturedGroup(chat)
          ? { faces: groupFaces(membersByChat.get(chat.chatId) ?? [], member.memberId) }
          : {}),
      };
    });
  });
  /** The rows' last messages linked for the viewer: one read of what they may open, for all. */
  const linkRows = Effect.fn("AvalonChatService.linkRows")(function* (
    identity: PersonIdentity,
    rows: ReadonlyArray<AvalonChatSummary>,
  ) {
    const lasts = rows.flatMap((row) => (row.lastMessage === null ? [] : [row.lastMessage]));
    const linked = yield* withLinks(identity.orgId, identity, lasts, { receipts: false }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonChatService.linkRows")),
    );
    const byId = new Map(linked.map((message) => [message.messageId, message]));
    return rows.map((row) =>
      row.lastMessage === null
        ? row
        : { ...row, lastMessage: byId.get(row.lastMessage.messageId) ?? row.lastMessage },
    );
  });
  const summary = Effect.fn("AvalonChatService.summary")(
    function* (identity: PersonIdentity, chatId: AvalonChatId) {
      const member = yield* memberFor(identity, chatId);
      const chat = yield* requireRecord(repo.getChat(member));
      const unread = yield* repo.unreadCount(member);
      const [row] = yield* linkRows(
        identity,
        yield* unlinkedRows(identity, [{ chat, member, unread }]),
      );
      return row!;
    },
    (effect) => transaction(effect).pipe(NodeSqliteClient.readOnly),
  );
  const snapshot = Effect.fn("AvalonChatService.snapshot")(
    function* (
      identities: ReadonlyArray<PersonIdentity>,
      others: boolean,
      resumable: boolean,
      preview = false,
    ) {
      const chats: Array<AvalonChatSummary> = [];
      const waiting: Array<AvalonWaitingItem> = [];
      const bodyLengths = preview ? new Map<AvalonMessageId, number>() : undefined;
      // Those of `identities` that see others' rows, read in the same transaction as the rows.
      const seeing = new Set<PersonIdentity>();
      const grants = [];
      for (const identity of identities) {
        const unread = yield* repo.unreadCounts(identity);
        const members = (yield* repo.listMembersByPerson(identity)).filter(
          (member) => member.leftAt === null,
        );
        const found =
          members.length === 0
            ? []
            : yield* repo.listChats({
                orgId: identity.orgId,
                chatIds: members.map((member) => member.chatId),
              });
        const byId = new Map(found.map((chat) => [chat.chatId, chat]));
        const visibleChats = yield* visibleChatsForPerson(
          identity,
          found.map((chat) => chat.chatId),
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        const entries = [];
        for (const member of members) {
          const chat = byId.get(member.chatId);
          if (chat === undefined) return yield* notFound;
          if (!visibleChats.has(chat.chatId)) continue;
          entries.push({ chat, member, unread: unread.get(chat.chatId) ?? 0 });
        }
        const sees = others && (yield* repo.seesOwnersWaiting(identity));
        if (sees) seeing.add(identity);
        const identityWaiting = yield* waitingFor(identity, { others: sees }).pipe(
          Effect.provideService(Repository.AvalonChatRepository, repo),
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        waiting.push(...identityWaiting);
        const previewOptions = preview
          ? {
              fullMessageIds: new Set(
                identityWaiting.flatMap((item) =>
                  item.resolvedAt === null && item.messageId !== null ? [item.messageId] : [],
                ),
              ),
              ...(bodyLengths === undefined ? {} : { bodyLengths }),
            }
          : undefined;
        chats.push(
          ...(yield* linkRows(identity, yield* unlinkedRows(identity, entries, previewOptions))),
        );
        if (resumable) {
          const links = yield* linkAccessStamp(identity.orgId, identity.personId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonChatService.inboxGrants")),
          );
          grants.push([identity.orgId, identity.personId, sees, links] as const);
        }
      }
      return { list: { _tag: "snapshot" as const, chats, waiting }, seeing, grants, bodyLengths };
    },
    (effect) => transaction(effect).pipe(NodeSqliteClient.readOnly),
  );
  // The message itself, once any files are claimed: one transaction, no file work inside it.
  const sendClaimed = Effect.fn("AvalonChatService.sendClaimed")(function* (
    caller: Caller,
    asked: SendInput,
    attachments: ReadonlyArray<AvalonAttachment>,
  ) {
    const input: SendInput = asked;
    const identity = yield* identityFor(caller, input);
    const request = yield* (
      identity._tag === "agent" ? decodeAgentSend(input) : decodeSend(input)
    ).pipe(Effect.mapError(() => invalidState));
    const member = yield* memberFor(identity, request.chatId);
    yield* canWrite(identity, member);
    if (identity._tag === "person") yield* answerable(identity, request.chatId);
    // A lead posts text; only a person's message can be files alone, or point at a doc.
    if (identity._tag === "agent" && request.body.trim().length === 0) return yield* invalidState;
    if (identity._tag === "agent" && (request.refs?.length ?? 0) > 0) return yield* invalidState;
    // A person mentions only files they may open; one they can't reads as one that isn't there.
    // An agent's mentions come with its file tools.
    if ((request.fileRefs?.length ?? 0) > 0) {
      if (identity._tag === "agent") return yield* invalidState;
      const drawn = yield* fileChips(
        identity.orgId,
        { _tag: "person", personId: identity.personId, ownTap: false },
        (request.fileRefs ?? []).map((ref) => ref.id),
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(() => invalidState),
      );
      if (drawn.some((chip) => chip._tag === "locked" || chip._tag === "gone"))
        return yield* new AvalonChatError({
          reason: "not_found",
          message: "Avalon Flow couldn't find one of those files.",
        });
    }
    if (
      (identity._tag === "agent" && input.intent === undefined) ||
      (identity._tag === "person" && input.intent !== undefined)
    )
      return yield* invalidState;
    const intent =
      input.intent === undefined
        ? null
        : yield* decodeIntent(input.intent).pipe(Effect.mapError(() => invalidState));
    const existing = yield* repo.findClientMessage({
      orgId: identity.orgId,
      chatId: request.chatId,
      memberId: member.memberId,
      kind: "send",
      clientId: request.clientMessageId,
    });
    if (
      Option.isSome(existing) &&
      !(yield* callerReads(identity, member, existing.value.messageId))
    )
      return yield* notFound;
    const chat = yield* requireRecord(repo.getChat(member));
    // A chat with someone whose access was removed keeps its history and takes nothing new, as
    // opening a chat with them doesn't (`AvalonGroups.withPerson`).
    if (identity._tag === "person" && Option.isNone(existing) && avalonIsPeopleChat(chat)) {
      const gone = yield* sql`SELECT 1 FROM avalon_chat_members m
        JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
        WHERE m.org_id = ${chat.orgId} AND m.chat_id = ${chat.chatId}
          AND m.person_id <> ${identity.personId} AND p.removed_at IS NOT NULL
        LIMIT 1`.pipe(Effect.mapError(toPersistenceSqlError("AvalonChatService.sendToRemoved")));
      if (gone.length > 0) return yield* notFound;
    }
    if (
      input.keyTeamMessage === true &&
      (identity._tag !== "person" || (chat.kind !== "team_group" && chat.kind !== "project_group"))
    )
      return yield* notFound;
    const groupKey = input.reply === true ? Repository.replyGroupKey(input.clientMessageId) : null;
    const continuation = groupKey !== null && groupKey !== input.clientMessageId;
    const toPerson = identity._tag === "agent" && input.forChat === true;
    if (toPerson && Option.isNone(existing)) yield* floor.admitToPerson(identity, chat.chatId);
    const authorization =
      identity._tag === "agent" && Option.isNone(existing) && !toPerson
        ? yield* floor.authorize(identity, chat, intent ?? "answer", input.floorGrant, continuation)
        : { runId: null, owed: false };
    const mentions =
      Option.isSome(existing) && existing.value.body === request.body
        ? existing.value.mentions
        : identity._tag === "person" && chat.kind !== "direct"
          ? yield* mentionsInChat(
              sql,
              identity.orgId,
              request.chatId,
              request.body,
              member.memberId,
            ).pipe(
              Effect.mapError((error) =>
                SqlError.isSqlError(error)
                  ? toPersistenceSqlError("AvalonChatService.mentions")(error)
                  : error,
              ),
            )
          : [];
    const message = yield* post(identity, member, {
      ...request,
      // Never the request's own: those name uploads, these the files kept for the chat.
      attachments,
      kind: "text",
      intent,
      floorRunId: authorization.runId,
      mentions,
      replyTo: request.replyTo ?? null,
      widgetId: null,
      clientId: { kind: "send", id: request.clientMessageId },
      forChat: toPerson,
      placeReplyFigures: input.placeReplyFigures,
      silent: identity._tag === "agent" ? input.silent : undefined,
      relay: toPerson ? input.relay : undefined,
      passedOn: input.passedOn,
      keySource: input.keySource,
      ...(input.replies === false ? { replies: false as const } : {}),
    });
    if (identity._tag === "person") yield* moveMarks(member, message.seq, true);
    // A reply someone waits on doesn't use up the hourly room for unprompted notices.
    if (
      Option.isNone(existing) &&
      identity._tag === "agent" &&
      authorization.runId === null &&
      authorization.owed !== true &&
      !continuation
    )
      yield* floor.recordNotice(identity, message);
    return message;
  }, transaction);
  // An agent's card that is its own message: `avalon_ask`'s question and `avalon_chart`'s chart.
  const postCard = Effect.fn("AvalonChatService.postCard")(function* (
    identity: AgentIdentity,
    input: {
      readonly chatId: AvalonChatId;
      readonly clientMessageId: string;
      readonly type:
        | "choice"
        | "chart"
        | typeof AVALON_DOC_CARD
        | typeof AVALON_VISUAL_CARD_TYPE
        | typeof AVALON_MAIL_RULE_CARD_TYPE;
      readonly intent: AvalonAgentIntent;
      readonly state: Effect.Effect<unknown, AvalonChatError>;
      /** A stored file the card draws; read under the same rule as the message. */
      readonly file?: string;
      readonly files?: ReadonlyArray<AvalonAttachment> | undefined;
      readonly askPersonId?: AvalonPersonId;
      readonly forChat?: true;
      readonly silent?: true | undefined;
      readonly mailRule?: true;
    },
  ) {
    const mailRule = input.type === AVALON_MAIL_RULE_CARD_TYPE || input.mailRule === true;
    if (mailRule && identity.hostPosted !== true) return yield* notAllowed;
    // A proposal can name a lead before its first turn has a runtime thread.
    const member = yield* mailRule
      ? activeMemberFor(identity, input.chatId)
      : memberFor(identity, input.chatId);
    yield* canWrite(identity, member);
    const state = yield* input.state;
    const existing = yield* repo.findClientMessage({
      orgId: identity.orgId,
      chatId: input.chatId,
      memberId: member.memberId,
      kind: "send",
      clientId: input.clientMessageId,
    });
    if (Option.isSome(existing)) {
      const widget =
        existing.value.widgetId === null
          ? Option.none<AvalonWidget>()
          : yield* repo.getWidget({ orgId: identity.orgId, widgetId: existing.value.widgetId });
      if (Option.isNone(widget) || widget.value.type !== input.type) return yield* notAllowed;
      return widget.value;
    }
    const chat = yield* requireRecord(repo.getChat(member));
    // Avalon's own post is a notice the owner waits on: it never spends the running turn's grant.
    const authorization =
      identity.hostPosted === true
        ? { runId: null, owed: true }
        : yield* floor.authorize(identity, chat, input.intent);
    // Only a question waits on the people in the chat.
    const awaiting =
      input.askPersonId === undefined
        ? (input.type === "choice" ? yield* repo.listMembers(member) : []).flatMap((row) =>
            row.leftAt === null && row.role !== "guest" && row.principal._tag === "person"
              ? [row.principal.personId]
              : [],
          )
        : [input.askPersonId];
    // A question to people all on hold now posts quiet for good: whenever its push goes, it is a
    // badge, as a message to them now would be held (`holdFor`). Nothing rings for it later.
    const held =
      awaiting.length > 0 &&
      (yield* Effect.forEach(awaiting, (personId) =>
        holdFor({ orgId: identity.orgId, personId, chatId: input.chatId }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(toPersistenceSqlError("AvalonChatService.postCard")),
        ),
      )).every((hold) => hold !== undefined);
    const message = yield* post(identity, member, {
      chatId: input.chatId,
      body: "",
      attachments: input.files,
      intent: input.intent,
      kind: "text",
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: authorization.runId,
      clientId: { kind: "send", id: input.clientMessageId },
      publish: false,
      ...(identity.hostPosted === true ? { serverCard: true } : {}),
      ...(mailRule
        ? { serverMailRule: yield* mailRuleAudience(identity.orgId, input.chatId) }
        : {}),
      ...(input.forChat === true ? { forChat: true } : {}),
      silent: input.silent ?? (held ? true : undefined),
    });
    if (authorization.runId === null && authorization.owed !== true)
      yield* floor.recordNotice(identity, message);
    const widget: AvalonWidget = {
      orgId: identity.orgId,
      chatId: input.chatId,
      widgetId: yield* decodeWidgetId(`${input.type}:${message.messageId}`).pipe(Effect.orDie),
      messageId: message.messageId,
      widgetClass: "native",
      type: input.type,
      revision: 1,
      state,
      source: null,
      feed: null,
      awaiting,
      pinnedAt: null,
      closedAt: null,
      updatedAt: yield* now,
    };
    yield* repo.insertWidget({
      ...widget,
      audience: mailRule
        ? yield* mailRuleAudience(identity.orgId, input.chatId)
        : input.forChat === true
          ? "chat"
          : yield* authorAudience(identity),
    });
    if (input.file !== undefined)
      yield* repo.attachCardFile({
        orgId: identity.orgId,
        chatId: input.chatId,
        messageId: message.messageId,
        attachmentId: input.file,
      });
    const anchor = yield* requireRecord(
      repo.getMessage({ orgId: identity.orgId, messageId: message.messageId }),
    );
    for (const personId of input.askPersonId === undefined ? new Set(awaiting) : []) {
      yield* add(identity, {
        chatId: widget.chatId,
        personId,
        messageId: widget.messageId,
        widgetId: widget.widgetId,
        reason: "question",
      });
      if (input.type !== "choice") continue;
      const words = yield* agentTextQuestions({
        orgId: identity.orgId,
        chatId: widget.chatId,
        personId,
        agentId: identity.agentId,
      });
      for (const item of words) if (item.widgetId === null) yield* resolve(item, ON_CARD);
    }
    yield* sql.afterCommit(
      Effect.andThen(
        hub.publish({ type: "message.posted", orgId: identity.orgId, message: anchor }),
        hub.publish({ type: "widget.updated", orgId: identity.orgId, widget }),
      ),
    );
    return widget;
  });
  const figureLane = Effect.fn("AvalonChatService.figureLane")(function* (
    agent: AgentIdentity,
    chatId: AvalonChatId,
  ) {
    if (agent.wakeupId === undefined) return null;
    const lane = yield* laneFor({ ...agent, wakeupId: agent.wakeupId }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    return Option.isSome(lane) && lane.value.chatId === chatId ? agent.wakeupId : null;
  });
  const figureRows = Effect.fn("AvalonChatService.figureRows")(
    function* (agent: AgentIdentity, chatId: AvalonChatId, pendingOnly: boolean) {
      return yield* sql<{
        id: string;
        json: string;
        clientId: string | null;
        attachmentId: string | null;
        kind: string;
      }>`
        SELECT figure_id AS id, embed_json AS json, client_message_id AS "clientId",
          attachment_id AS "attachmentId", kind
        FROM avalon_turn_figures WHERE org_id = ${agent.orgId} AND agent_id = ${agent.agentId}
          AND wakeup_id = ${agent.wakeupId ?? null} AND chat_id = ${chatId}
          AND (${pendingOnly ? 1 : 0} = 0 OR message_id IS NULL)
        ORDER BY created_at, rowid`;
    },
    Effect.mapError(toPersistenceSqlError("AvalonChatService.figureRows")),
  );
  const storedPicture = Schema.fromJsonString(Repository.StagedPicture);
  const encodePicture = Schema.encodeEffect(storedPicture);
  const decodePicture = Schema.decodeEffect(storedPicture);
  const storedEmbed = Schema.fromJsonString(AvalonEmbed);
  const decodeEmbed = Schema.decodeEffect(storedEmbed);
  const encodeEmbed = Schema.encodeEffect(storedEmbed);
  const stageFigure = Effect.fn("AvalonChatService.stageFigure")(function* (
    agent: AgentIdentity & { wakeupId: NonNullable<AgentIdentity["wakeupId"]> },
    input: {
      chatId: AvalonChatId;
      clientMessageId: string;
      names?: ReadonlyArray<NamedKey> | undefined;
    },
    embed: Exclude<AvalonEmbed, { _tag: "broken" }>,
  ) {
    const member = yield* memberFor(agent, input.chatId);
    yield* canWrite(agent, member);
    const rows = yield* figureRows(agent, input.chatId, false);
    const existing = rows.find((row) => row.clientId === input.clientMessageId);
    // The agent writes this where the page goes, and a reply that can't hold the page keeps it.
    const title = (
      input.names?.some((one) => one.hidden !== true) === true
        ? "Page"
        : embed._tag === "chart"
          ? embed.chart.title
          : embed.title
    ).replace(/[[\]\\]/g, "");
    const result = (id: string) => ({ figure: `![${title}](${AVALON_FIGURE_SCHEME}${id})` });
    if (existing !== undefined) return { ...result(existing.id), kept: false };
    const id = `f_${Buffer.from(SecureRandom.randomBytesUnsafe(8)).toString("base64url").slice(0, 10)}`;
    const json = yield* encodeEmbed(embed).pipe(Effect.mapError(cardTapError));
    yield* sql`INSERT INTO avalon_turn_figures
        (org_id, figure_id, wakeup_id, agent_id, chat_id, kind, embed_json, client_message_id, attachment_id, created_at)
        VALUES (${agent.orgId}, ${id}, ${agent.wakeupId}, ${agent.agentId}, ${input.chatId},
          ${embed._tag}, ${json}, ${input.clientMessageId}, ${embed._tag === "visual" ? embed.attachmentId : null},
          ${yield* Clock.currentTimeMillis})`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatService.stageFigure")),
    );
    return { ...result(id), kept: true };
  });
  const stagePicture = Effect.fn("AvalonChatService.stagePicture")(function* (
    agent: AgentIdentity & { wakeupId: NonNullable<AgentIdentity["wakeupId"]> },
    input: Parameters<AvalonChatService["Service"]["picture"]>[1],
  ) {
    const rows = yield* figureRows(agent, input.chatId, false);
    const earlier = rows.find((row) => row.clientId === input.clientMessageId);
    if (earlier !== undefined) return earlier.attachmentId ?? input.attachment.id;
    const id = `f_${Buffer.from(SecureRandom.randomBytesUnsafe(8)).toString("base64url").slice(0, 10)}`;
    const json = yield* encodePicture({ attachment: input.attachment, doc: input.doc }).pipe(
      Effect.mapError(cardTapError),
    );
    yield* sql`INSERT INTO avalon_turn_figures
        (org_id, figure_id, wakeup_id, agent_id, chat_id, kind, embed_json, client_message_id, attachment_id, created_at)
        VALUES (${agent.orgId}, ${id}, ${agent.wakeupId}, ${agent.agentId}, ${input.chatId},
          'picture', ${json}, ${input.clientMessageId}, ${input.attachment.id},
          ${yield* Clock.currentTimeMillis})`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatService.stagePicture")),
    );
    return input.attachment.id;
  });
  /** A picture with no reply to ride on, such as one left when the turn wrote no text. */
  const postPicture = Effect.fn("AvalonChatService.postPicture")(function* (
    identity: AgentIdentity,
    input: Parameters<AvalonChatService["Service"]["picture"]>[1],
  ) {
    const member = yield* memberFor(identity, input.chatId);
    yield* canWrite(identity, member);
    const existing = yield* repo.findClientMessage({
      orgId: identity.orgId,
      chatId: input.chatId,
      memberId: member.memberId,
      kind: "send",
      clientId: input.clientMessageId,
    });
    if (Option.isSome(existing)) return existing.value.attachments?.[0]?.id ?? input.attachment.id;
    const chat = yield* requireRecord(repo.getChat(member));
    const authorization =
      identity.hostPosted === true
        ? { runId: null, owed: true }
        : yield* floor.authorize(identity, chat, input.intent);
    const message = yield* post(identity, member, {
      chatId: input.chatId,
      body: "",
      attachments: [input.attachment],
      pictureRefs: [input.doc],
      intent: input.intent,
      kind: "text",
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: authorization.runId,
      clientId: { kind: "send", id: input.clientMessageId },
    });
    if (authorization.runId === null && authorization.owed !== true)
      yield* floor.recordNotice(identity, message);
    return input.attachment.id;
  });

  const self: AvalonChatService["Service"] = AvalonChatService.of({
    // Trusted server callers only; deliberately absent from RPC and MCP.
    dismissArrival: Effect.fn("AvalonChatService.dismissArrival")(function* ({ orgId, key }) {
      const messageId = arrivalNoteId(key);
      const changed = yield* sql`UPDATE avalon_messages SET status = 'dismissed'
        WHERE org_id = ${orgId} AND message_id = ${messageId}
          AND author_kind = 'system' AND status = 'posted' AND when_json IS NOT NULL
        RETURNING message_id`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatService.dismissArrival")),
      );
      if (changed.length === 0) return;
      const message = yield* requireRecord(repo.getMessage({ orgId, messageId }));
      yield* hub.publish({ type: "message.changed", orgId, message });
    }, transaction),
    dismissCardTapFailures: Effect.fn("AvalonChatService.dismissCardTapFailures")(function* ({
      orgId,
      chatId,
      eventIds,
    }) {
      if (eventIds.length === 0) return;
      const changed = yield* sql<{
        messageId: AvalonMessageId;
      }>`UPDATE avalon_messages SET status = 'dismissed'
        WHERE org_id = ${orgId} AND chat_id = ${chatId}
          AND message_id IN ${sql.in(eventIds.map(cardTapFailureId))}
          AND author_kind = 'system' AND kind = 'system' AND status = 'posted'
        RETURNING message_id AS "messageId"`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatService.dismissCardTapFailures")),
      );
      for (const { messageId } of changed) {
        const message = yield* requireRecord(repo.getMessage({ orgId, messageId }));
        yield* hub.publish({ type: "message.changed", orgId, message });
      }
    }, transaction),
    replaceSystemNotice: Effect.fn("AvalonChatService.replaceSystemNotice")(
      function* (input: Parameters<typeof replaceSystemNotice>[0]) {
        yield* replaceSystemNotice(input);
      },
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(Repository.AvalonChatRepository, repo),
      Effect.provideService(Hub.AvalonChatHub, hub),
      Effect.mapError(dismissError),
      transaction,
    ),
    notice: Effect.fn("AvalonChatService.notice")(function* (input) {
      yield* requireRecord(repo.getChat(input));
      if (input.waitingFor !== undefined)
        yield* requireRecord(
          repo.activeMember({
            ...input,
            principal: { _tag: "person", personId: input.waitingFor },
          }),
        );
      const messageId = yield* decodeMessageId(input.messageId).pipe(
        Effect.mapError(() => invalidState),
      );
      const previous = yield* repo.getMessage({ orgId: input.orgId, messageId });
      if (Option.isSome(previous)) {
        const message = previous.value;
        const rows = yield* sql<{ waiting_id: string }>`SELECT waiting_id FROM avalon_waiting
          WHERE org_id = ${input.orgId} AND message_id = ${messageId} ORDER BY waiting_id`.pipe(
          Effect.mapError(toPersistenceSqlError("AvalonChatService.notice")),
        );
        const waiting =
          rows[0] === undefined
            ? null
            : yield* requireRecord(
                repo.getWaiting({
                  orgId: input.orgId,
                  waitingId: yield* decodeWaitingId(rows[0].waiting_id).pipe(
                    Effect.mapError(() => invalidState),
                  ),
                }),
              );
        // Its words may read differently since: what it quotes is what makes it the same line.
        const before = (yield* namesOf(input.orgId, [messageId]).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(toPersistenceSqlError("AvalonChatService.notice")),
        )).get(messageId);
        if (
          (input.from === undefined
            ? message.author._tag !== "system"
            : message.author._tag === "human") ||
          message.chatId !== input.chatId ||
          asWritten(message.body, before ?? []) !== asWritten(input.body, input.names ?? []) ||
          (waiting?.personId ?? undefined) !== input.waitingFor
        )
          return yield* notAllowed;
        return { message, waiting };
      }
      const [found] =
        input.from === undefined
          ? []
          : yield* sql<{
              memberId: AvalonMemberId;
              ownerPersonId: AvalonPersonId;
              threadId: ThreadId | null;
            }>`
              SELECT m.member_id AS "memberId", a.owner_person_id AS "ownerPersonId",
                ${turnThreadSql(
                  sql,
                  "l",
                  sql`${input.chatId}`,
                  input.sourceWakeupId === undefined ? undefined : sql`${input.sourceWakeupId}`,
                )} AS "threadId"
              FROM avalon_chat_members m
              JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
              JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
              WHERE m.org_id = ${input.orgId} AND m.chat_id = ${input.chatId}
                AND m.principal_kind = 'agent' AND m.agent_id = ${input.from}
                AND m.left_at IS NULL
              ORDER BY m.member_id LIMIT 1`.pipe(
              Effect.mapError(toPersistenceSqlError("AvalonChatService.notice")),
            );
      const agent = found?.threadId == null ? undefined : { ...found, threadId: found.threadId };
      const message = yield* repo.insertMessage({
        orgId: input.orgId,
        chatId: input.chatId,
        messageId,
        ...(input.sourceWakeupId === undefined ? {} : { sourceWakeupId: input.sourceWakeupId }),
        author:
          agent === undefined || input.from === undefined
            ? { _tag: "system" }
            : { _tag: "agent", agentId: input.from, ...agent },
        ...(agent === undefined ? {} : { serverPosted: true as const }),
        audience: input.audience,
        kind: agent === undefined ? "system" : "text",
        body: input.body,
        ...(input.names === undefined ? {} : { names: input.names }),
        ...(input.askRef === undefined ? {} : { askRef: input.askRef }),
        ...(input.attachments === undefined || input.attachments.length === 0
          ? {}
          : { attachments: input.attachments }),
        ...(input.relay === undefined ? {} : { relay: input.relay }),
        ...(input.composedIn === undefined ? {} : { composedIn: input.composedIn }),
        ...(input.silent === undefined ? {} : { silent: input.silent }),
        ...(input.when === undefined ? {} : { when: input.when }),
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: yield* now,
        editedAt: null,
      });
      if (agent !== undefined && relayPerson(message) !== undefined) {
        const [hold] = messageId.startsWith(HELD_ID)
          ? yield* sql<{ kind: string }>`SELECT kind FROM avalon_held_posts
              WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
                AND agent_id = ${input.from} AND hold_id = ${messageId.slice(HELD_ID.length)}
                AND delivered_at IS NULL
              ORDER BY hold_id`.pipe(
              Effect.mapError(toPersistenceSqlError("AvalonChatService.notice")),
            )
          : [{ kind: messageId }];
        if (hold !== undefined) yield* resolveRelayedRequest(message, hold.kind);
      }
      yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId: input.orgId, message }));
      let waiting: AvalonWaitingItem | null = null;
      if (input.waitingFor !== undefined) {
        waiting = {
          orgId: input.orgId,
          chatId: input.chatId,
          waitingId: yield* decodeWaitingId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
          personId: input.waitingFor,
          messageId: message.messageId,
          widgetId: null,
          reason: "question",
          createdAt: yield* now,
          resolvedAt: null,
          resolution: null,
        };
        yield* repo.addWaiting(waiting);
        yield* sql.afterCommit(
          hub.publish({ type: "waiting.updated", orgId: input.orgId, item: waiting }),
        );
      }
      return { message, waiting };
    }, transaction),
    attachMailRuleTap: Effect.fn("AvalonChatService.attachMailRuleTap")(function* (handler) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          onMailRuleTap = handler;
        }),
        () =>
          Effect.sync(() => {
            if (onMailRuleTap === handler) onMailRuleTap = undefined;
          }),
      );
    }),
    attachChoiceAnswers: Effect.fn("AvalonChatService.attachChoiceAnswers")(
      function* (handler, refused, dismissed, ahead) {
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            onChoice = handler;
            onRefused = refused;
            onDismiss = dismissed;
            onAhead = ahead;
          }),
          () =>
            Effect.sync(() => {
              if (onChoice === handler) onChoice = undefined;
              if (onRefused === refused) onRefused = undefined;
              if (onDismiss === dismissed) onDismiss = undefined;
              if (onAhead === ahead) onAhead = undefined;
            }),
        );
      },
    ),
    resolveNotice: Effect.fn("AvalonChatService.resolveNotice")(function* (input) {
      const item = yield* requireRecord(repo.getWaiting(input));
      if (item.reason !== "question" || item.messageId === null) return yield* notAllowed;
      const message = yield* requireRecord(
        repo.getMessage({ orgId: input.orgId, messageId: item.messageId }),
      );
      if (message.author._tag !== "system") return yield* notAllowed;
      yield* resolve(item, input.resolution);
    }, transaction),
    orgs: Effect.fn("AvalonChatService.orgs")(function* (identities) {
      const orgs = yield* Effect.forEach(
        identities,
        Effect.fn("AvalonChatService.org")(function* (identity) {
          const org = yield* requireRecord(repo.getOrg(identity));
          const name = yield* savedCompanyName(org.orgId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonChatService.org")),
          );
          const agents = yield* repo.listAgents(identity);
          // The agents this person owns (the owner owns every one), may message (any not
          // restricted for them), or shares a chat with; the rest only by name, so a task's holder
          // is never "an agent".
          const visible = yield* sql<{ agentId: string }>`SELECT a.agent_id AS "agentId"
            FROM avalon_agents a WHERE a.org_id = ${identity.orgId} AND (
              a.owner_person_id = ${identity.personId}
              OR NOT EXISTS (SELECT 1 FROM avalon_people p0 WHERE p0.org_id = a.org_id
                AND p0.person_id = ${identity.personId}
                AND ${sql.literal(Reach.restrictedSql("a.org_id", "a.agent_id", "p0.person_id"))})
              OR EXISTS (SELECT 1 FROM avalon_chat_members p JOIN avalon_chat_members m
                ON m.org_id = p.org_id AND m.chat_id = p.chat_id AND m.principal_kind = 'agent'
                  AND m.agent_id = a.agent_id AND m.left_at IS NULL
                WHERE p.org_id = a.org_id AND p.principal_kind = 'person'
                  AND p.person_id = ${identity.personId} AND p.left_at IS NULL))`.pipe(
            Effect.map((rows) => new Set(rows.map((row) => row.agentId))),
            Effect.mapError(toPersistenceSqlError("AvalonChatService.org")),
          );
          const named = ({ agentId, displayName, retiredAt }: (typeof agents)[number]) => ({
            agentId,
            displayName,
            retired: retiredAt !== null,
          });
          return {
            ...org,
            name: name ?? org.name,
            agents: agents.filter(({ agentId }) => visible.has(agentId)).map(named),
            otherAgents: agents.filter(({ agentId }) => !visible.has(agentId)).map(named),
          };
        }),
      );
      const me = yield* Effect.forEach(identities, ({ orgId, personId }) =>
        repo.getPerson({ orgId, personId }).pipe(
          Effect.map((person) => ({
            orgId,
            personId,
            ...(Option.isSome(person) ? { displayName: person.value.displayName } : {}),
          })),
        ),
      );
      return { orgs, me };
    }),
    mute: Effect.fn("AvalonChatService.mute")(function* (caller, input) {
      const identity = yield* personFor(caller, input);
      const member = yield* memberFor(identity, input.chatId);
      const mutedUntil = input.muted ? AVALON_MUTED_FOREVER : null;
      if (member.mutedUntil === mutedUntil) return member;
      const updated = yield* requireRecord(repo.setMute({ ...member, mutedUntil }));
      yield* hub.publish({
        type: "member.updated",
        orgId: identity.orgId,
        chatId: input.chatId,
        member: updated,
      });
      return updated;
    }, transaction),
    markUnread: Effect.fn("AvalonChatService.markUnread")(function* (caller, input) {
      const identity = yield* personFor(caller, input);
      const member = yield* memberFor(identity, input.chatId);
      const seq = yield* repo.markUnread({ ...member, updatedAt: yield* now });
      if (seq === undefined) return;
      yield* hub.publish({
        type: "read.updated",
        orgId: member.orgId,
        chatId: member.chatId,
        memberId: member.memberId,
        seq,
      });
    }, transaction),
    pin: Effect.fn("AvalonChatService.pin")(function* (caller, input) {
      const identity = yield* personFor(caller, input);
      const member = yield* memberFor(identity, input.chatId);
      if ((member.pinnedAt !== undefined) === input.pinned) return member;
      const pinnedAt = input.pinned ? yield* Clock.currentTimeMillis : null;
      const updated = yield* requireRecord(repo.setPin({ ...member, pinnedAt }));
      yield* hub.publish({
        type: "member.updated",
        orgId: identity.orgId,
        chatId: input.chatId,
        member: updated,
      });
      return updated;
    }, transaction),
    clear: Effect.fn("AvalonChatService.clear")(function* (caller, input) {
      const identity = yield* personFor(caller, input);
      const member = yield* memberFor(identity, input.chatId);
      const chat = yield* requireRecord(repo.getChat(member));
      if (chat.archivedAt !== null) return yield* notFound;
      const people = (yield* repo.listMembers(chat)).filter(
        (row) => row.leftAt === null && row.principal._tag === "person",
      );
      // Read from stored rows: a direct chat is its one person's, a group the organisation
      // owner's. Being in a chat with others is never enough.
      const allowed =
        chat.kind === "direct"
          ? people.length === 1
          : avalonIsPeopleChat(chat)
            ? member.role === "owner" &&
              (yield* isOrgOwner(identity.orgId, identity.personId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError(toPersistenceSqlError("AvalonChatService.clear")),
              ))
            : yield* canManageGroup(chat, identity.personId, "clear").pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError(toPersistenceSqlError("AvalonChatService.clear")),
              );
      if (!allowed)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: avalonIsPeopleChat(chat)
            ? "A chat between two people can't be cleared."
            : "Only an owner or the teammate who made this group and still runs it can clear it.",
        });
      // A teammate never clears a group while an owner or co-owner is in it, or while a Confirm
      // in it still waits; once they have left, what they wrote goes with the rest.
      const blocked =
        chat.kind === "direct" || avalonIsPeopleChat(chat)
          ? undefined
          : yield* teammateWipeBlock(chat, identity.personId, "clear").pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(toPersistenceSqlError("AvalonChatService.clear")),
            );
      if (blocked !== undefined)
        return yield* new AvalonChatError({ reason: "not_allowed", message: blocked });
      if (input.preview === true) return { keptFiles: yield* repo.docKeptFiles(chat) };
      const clearedAtMs = yield* Clock.currentTimeMillis;
      yield* asks
        .moot({ orgId: chat.orgId, reason: { kind: "chat_cleared", chatId: chat.chatId } })
        .pipe(Effect.mapError(askError));
      const cleared = yield* repo.clearChat({
        orgId: chat.orgId,
        chatId: chat.chatId,
        clearedAt: DateTime.formatIso(DateTime.makeUnsafe(clearedAtMs)),
        clearedAtMs,
      });
      for (const item of cleared.waiting)
        yield* hub.publish({ type: "waiting.updated", orgId: chat.orgId, item });
      if (cleared.removedPins) yield* refresh.touch(chat.orgId, "pins");
      if (cleared.staleSends) yield* refresh.touch(chat.orgId, "connections");
      yield* hub.publish({
        type: "chat.cleared",
        orgId: chat.orgId,
        chatId: chat.chatId,
        lastSeq: cleared.lastSeq,
        lastChangeSeq: cleared.lastChangeSeq,
      });
      // Nothing below can undo the clear, so none of it may fail it.
      yield* sql.afterCommit(
        Effect.gen(function* () {
          for (const card of cleared.taskCards) {
            const task = yield* TaskCard.decodeTaskCardEffect(card.state).pipe(Effect.option);
            if (Option.isSome(task) && task.value.threadId !== null)
              yield* cards.untrack(task.value.threadId, card.widgetId);
          }
          if (Option.isSome(stop))
            yield* stop.value.abortTurns(chat.orgId, cleared.abortedWakeupIds);
          if (Option.isSome(presence))
            for (const agentId of cleared.agentIds)
              yield* syncQueued(presence.value, chat.orgId, agentId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              );
          if (Option.isSome(attachmentStore))
            yield* attachmentStore.value.remove(cleared.attachmentIds);
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon clear chat follow-up failed", {
              orgId: chat.orgId,
              chatId: chat.chatId,
              cause,
            }),
          ),
        ),
      );
      return { keptFiles: cleared.keptFiles };
    }, transaction),
    subscribe: (caller, input) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const identity = yield* personFor(caller, input);
          const live = yield* hub.subscribeForViewer(identity, input.chatId);
          const { member, taskRecordId: linkedTaskRecordId } = yield* memberAndTaskFor(
            identity,
            input.chatId,
          );
          const settingsChanges = Option.isSome(settings)
            ? yield* settings.value.subscribeChanges
            : undefined;
          const viewed = Effect.fn("AvalonChatService.viewed")(function* <
            T extends {
              readonly messages: ReadonlyArray<AvalonMessage>;
              readonly widgets: ReadonlyArray<AvalonWidget>;
            },
          >(page: T) {
            return {
              ...page,
              ...(yield* redactForViewer(identity.orgId, identity, page)),
            };
          });
          const resumed = yield* viewed(
            yield* repo.resume({
              ...member,
              afterSeq: input.afterSeq ?? 0,
              afterChangeSeq: input.afterChangeSeq,
              includeAccessStamp: true,
            }),
          );
          const accepted = new Set<string>(input.acceptEvents ?? []);
          const acceptsReads = accepted.has("reads");
          const acceptsTyping = accepted.has("typing");
          const initialReads: ReadonlyArray<AvalonChatReadMark> =
            !acceptsReads || resumed.reset || identity._tag !== "person"
              ? []
              : yield* sql<{ memberId: AvalonMemberId; seq: number }>`
                  SELECT r.member_id AS "memberId", r.last_read_seq AS seq
                  FROM avalon_read_state r
                  JOIN avalon_chat_members m ON m.org_id = r.org_id AND m.chat_id = r.chat_id
                    AND m.member_id = r.member_id
                  WHERE r.org_id = ${identity.orgId} AND r.chat_id = ${input.chatId}
                    AND m.principal_kind = 'person' AND m.left_at IS NULL AND r.last_read_seq > 0
                  ORDER BY r.member_id`.pipe(
                  Effect.mapError(toPersistenceSqlError("AvalonChatService.subscribeReads")),
                );
          const backlog: AvalonChatStreamEvent = resumed.reset
            ? {
                _tag: "reset",
                lastSeq: resumed.lastSeq,
                lastChangeSeq: resumed.lastChangeSeq,
                presence: Option.match(presence, {
                  onNone: () => [],
                  onSome: (live) => live.lines(identity.orgId, input.chatId),
                }),
                ...(resumed.cleared === true ? { cleared: true } : {}),
                ...clearedAt(resumed.clearedSeq),
              }
            : {
                _tag: "backlog",
                lastSeq: resumed.lastSeq,
                lastChangeSeq: resumed.lastChangeSeq,
                ...clearedAt(resumed.clearedSeq),
                messages: resumed.messages,
                widgets: resumed.widgets,
                // The chat's live reactions in full, so a resumed client drops withdrawn ones.
                reactions: yield* Reactions.liveReactions({
                  orgId: identity.orgId,
                  chatId: input.chatId,
                  viewerMemberId: member.memberId,
                }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
                ...(Option.isSome(presence)
                  ? yield* presence.value.snapshot(identity.orgId, input.chatId)
                  : {}),
                accessStamp: resumed.accessStamp,
                clearUpdates: yield* clearUpdates,
                readSeq: Option.match(yield* repo.getReadState(member), {
                  onNone: () => 0,
                  onSome: (read) => read.lastReadSeq,
                }),
                ...(initialReads.length === 0 ? {} : { reads: initialReads }),
              };
          const messageChanges = new Map<string, number>();
          const revisions = new Map(
            backlog._tag === "backlog" ? backlog.widgets.map((w) => [w.widgetId, w.revision]) : [],
          );
          let cursor = { lastSeq: resumed.lastSeq, lastChangeSeq: resumed.lastChangeSeq };
          let lastClearUpdates =
            backlog._tag === "backlog" ? backlog.clearUpdates : yield* clearUpdates;
          let delivered = 0;
          const checkpoint = Effect.fn("AvalonChatService.subscribeCheckpoint")(function* () {
            const next = yield* viewed(
              yield* repo.resume({
                ...member,
                afterSeq: cursor.lastSeq,
                afterChangeSeq: cursor.lastChangeSeq,
              }),
            );
            cursor = { lastSeq: next.lastSeq, lastChangeSeq: next.lastChangeSeq };
            delivered = 0;
            if (next.cleared === true) {
              messageChanges.clear();
              revisions.clear();
            }
            if (next.reset)
              return {
                _tag: "reset",
                ...cursor,
                ...(next.cleared === true ? { cleared: true } : {}),
                ...clearedAt(next.clearedSeq),
              } satisfies AvalonChatStreamEvent;
            // The client already holds rows and widgets at the versions this stream delivered.
            const messages = next.messages.filter(
              (m) => (m.changeSeq ?? m.seq) !== messageChanges.get(m.messageId),
            );
            const widgets = next.widgets.filter(
              (w) => w.revision > (revisions.get(w.widgetId) ?? 0),
            );
            for (const m of messages) messageChanges.set(m.messageId, m.changeSeq ?? m.seq);
            for (const w of widgets) revisions.set(w.widgetId, w.revision);
            lastClearUpdates = yield* clearUpdates;
            return {
              _tag: "backlog",
              ...cursor,
              messages,
              widgets,
              clearUpdates: lastClearUpdates,
            } satisfies AvalonChatStreamEvent;
          });
          const events = settingsChanges
            ? live.pipe(
                Stream.merge(
                  settingsChanges.pipe(
                    Stream.map((value) => ({
                      type: "settings.clearUpdates" as const,
                      value: value.avalonClearUpdatesAfterReply,
                    })),
                  ),
                  { haltStrategy: "left" },
                ),
              )
            : live;
          const streamScope = yield* Effect.scope;
          const readBatches = acceptsReads
            ? yield* Queue.unbounded<AvalonChatStreamEvent>()
            : undefined;
          if (readBatches !== undefined) {
            yield* Effect.addFinalizer(() => Queue.shutdown(readBatches));
          }
          const pendingReads = new Map<AvalonMemberId, number>();
          let flushingReads = false;
          const queueOtherRead = Effect.fn("AvalonChatService.queueOtherRead")(function* (
            memberId: AvalonMemberId,
            seq: number,
          ) {
            if (readBatches === undefined) return;
            const prev = pendingReads.get(memberId) ?? 0;
            if (seq > prev) pendingReads.set(memberId, seq);
            if (flushingReads) return;
            flushingReads = true;
            yield* Effect.sleep(READS_BATCH_MS).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  flushingReads = false;
                  const marks = [...pendingReads.entries()].map(([id, s]) => ({
                    memberId: id,
                    seq: s,
                  }));
                  pendingReads.clear();
                  return marks;
                }),
              ),
              Effect.flatMap((marks) => {
                if (marks.length === 0) return Effect.void;
                const emit = Queue.offer(readBatches, { _tag: "reads", marks }).pipe(Effect.asVoid);
                if (linkedTaskRecordId === null) return emit;
                return actorCanSeeChat(identity, input.chatId).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                  Effect.orElseSucceed(() => false),
                  Effect.flatMap((canSee) => (canSee ? emit : Effect.void)),
                );
              }),
              Effect.forkIn(streamScope),
            );
          });
          const liveMapped = events.pipe(
            // Notifications queued during a snapshot can be older than the setting it read.
            Stream.mapEffect((event) =>
              event.type === "settings.clearUpdates" && event.value !== lastClearUpdates
                ? clearUpdates.pipe(Effect.map((value) => ({ ...event, value })))
                : acceptsReads &&
                    event.type === "read.updated" &&
                    event.chatId === input.chatId &&
                    event.memberId !== member.memberId
                  ? queueOtherRead(event.memberId, event.seq).pipe(Effect.as(event))
                  : Effect.succeed(event),
            ),
            Stream.map((event) => {
              switch (event.type) {
                case "settings.clearUpdates":
                  if (event.value === lastClearUpdates) return Option.none();
                  lastClearUpdates = event.value;
                  return Option.some<AvalonChatStreamEvent>({
                    _tag: "backlog",
                    ...cursor,
                    messages: [],
                    widgets: [],
                    clearUpdates: lastClearUpdates,
                  });
                case "message.posted":
                case "message.changed": {
                  const change = event.message.changeSeq ?? event.message.seq;
                  if (
                    event.message.chatId !== input.chatId ||
                    change <= cursor.lastChangeSeq ||
                    change <= (messageChanges.get(event.message.messageId) ?? 0)
                  )
                    return Option.none();
                  messageChanges.set(event.message.messageId, change);
                  return Option.some<AvalonChatStreamEvent>({
                    _tag: "message",
                    message: event.message,
                  });
                }
                case "widget.updated": {
                  if (
                    event.widget.chatId !== input.chatId ||
                    event.widget.revision <= (revisions.get(event.widget.widgetId) ?? 0)
                  )
                    return Option.none();
                  revisions.set(event.widget.widgetId, event.widget.revision);
                  return Option.some<AvalonChatStreamEvent>({
                    _tag: "widget",
                    widget: event.widget,
                  });
                }
                case "chat.cleared": {
                  // One already behind this stream's start was answered by its first event.
                  if (event.chatId !== input.chatId || event.lastChangeSeq <= cursor.lastChangeSeq)
                    return Option.none();
                  cursor = { lastSeq: event.lastSeq, lastChangeSeq: event.lastChangeSeq };
                  delivered = 0;
                  messageChanges.clear();
                  revisions.clear();
                  return Option.some<AvalonChatStreamEvent>({
                    _tag: "reset",
                    ...cursor,
                    cleared: true,
                    ...clearedAt(event.lastSeq),
                  });
                }
                case "member.removed":
                case "member.updated":
                  return event.member.chatId === input.chatId
                    ? Option.some<AvalonChatStreamEvent>({ _tag: "member", member: event.member })
                    : Option.none();
                case "presence.updated":
                  return event.chatId === input.chatId
                    ? Option.some<AvalonChatStreamEvent>({
                        _tag: "presence",
                        agentId: event.agentId,
                        presence: event.presence,
                      })
                    : Option.none();
                case "typing.updated":
                  return acceptsTyping && event.chatId === input.chatId
                    ? Option.some<AvalonChatStreamEvent>({
                        _tag: "typing",
                        memberId: event.memberId,
                        typing: event.typing,
                      })
                    : Option.none();
                case "draft.updated":
                  return event.chatId === input.chatId
                    ? Option.some<AvalonChatStreamEvent>({ _tag: "draft", ...event.draft })
                    : Option.none();
                case "reaction.updated":
                  return event.chatId === input.chatId
                    ? Option.some<AvalonChatStreamEvent>({
                        _tag: "reaction",
                        reaction: event.reaction,
                      })
                    : Option.none();
                case "read.updated":
                  // Viewer's own read mark arrives immediately; other people's marks were queued above.
                  return event.chatId === input.chatId && event.memberId === member.memberId
                    ? Option.some<AvalonChatStreamEvent>({
                        _tag: "read",
                        memberId: event.memberId,
                        seq: event.seq,
                      })
                    : Option.none();
                default:
                  return Option.none();
              }
            }),
            Stream.filter(Option.isSome),
            Stream.map((event) => event.value),
            Stream.filterEffect((event) =>
              linkedTaskRecordId !== null && event._tag !== "member"
                ? actorCanSeeChat(identity, input.chatId).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                    Effect.orElseSucceed(() => false),
                  )
                : Effect.succeed(true),
            ),
            Stream.mapEffect((event) =>
              event._tag === "message" || event._tag === "widget"
                ? viewed({
                    messages: event._tag === "message" ? [event.message] : [],
                    widgets: event._tag === "widget" ? [event.widget] : [],
                  }).pipe(
                    Effect.map((page): Option.Option<AvalonChatStreamEvent> =>
                      event._tag === "message"
                        ? page.messages[0] === undefined
                          ? Option.none()
                          : Option.some({ ...event, message: page.messages[0] })
                        : page.widgets[0] === undefined
                          ? Option.none()
                          : Option.some({ ...event, widget: page.widgets[0] }),
                    ),
                  )
                : Effect.succeedSome(event),
            ),
            Stream.filter(Option.isSome),
            Stream.map((event) => event.value),
            // Widget writes bump their anchor's change_seq, so they count toward the refresh too.
            // The dedupe state above is updated per event; the hub delivers one event per chunk.
            Stream.mapEffect((event) =>
              (event._tag === "message" || event._tag === "widget") &&
              ++delivered >= checkpointEvery
                ? checkpoint().pipe(
                    Effect.map((next) => [event, next]),
                    // A member who just left gets not_found; the member event that follows ends the stream.
                    Effect.catchIf(
                      (error) => isAvalonChatError(error) && error.reason === "not_found",
                      () => Effect.succeed([event]),
                    ),
                  )
                : Effect.succeed([event]),
            ),
            Stream.flattenIterable,
            // Only the viewer's own leaving ends their stream; the others stay in the chat.
            Stream.takeUntil(
              (event) =>
                event._tag === "member" &&
                event.member.leftAt !== null &&
                event.member.memberId === member.memberId,
            ),
          );
          return Stream.concat(
            Stream.succeed(backlog),
            readBatches === undefined
              ? liveMapped
              : liveMapped.pipe(
                  Stream.merge(Stream.fromQueue(readBatches), { haltStrategy: "left" }),
                ),
          );
        }),
      ),
    subscribeChats: (identities, input, wire) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const viewers =
            input.orgId === undefined
              ? identities
              : identities.filter((identity) => identity.orgId === input.orgId);
          if (input.orgId !== undefined && viewers.length === 0) return yield* notFound;
          const streams = yield* Effect.forEach(viewers, (viewer) =>
            hub
              .subscribeForViewer(viewer, undefined, { links: false })
              .pipe(
                Effect.map((stream) => stream.pipe(Stream.map((event) => ({ viewer, event })))),
              ),
          );
          const others = input.acceptWaitsFor === true;
          // Server-side readers use the full summaries; the RPC always passes its checkpoint input.
          const resumable = wire !== undefined;
          const peopleChanges = (viewer: PersonIdentity) =>
            Option.isNone(refreshes)
              ? Stream.never
              : refreshes.value.changes(viewer.orgId).pipe(
                  Stream.map((now) => now.people),
                  Stream.changes,
                );
          const revisions = new Map<AvalonOrgId, number>();
          // Registered before the snapshot is read, so what settles meanwhile still reaches it.
          const feeds = others
            ? yield* Effect.forEach(viewers, (viewer) =>
                Effect.gen(function* () {
                  const feed = yield* hub.subscribeWaiting(viewer.orgId);
                  // A change of role, removal or the owner moves `people` (`AvalonPeople`).
                  const changes = peopleChanges(viewer);
                  const since = Option.isNone(refreshes)
                    ? Option.none()
                    : yield* Stream.runHead(changes);
                  if (Option.isSome(since)) revisions.set(viewer.orgId, since.value);
                  const moved = changes.pipe(
                    Stream.filter((people) => Option.isNone(since) || people !== since.value),
                  );
                  return { viewer, feed, moved };
                }),
              )
            : [];
          if (resumable && !others && Option.isSome(refreshes))
            for (const viewer of viewers) {
              const since = yield* Stream.runHead(peopleChanges(viewer));
              if (Option.isSome(since)) revisions.set(viewer.orgId, since.value);
            }
          const {
            list: initial,
            seeing,
            grants,
            bodyLengths,
          } = yield* snapshot(viewers, others, resumable, input.acceptPreview === true);
          // With `acceptPreview`: the open waiting items' messages, and the rows sent short.
          const open = new Map<string, string>();
          const short = new Map<string, AvalonMessageId>();
          const keyOf = (chat: { orgId: AvalonOrgId; chatId: AvalonChatId }) =>
            `${chat.orgId}:${chat.chatId}`;
          const rowFor = (
            chat: AvalonChatSummary,
            waited: ReadonlySet<string> = new Set(open.values()),
            fullBodyLength?: number,
          ) => {
            if (input.acceptPreview !== true) return chat;
            const row = previewRow(
              chat,
              (messageId) => waited.has(`${chat.orgId}:${messageId}`),
              fullBodyLength,
            );
            if (row !== chat && row.lastMessage !== null)
              short.set(keyOf(row), row.lastMessage.messageId);
            else short.delete(keyOf(row));
            return row;
          };
          const waiting = new Map<string, string>();
          /** Whether the item reads differently from when it was last sent. */
          const heardWaiting = (item: AvalonWaitingItem) => {
            if (item.resolvedAt === null && item.messageId !== null)
              open.set(item.waitingId, `${item.orgId}:${item.messageId}`);
            else open.delete(item.waitingId);
            const value = JSON.stringify(item);
            if (waiting.get(item.waitingId) === value) return false;
            waiting.set(item.waitingId, value);
            return true;
          };
          for (const item of initial.waiting) heardWaiting(item);
          const othersLive = Stream.mergeAll(
            feeds.map(({ viewer, feed, moved }) => {
              let sees = seeing.has(viewer);
              // What of someone else's this stream showed: it leaves once it may no longer show.
              const shown = new Map(
                initial.waiting.flatMap((item) =>
                  item.orgId === viewer.orgId && item.personId !== viewer.personId
                    ? [[item.waitingId, item] as const]
                    : [],
                ),
              );
              const gone = (
                item: AvalonWaitingItem,
                resolvedAt: NonNullable<AvalonWaitingItem["resolvedAt"]>,
                resolution: AvalonWaitingItem["resolution"],
              ) => {
                shown.delete(item.waitingId);
                return waitingGone(item, resolvedAt, resolution);
              };
              return Stream.merge(
                feed.pipe(Stream.map((changed) => Option.some(changed))),
                moved.pipe(Stream.as(Option.none<AvalonWaitingItem>())),
              ).pipe(
                // One at a time, so a re-check and a row's own change never cross. Once per
                // waiting change in the org: a span each would outnumber the reads they wrap.
                Stream.mapEffect(
                  Effect.fnUntraced(function* (signal) {
                    if (Option.isNone(signal)) {
                      // Fails closed: a check that can't be read shows none of it.
                      sees = yield* repo
                        .seesOwnersWaiting(viewer)
                        .pipe(Effect.orElseSucceed(() => false));
                      const rows = sees
                        ? yield* repo
                            .listOwnersOpenWaiting(viewer)
                            .pipe(Effect.orElseSucceed((): ReadonlyArray<AvalonWaitingItem> => []))
                        : [];
                      const kept = new Set(rows.map((item) => item.waitingId));
                      const at = yield* now;
                      const left = [...shown.values()]
                        .filter((item) => !kept.has(item.waitingId))
                        .map((item) => gone(item, at, "closed"));
                      for (const item of rows) shown.set(item.waitingId, item);
                      return [...left, ...rows];
                    }
                    const changed = signal.value;
                    if (!sees || changed.personId === viewer.personId) return [];
                    const seen = yield* repo
                      .getOwnersOpenWaiting({ ...viewer, waitingId: changed.waitingId })
                      .pipe(Effect.orElseSucceed(() => Option.none<AvalonWaitingItem>()));
                    if (Option.isSome(seen)) {
                      shown.set(seen.value.waitingId, seen.value);
                      return [seen.value];
                    }
                    const was = shown.get(changed.waitingId);
                    if (was === undefined) return [];
                    return [
                      gone(was, changed.resolvedAt ?? (yield* now), changed.resolution ?? "closed"),
                    ];
                  }),
                ),
                Stream.flattenIterable,
                Stream.map((item) => ({ _tag: "waiting" as const, item, cursor: null })),
              );
            }),
            { concurrency: "unbounded" },
          );
          const waited = new Set(open.values());
          const first = {
            ...initial,
            chats: initial.chats.map((chat) =>
              rowFor(
                chat,
                waited,
                chat.lastMessage === null
                  ? undefined
                  : bodyLengths?.get(chat.lastMessage.messageId),
              ),
            ),
            cursor: null,
          };
          const summaries = new Map(first.chats.map((chat) => [keyOf(chat), JSON.stringify(chat)]));
          const sent =
            wire !== undefined
              ? compactInboxSnapshot(
                  first,
                  (chat, messageId) => {
                    // Waiting on a message the compact list omitted must send its full row.
                    const key = keyOf(chat);
                    short.set(key, messageId);
                    summaries.delete(key);
                  },
                  { extended: input.acceptCompact === true },
                )
              : first;
          const resumed =
            wire !== undefined
              ? resumeInbox(
                  wire.resumeFrom,
                  grants,
                  revisions,
                  input.acceptPreview === true,
                  others,
                  first,
                  sent,
                  input.acceptCompact === true,
                )
              : undefined;
          const live = Stream.mergeAll(streams, { concurrency: "unbounded" }).pipe(
            Stream.mapEffect(({ viewer, event }) =>
              Effect.gen(function* (): Effect.fn.Return<
                Extract<AvalonChatListEvent, { _tag: "chat" | "waiting" }>,
                ServiceError
              > {
                // Reactions, draft deltas and a message read anew don't change a chat's row; one
                // taken back leaves the unread count, one put right may be its preview (`changed`
                // sends a row only when it differs).
                if (
                  event.type === "reaction.updated" ||
                  event.type === "draft.updated" ||
                  (event.type === "message.changed" &&
                    event.message.withdrawn === undefined &&
                    event.message.status !== "deleted" &&
                    !isDismissedSystemLine(event.message) &&
                    event.message.editedAt === null)
                )
                  return yield* notFound;
                if (event.type === "waiting.updated") {
                  const item = yield* requireRecord(repo.getWaiting(event.item));
                  if (
                    !(yield* (
                      item.resolvedAt === null
                        ? personCanReadChat(viewer.orgId, viewer.personId, item.chatId)
                        : actorCanSeeChat(viewer, item.chatId)
                    ).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
                  )
                    return yield* notFound;
                  const isHidden =
                    item.widgetId !== null &&
                    (yield* hiddenCards(viewer, [item.widgetId]).pipe(
                      Effect.provideService(SqlClient.SqlClient, sql),
                    )).size > 0;
                  if (isHidden && item.resolvedAt === null) return yield* notFound;
                  return {
                    _tag: "waiting" as const,
                    item:
                      isHidden && item.resolvedAt !== null
                        ? waitingGone(item, item.resolvedAt, item.resolution)
                        : item,
                    cursor: null,
                  };
                }
                // The viewer was taken out, or the group ended: the row leaves their list.
                if (event.type === "member.removed") {
                  // Read when this is sent, not when they left: a new name or a task's step since
                  // stays behind, so the row says only that the chat is gone.
                  const { taskRecordId: _, ...chat } = yield* requireRecord(
                    repo.getChat(event.member),
                  );
                  return {
                    _tag: "chat" as const,
                    chat: {
                      ...chat,
                      title: null,
                      lastMessageAt: null,
                      members: [event.member],
                      lastMessage: null,
                      unread: 0,
                    },
                    cursor: null,
                  };
                }
                const chatId =
                  event.type === "chat.created"
                    ? event.chat.chatId
                    : event.type === "message.posted" || event.type === "message.changed"
                      ? event.message.chatId
                      : event.type === "widget.updated"
                        ? event.widget.chatId
                        : event.chatId;
                return yield* summary(viewer, chatId).pipe(
                  Effect.map((chat) => ({ _tag: "chat" as const, chat, cursor: null })),
                );
              }).pipe(
                Effect.asSome,
                Effect.catch((error) =>
                  Effect.logDebug("Avalon chat list event dropped", error).pipe(
                    Effect.as(Option.none()),
                  ),
                ),
              ),
            ),
            Stream.filter(Option.isSome),
            Stream.map((event) => event.value),
          );
          const changed = (
            chat: AvalonChatSummary,
          ): ReadonlyArray<Extract<AvalonChatListEvent, { _tag: "chat" }>> => {
            const row = rowFor(chat);
            const value = JSON.stringify(row);
            if (summaries.get(keyOf(row)) === value) return [];
            summaries.set(keyOf(row), value);
            return [{ _tag: "chat", chat: row, cursor: null }];
          };
          return Stream.concat(
            Stream.succeed(resumed?.initial ?? sent),
            Stream.merge(live, othersLive).pipe(
              Stream.mapEffect(
                // Once per list event: a span each would outnumber the reads they wrap.
                Effect.fnUntraced(function* (event) {
                  if (event._tag === "chat") return changed(event.chat);
                  const { item } = event;
                  if (!heardWaiting(item)) return [];
                  const viewer = viewers.find((identity) => identity.orgId === item.orgId);
                  // A row already sent short is read again once an item waits on its message, and
                  // any row once one resolves: a settled notice leaves its unread count.
                  if (
                    viewer === undefined ||
                    item.messageId === null ||
                    (item.resolvedAt === null && short.get(keyOf(item)) !== item.messageId)
                  )
                    return [event];
                  const again = yield* summary(viewer, item.chatId).pipe(
                    Effect.map(changed),
                    Effect.orElseSucceed(() => []),
                  );
                  return [event, ...again];
                }),
              ),
              Stream.flattenIterable,
              Stream.map((event) => resumed?.live(event) ?? event),
            ),
          );
        }),
      ),

    createDirect: Effect.fn("AvalonChatService.createDirect")(function* (identity, input) {
      identity = yield* personFor(identity, input);
      if (identity.orgId !== input.orgId) return yield* notFound;
      const person = yield* requireRecord(repo.getPerson(identity));
      const agent = yield* requireRecord(repo.getAgent(input));
      const own = ownsAgent(agent, person.personId);
      if (
        !(yield* Reach.reaches(
          input.orgId,
          Reach.person(person.personId),
          Reach.agent(agent.agentId),
        ).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(toPersistenceSqlError("AvalonChatService.createDirect")),
        ))
      )
        return yield* notAllowed;
      const chatId = yield* decodeChatId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie);
      const chat = yield* repo.createChat({
        orgId: identity.orgId,
        chatId,
        kind: "direct",
        directKey: LeadAccess.directKey(person.personId, agent.agentId),
        title: null,
        teamId: null,
        lastMessageAt: null,
        createdAt: yield* now,
        archivedAt: null,
      });
      // The chat's owner role carries the lead's owner's rights, so a teammate is a member.
      const role = own ? "owner" : "member";
      if (chat.chatId !== chatId) {
        if (own) {
          yield* memberFor(identity, chat.chatId);
          return chat;
        }
        // Allowed again after being taken out: the same chat, open for writing once more.
        const mine = (yield* repo.listMembers(chat)).find(
          (member) =>
            member.principal._tag === "person" && member.principal.personId === person.personId,
        );
        if (mine === undefined) return yield* notFound;
        if (mine.leftAt === null && mine.role === "member") return chat;
        const back =
          mine.leftAt === null
            ? yield* requireRecord(repo.setRole({ ...mine, role: "member" }))
            : yield* repo.addMember({
                ...mine,
                role: "member",
                joinedAt: yield* now,
                leftAt: null,
                mutedUntil: null,
              });
        if (mine.leftAt !== null) {
          const join = yield* onPersonJoined({
            orgId: chat.orgId,
            chatId: chat.chatId,
            personId: person.personId,
          }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonChatService.directRejoin")),
          );
          yield* finishPersonJoin(chat, join, {
            repo,
            hub,
            ...(Option.isSome(identities) ? { identity: identities.value } : {}),
            ...(Option.isSome(stop) ? { stop: stop.value } : {}),
            ...(Option.isSome(presence) ? { presence: presence.value } : {}),
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        }
        yield* hub.publish({
          type: "member.updated",
          orgId: chat.orgId,
          chatId: chat.chatId,
          member: back,
        });
        return chat;
      }
      for (const principal of [
        { _tag: "person", personId: person.personId },
        { _tag: "agent", agentId: agent.agentId },
      ] as const) {
        yield* repo.addMember({
          orgId: chat.orgId,
          chatId: chat.chatId,
          memberId: yield* decodeMemberId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
          principal,
          role: principal._tag === "person" ? role : "member",
          joinedAt: chat.createdAt,
          leftAt: null,
          mutedUntil: null,
        });
      }
      yield* hub.publish({ type: "chat.created", orgId: identity.orgId, chat });
      return chat;
    }, transaction),
    attachmentReadable: Effect.fn("AvalonChatService.attachmentReadable")(
      function* (caller, attachmentId) {
        // A receipt uploaded directly on an expense has no chat. Never extend this access to a
        // chat file that someone later attached to an expense, even after its chat was cleared.
        if (attachmentId.startsWith(`${AVALON_RECEIPT_FILE_OWNER}-`)) {
          const identities = "_tag" in caller ? [caller] : caller;
          if (identities.length === 0) return false;
          const [readable] = yield* sql`SELECT 1 FROM avalon_kept_files f
            JOIN avalon_people p ON p.org_id = f.org_id
            WHERE f.attachment_id = ${keptFileId(attachmentId)}
              AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}
              AND ${sql.or(
                identities.map(
                  (person) =>
                    sql`(p.org_id = ${person.orgId} AND p.person_id = ${person.personId})`,
                ),
              )} LIMIT 1`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonChatService.attachmentReadable")),
          );
          return readable !== undefined;
        }
        // Anyone's current picture is for everyone in their org.
        const orgs = "_tag" in caller ? [caller.orgId] : caller.map((viewer) => viewer.orgId);
        const pictures = yield* sql`SELECT 1 FROM avalon_people
          WHERE org_id IN ${sql.in(orgs)} AND lower(avatar_attachment_id) = ${attachmentId}
          LIMIT 1`.pipe(
          Effect.mapError(toPersistenceSqlError("AvalonChatService.attachmentReadable")),
        );
        if (pictures.length > 0) return true;
        // A picture's file and its image on the reply have one rule, whoever holds the URL.
        const picture = yield* pictureReadable(caller, attachmentId);
        if (picture !== undefined) return picture;
        // A page is one file for everyone, so it goes only to who may open all it names.
        for (const viewer of "_tag" in caller ? [caller] : caller)
          if (
            (yield* namesShut(viewer.orgId, [viewer.personId], [attachmentId]).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(toPersistenceSqlError("AvalonChatService.attachmentReadable")),
            )).size > 0
          )
            return false;
        const owner = yield* repo.attachmentChat(attachmentId);
        // A bill's file is for the owner level of its company, whoever added it (`work/bills.ts`).
        const billReadable = (identity: PersonIdentity) =>
          sql`SELECT 1 FROM avalon_bill_reads
            WHERE org_id = ${identity.orgId} AND attachment_id = ${attachmentId} LIMIT 1`.pipe(
            Effect.flatMap((bill) =>
              bill.length === 0
                ? Effect.succeed(false)
                : ownerLevel(identity.orgId, identity.personId).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                  ),
            ),
            Effect.mapError(toPersistenceSqlError("AvalonChatService.attachmentReadable")),
          );
        const keptReadable = Effect.fn("AvalonChatService.keptReadable")(
          function* (identity: PersonIdentity) {
            return (
              (yield* billReadable(identity)) || (yield* keptReaderSees(identity, attachmentId))
            );
          },
          Effect.mapError(toPersistenceSqlError("AvalonChatService.attachmentReadable")),
        );
        if (Option.isNone(owner)) {
          const kept = yield* sql`SELECT 1 FROM avalon_kept_files
            WHERE org_id IN ${sql.in(orgs)} AND attachment_id = ${keptFileId(attachmentId)}
            LIMIT 1`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonChatService.attachmentReadable")),
          );
          if (kept.length > 0)
            for (const person of "_tag" in caller ? [caller] : caller)
              if (yield* keptReadable(person)) return true;
          return yield* docFileReadable(caller, attachmentId);
        }
        const identity =
          "_tag" in caller ? caller : caller.find((viewer) => viewer.orgId === owner.value.orgId);
        if (identity === undefined || identity.orgId !== owner.value.orgId) return false;
        if (yield* billReadable(identity)) return true;
        const chatRow = yield* repo.getChat(owner.value);
        if (
          Option.isSome(chatRow) &&
          !(yield* actorCanSeeChat(identity, chatRow.value.chatId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ))
        )
          return false;
        const members = yield* repo.listMembers(owner.value);
        const member = members.find(
          (member) =>
            member.leftAt === null &&
            member.principal._tag === "person" &&
            member.principal.personId === identity.personId,
        );
        // A file on a message from before they joined is not theirs to fetch.
        if (member !== undefined && (yield* readable(member, owner.value.messageId))) return true;
        return yield* docFileReadable(caller, attachmentId);
      },
    ),
    markLapsedQuestion: Effect.fn("AvalonChatService.markLapsedQuestion")(function* (input) {
      const message = yield* repo.markLapsedQuestion(input);
      if (Option.isSome(message))
        yield* sql.afterCommit(
          hub.publish({ type: "message.changed", orgId: input.orgId, message: message.value }),
        );
    }),
    extendReply: Effect.fn("AvalonChatService.extendReply")(
      function* (agent, input) {
        if (agent.wakeupId === undefined) return yield* notAllowed;
        const member = yield* memberFor(agent, input.chatId);
        yield* canWrite(agent, member);
        const message = yield* repo.extendAgentReply({
          ...input,
          orgId: agent.orgId,
          agentId: agent.agentId,
          threadId: agent.threadId,
          wakeupId: agent.wakeupId,
          audience: yield* authorAudience(agent),
        });
        // A message already shown, and rung, grows in place: no second ring for it.
        yield* sql.afterCommit(
          hub.publish({
            type: input.onlyIfLast === true ? "message.changed" : "message.posted",
            orgId: agent.orgId,
            message,
          }),
        );
        return message;
      },
      (effect) => transaction(effect),
    ),
    retryReply: Effect.fn("AvalonChatService.retryReply")(function* (caller, input) {
      const identity = yield* personFor(caller, input);
      const member = yield* memberFor(identity, input.chatId);
      yield* canWrite(identity, member);
      yield* answerable(identity, input.chatId);
      const chat = yield* requireRecord(repo.getChat(member));
      if (chat.archivedAt !== null) return yield* retryUnavailable;
      const notice = yield* requireRecord(
        repo.getMessage({ ...identity, messageId: input.noticeId }),
      );
      if (
        notice.chatId !== input.chatId ||
        notice.author._tag !== "system" ||
        notice.kind !== "system" ||
        !notice.messageId.startsWith(AVALON_REPLY_FAILURE_PREFIX) ||
        !(yield* readable(member, notice.messageId))
      )
        return yield* notFound;
      if (notice.sourceWakeupId !== input.wakeupId) return yield* retryUnavailable;
      // A second tap on this generation (even after the reply lands) has already been accepted.
      if (notice.status === "dismissed") return;
      if (notice.status !== "posted" || Option.isNone(queue)) return yield* retryUnavailable;
      const request = yield* failedReplyRequest({ ...input, orgId: identity.orgId }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("AvalonChatService.retryReply")),
      );
      if (
        request === undefined ||
        request.noticeId !== notice.messageId ||
        !(yield* readable(member, request.messageId))
      )
        return yield* retryUnavailable;
      if (
        !(yield* queue.value.retryFailedChatRequest({
          ...input,
          orgId: identity.orgId,
          eventId: request.eventId,
        }))
      )
        return yield* retryUnavailable;
      yield* self.replaceSystemNotice({
        orgId: identity.orgId,
        messageId: notice.messageId,
        before: notice.body,
        body: notice.body,
        at: yield* now,
        dismiss: true,
      });
    }, transaction),
    send: Effect.fn("AvalonChatService.send")(function* (caller, input) {
      const enrich = (message: AvalonMessage) =>
        attachOutsideMedia(message.orgId, [message]).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.map(([enriched]) => enriched ?? message),
          Effect.orElseSucceed(() => message),
        );
      const preStored = input.preStoredAttachments ?? [];
      const requested = input.attachments ?? [];
      if (preStored.length > 0) {
        if (requested.length > 0) return yield* invalidState;
        return yield* enrich(
          yield* sendClaimed(caller, { ...input, attachments: preStored }, preStored),
        );
      }
      if (requested.length === 0) return yield* enrich(yield* sendClaimed(caller, input, []));
      // Files are copied before the message's transaction, never inside it.
      const identity = yield* identityFor(caller, input);
      if (identity._tag !== "person") return yield* invalidState;
      const member = yield* memberFor(identity, input.chatId);
      yield* canWrite(identity, member);
      const sent = repo.findClientMessage({
        orgId: identity.orgId,
        chatId: input.chatId,
        memberId: member.memberId,
        kind: "send",
        clientId: input.clientMessageId,
      });
      const existing = yield* sent;
      // A resend finds its message and its files already kept.
      if (Option.isSome(existing))
        return yield* enrich(yield* sendClaimed(identity, input, existing.value.attachments ?? []));
      if (Option.isNone(attachmentStore))
        return yield* new AvalonChatError({
          reason: "unavailable",
          message: "Attachments are unavailable.",
        });
      if (input.uploader === undefined) return yield* invalidState;
      const store = attachmentStore.value;
      const claimed = yield* store.claim(requested, input.uploader);
      const posted = yield* sendClaimed(identity, input, claimed.attachments).pipe(
        Effect.tap((message) =>
          message.attachments?.[0]?.id === claimed.attachments[0]?.id
            ? store.discardPending(requested)
            : store.release(claimed),
        ),
        // An interrupted send may still have committed; its files go only if no message has them.
        Effect.onError(() =>
          sent.pipe(
            Effect.flatMap((written) =>
              Option.isNone(written) ? store.release(claimed) : Effect.void,
            ),
            Effect.ignore,
          ),
        ),
      );
      return yield* enrich(posted);
    }),
    editMessage: Effect.fn("AvalonChatService.editMessage")(function* (caller, input) {
      const request = yield* decodeEdit(input).pipe(Effect.mapError(() => invalidState));
      const { orgId, message, aborted, steer, cancelledAgents } = yield* transaction(
        Effect.gen(function* () {
          const identity = yield* personFor(caller, request);
          const member = yield* memberFor(identity, request.chatId);
          yield* canWrite(identity, member);
          const existing = yield* repo.getMessage({
            orgId: identity.orgId,
            messageId: request.messageId,
          });
          if (Option.isNone(existing) || existing.value.chatId !== request.chatId)
            return yield* notFound;
          const target = existing.value;
          if (
            target.author._tag !== "human" ||
            target.author.personId !== identity.personId ||
            target.kind !== "text" ||
            target.widgetId !== null ||
            target.askRef !== undefined ||
            target.relay !== undefined ||
            target.origin !== undefined
          ) {
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "You can only edit your own messages.",
            });
          }
          if (target.status !== "posted") {
            return yield* new AvalonChatError({
              reason: "invalid_state",
              message: "Deleted messages can't be edited.",
            });
          }
          if (target.body === request.body) {
            return {
              orgId: identity.orgId,
              message: target,
              aborted: [],
              steer: [],
              cancelledAgents: [],
            };
          }
          const chat = yield* requireRecord(repo.getChat(member));
          const beforeAnswerers =
            chat.kind !== "direct" && Option.isSome(queue)
              ? yield* answerersForMessage(target).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                )
              : null;
          const mentions =
            chat.kind !== "direct"
              ? yield* mentionsInChat(
                  sql,
                  identity.orgId,
                  request.chatId,
                  request.body,
                  member.memberId,
                ).pipe(
                  Effect.mapError((error) =>
                    SqlError.isSqlError(error)
                      ? toPersistenceSqlError("AvalonChatService.editMentions")(error)
                      : error,
                  ),
                )
              : [];
          const editedAt = yield* now;
          const mentionsJson = yield* encodeMentions(mentions).pipe(
            Effect.mapError(() => invalidState),
          );
          yield* sql`UPDATE avalon_messages
            SET body = ${request.body}, edited_at = ${editedAt},
              mentions_json = ${mentionsJson}
            WHERE org_id = ${identity.orgId} AND chat_id = ${request.chatId}
              AND message_id = ${request.messageId} AND status = 'posted'`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonChatService.editMessage")),
          );
          yield* recordMessageOutsideMedia({
            orgId: identity.orgId,
            messageId: request.messageId,
            authorKind: "human",
            authorAgentId: null,
            postingWakeupId: null,
            clientMessageId: target.clientMessageId ? `send:${target.clientMessageId}` : null,
            body: request.body,
            replace: true,
          }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonChatService.editOutsideMedia")),
          );
          const updated = yield* requireRecord(
            repo.getMessage({ orgId: identity.orgId, messageId: request.messageId }),
          );
          const afterAnswerers =
            chat.kind !== "direct" && Option.isSome(queue)
              ? yield* answerersForMessage(updated).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                )
              : null;
          const retainedAgentIds =
            afterAnswerers === null
              ? undefined
              : new Set(afterAnswerers.targets.map((a) => AvalonAgentId.make(a.agentId)));
          const wakeups = yield* handleEditedMessageWakeups({
            orgId: identity.orgId,
            chatId: request.chatId,
            messageId: request.messageId,
            retainedAgentIds,
          }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonChatService.editWakeups")),
          );
          if (afterAnswerers !== null && Option.isSome(queue)) {
            const beforeSet = new Set(
              (beforeAnswerers?.targets ?? []).map((a) => AvalonAgentId.make(a.agentId)),
            );
            const addedAgents = afterAnswerers.targets
              .map((a) => AvalonAgentId.make(a.agentId))
              .filter((agentId) => !beforeSet.has(agentId));
            if (addedAgents.length > 0) {
              // If an agent was previously removed on an earlier edit (queued or aborted) and is
              // now re-mentioned, clear its expired row so `queueForMessage` can enqueue it cleanly.
              yield* sql`DELETE FROM avalon_events
                WHERE org_id = ${identity.orgId} AND agent_id IN ${sql.in(addedAgents)}
                  AND state = 'expired' AND tag = 'chat.message'
                  AND json_extract(json, '$.chatId') = ${request.chatId}
                  AND json_extract(json, '$.messageId') = ${request.messageId}
                  AND json_extract(json, '$._messageEditedRemoved') = 1`.pipe(
                Effect.mapError(toPersistenceSqlError("AvalonChatService.editRequeueRemoved")),
              );
              const queuedAgents = yield* queueForMessage(updated, {
                dailyTurns,
                catchingUp: false,
              }).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.provideService(Repository.AvalonChatRepository, repo),
                Effect.provideService(Hub.AvalonChatHub, hub),
                Effect.provideService(AvalonEventQueue, queue.value),
                Effect.mapError((error) =>
                  SqlError.isSqlError(error)
                    ? toPersistenceSqlError("AvalonChatService.editQueueForMessage")(error)
                    : error,
                ),
              );
              if (queuedAgents.length > 0) {
                yield* floor.grantForEdit({ message: updated, agentIds: queuedAgents });
              }
              if (queuedAgents.length > 0 && Option.isSome(presence)) {
                yield* sql.afterCommit(
                  Effect.forEach(
                    queuedAgents,
                    (agentId) =>
                      showQueuedLine(presence, identity.orgId, updated.chatId, agentId).pipe(
                        Effect.provideService(SqlClient.SqlClient, sql),
                      ),
                    { discard: true },
                  ),
                );
              }
            }
          }
          yield* sql.afterCommit(
            hub.publish({ type: "message.changed", orgId: identity.orgId, message: updated }),
          );
          return {
            orgId: identity.orgId,
            message: updated,
            aborted: wakeups.aborted,
            steer: wakeups.steer,
            cancelledAgents: wakeups.cancelledAgents,
          };
        }),
      );
      if (Option.isSome(presence) && cancelledAgents.length > 0) {
        for (const agentId of cancelledAgents) {
          yield* syncQueued(presence.value, orgId, agentId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon could not sync queued presence after message edit", {
                orgId,
                agentId,
                cause,
              }),
            ),
          );
        }
      }
      if (Option.isSome(stop)) {
        if (aborted.length > 0) yield* stop.value.abortTurns(orgId, aborted);
        if (steer.length > 0)
          yield* stop.value.steerMessageChange(orgId, steer, {
            chatId: request.chatId,
            messageId: request.messageId,
            kind: "edited",
          });
      }
      return yield* attachOutsideMedia(orgId, [message]).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.map(([enriched]) => enriched ?? message),
        Effect.orElseSucceed(() => message),
      );
    }),
    deleteMessage: Effect.fn("AvalonChatService.deleteMessage")(function* (caller, input) {
      const request = yield* decodeDelete(input).pipe(Effect.mapError(() => invalidState));
      const { orgId, message, aborted, steer, cancelledAgents } = yield* transaction(
        Effect.gen(function* () {
          const identity = yield* personFor(caller, request);
          const member = yield* memberFor(identity, request.chatId);
          yield* canWrite(identity, member);
          const existing = yield* repo.getMessage({
            orgId: identity.orgId,
            messageId: request.messageId,
          });
          if (Option.isNone(existing) || existing.value.chatId !== request.chatId)
            return yield* notFound;
          const target = existing.value;
          if (
            target.author._tag !== "human" ||
            target.author.personId !== identity.personId ||
            target.kind !== "text" ||
            target.widgetId !== null ||
            target.askRef !== undefined ||
            target.relay !== undefined ||
            target.origin !== undefined
          ) {
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "You can only delete your own messages.",
            });
          }
          if (target.status === "deleted") {
            return {
              orgId: identity.orgId,
              message: target,
              aborted: [],
              steer: [],
              cancelledAgents: [],
            };
          }
          if (target.status !== "posted") {
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "You can only delete your own posted messages.",
            });
          }
          const deletedAt = yield* now;
          yield* sql`UPDATE avalon_messages
            SET status = 'deleted', body = '', deleted_at = ${deletedAt},
              mentions_json = '[]', attachments_json = NULL, refs_json = NULL, file_refs_json = NULL
            WHERE org_id = ${identity.orgId} AND chat_id = ${request.chatId}
              AND message_id = ${request.messageId} AND status = 'posted'`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonChatService.deleteMessage")),
          );
          const wakeups = yield* handleDeletedMessageWakeups({
            orgId: identity.orgId,
            chatId: request.chatId,
            messageId: request.messageId,
          }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonChatService.deleteWakeups")),
          );
          const [actedEvent] = yield* sql`SELECT 1 FROM avalon_events
            WHERE org_id = ${identity.orgId} AND tag = 'chat.message'
              AND json_extract(json, '$.chatId') = ${request.chatId}
              AND json_extract(json, '$.messageId') = ${request.messageId}
              AND (state = 'done' OR replied_at IS NOT NULL)
            LIMIT 1`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonChatService.deleteActedCheck")),
          );
          let reopenedWaiting: ReadonlyArray<{ waitingId: string }> = [];
          if (wakeups.steer.length === 0 && actedEvent === undefined) {
            const reopenedMessageIds = yield* reopenAnsweredByDeletedReply({
              orgId: identity.orgId,
              chatId: request.chatId,
              personId: identity.personId,
              messageId: request.messageId,
              messageSeq: target.seq,
              body: target.body,
              replyTo: target.replyTo,
              createdAtMs: Date.parse(target.createdAt),
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(
                toPersistenceSqlError("AvalonChatService.reopenDeletedAnswerQuestion"),
              ),
            );
            if (reopenedMessageIds.length > 0) {
              reopenedWaiting = yield* sql<{ waitingId: string }>`
                UPDATE avalon_waiting
                SET resolved_at = NULL, resolution = NULL
                WHERE org_id = ${identity.orgId} AND person_id = ${identity.personId}
                  AND chat_id = ${request.chatId}
                  AND message_id IN ${sql.in(reopenedMessageIds)}
                  AND reason = 'question' AND widget_id IS NULL
                  AND resolved_at IS NOT NULL AND resolution = 'answered'
                RETURNING waiting_id AS "waitingId"`.pipe(
                Effect.mapError(
                  toPersistenceSqlError("AvalonChatService.reopenDeletedAnswerWaiting"),
                ),
              );
            }
          }
          const updated = yield* requireRecord(
            repo.getMessage({ orgId: identity.orgId, messageId: request.messageId }),
          );
          yield* sql.afterCommit(
            hub.publish({ type: "message.changed", orgId: identity.orgId, message: updated }),
          );
          for (const { waitingId } of reopenedWaiting) {
            const item = yield* repo
              .getWaiting({ orgId: identity.orgId, waitingId: AvalonWaitingId.make(waitingId) })
              .pipe(Effect.orElseSucceed(() => Option.none()));
            if (Option.isSome(item)) {
              yield* sql.afterCommit(
                hub.publish({
                  type: "waiting.updated",
                  orgId: identity.orgId,
                  item: item.value,
                }),
              );
            }
          }
          return {
            orgId: identity.orgId,
            message: updated,
            aborted: wakeups.aborted,
            steer: wakeups.steer,
            cancelledAgents: wakeups.cancelledAgents,
          };
        }),
      );
      if (Option.isSome(presence) && cancelledAgents.length > 0) {
        for (const agentId of cancelledAgents) {
          yield* syncQueued(presence.value, orgId, agentId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon could not sync queued presence after message delete", {
                orgId,
                agentId,
                cause,
              }),
            ),
          );
        }
      }
      if (Option.isSome(stop)) {
        if (aborted.length > 0) yield* stop.value.abortTurns(orgId, aborted);
        if (steer.length > 0)
          yield* stop.value.steerMessageChange(orgId, steer, {
            chatId: request.chatId,
            messageId: request.messageId,
            kind: "deleted",
          });
      }
      return message;
    }),
    read: Effect.fn("AvalonChatService.read")(function* (identity, input) {
      const request = yield* decodeRead(input).pipe(Effect.mapError(() => invalidState));
      const member = yield* memberFor(identity, request.chatId);
      if (identity._tag === "agent" && !(yield* leadMayRead(identity, request.chatId)))
        return yield* notFound;
      const viewer = yield* docViewer(identity);
      const one =
        request.messageId === undefined
          ? undefined
          : Option.getOrUndefined(
              yield* repo.getMessage({ orgId: identity.orgId, messageId: request.messageId }),
            );
      if (request.messageId !== undefined && one?.chatId !== request.chatId) return [];
      const messages = yield* repo.messagesAfter({
        orgId: identity.orgId,
        chatId: request.chatId,
        ...(one === undefined
          ? {
              afterSeq: request.afterSeq ?? 0,
              ...(request.beforeSeq === undefined ? {} : { beforeSeq: request.beforeSeq }),
              // Without afterSeq a read is the latest page, so the newest message is one call away.
              latest: request.afterSeq === undefined,
              limit: request.limit ?? 50,
            }
          : { afterSeq: one.seq - 1, beforeSeq: one.seq + 1, latest: false, limit: 1 }),
        viewerMemberId: member.memberId,
        // Whatever page it asks for, a shared turn sees nothing below the chat's history floor.
        fromHistoryFloor: "sharedTurn" in viewer && viewer.sharedTurn,
        ...(yield* readFor(identity)),
      });
      // An agent reads "owner" as an owner now: a chat's stored `owner` role only says
      // who runs a group, and a teammate can hold it.
      const owners =
        identity._tag === "agent"
          ? yield* ownerLevelPeople(identity.orgId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(toPersistenceSqlError("AvalonChatService.read")),
            )
          : undefined;
      const visible =
        owners === undefined
          ? messages
          : messages
              .filter((message) => !isNotificationTimeNote(message.messageId))
              .map((message) =>
                message.author._tag !== "human"
                  ? message
                  : {
                      ...message,
                      authorRole: owners.has(message.author.personId)
                        ? ("owner" as const)
                        : message.authorRole === "owner"
                          ? ("member" as const)
                          : message.authorRole,
                    },
              );
      return (yield* redactForViewer(identity.orgId, viewer, { messages: visible, widgets: [] }))
        .messages;
    }, transaction),
    history: Effect.fn("AvalonChatService.history")(
      function* (identity, input, messageIds, options) {
        identity = yield* identityFor(identity, input);
        let viewerMemberId: AvalonMemberId | undefined;
        let viewerPerson:
          | {
              readonly personId: AvalonPersonId;
              readonly memberId?: AvalonMemberId | undefined;
            }
          | undefined;
        if (options?.allowTaskViewer === true && identity._tag === "person") {
          const [chat] = yield* sql<{ taskRecordId: string | null }>`SELECT
              task_record_id AS "taskRecordId"
            FROM avalon_chats WHERE org_id = ${identity.orgId} AND chat_id = ${input.chatId} LIMIT 1`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonChatService.history")),
          );
          if (chat === undefined) return yield* notFound;
          if (
            !(yield* actorCanSeeChat(identity, input.chatId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            ))
          )
            return yield* notFound;
          const members = yield* repo.listMembers({
            orgId: identity.orgId,
            chatId: input.chatId,
          });
          const existing = members.find(
            (m) => m.principal._tag === "person" && m.principal.personId === identity.personId,
          );
          if (existing !== undefined && existing.leftAt === null) {
            viewerMemberId = existing.memberId;
          } else if (chat.taskRecordId !== null) {
            viewerPerson = {
              personId: identity.personId,
              ...(existing === undefined ? {} : { memberId: existing.memberId }),
            };
          } else {
            return yield* notFound;
          }
        } else {
          const member = yield* memberFor(identity, input.chatId);
          viewerMemberId = member.memberId;
        }
        const viewer = yield* docViewer(identity);
        const history = {
          ...input,
          orgId: identity.orgId,
          ...(viewerMemberId === undefined ? {} : { viewerMemberId }),
          ...(viewerPerson === undefined ? {} : { viewerPerson }),
          ...(messageIds === undefined ? {} : { messageIds }),
          ...("sharedTurn" in viewer && viewer.sharedTurn
            ? { fromHistoryFloor: true as const }
            : {}),
          ...(yield* readFor(identity)),
        };
        // Resolve the target through the same membership, visibility and history-floor filters as a page.
        const target = input.aroundMessageId;
        const jump = target === undefined ? undefined : { target, beforeSeq: input.beforeSeq };
        const aroundSeq =
          target === undefined
            ? input.aroundSeq
            : (yield* repo.history({ ...history, messageIds: [target], limit: 1 })).messages[0]
                ?.seq;
        if (jump !== undefined && aroundSeq === undefined)
          return { jump, messages: [], widgets: [], hasMore: true };
        const beforeSeq =
          aroundSeq === undefined
            ? input.beforeSeq
            : Math.min(input.beforeSeq, aroundSeq + Math.ceil(input.limit / 2));
        const stored = yield* repo.history({ ...history, beforeSeq });
        const page = {
          ...stored,
          ...(jump === undefined ? {} : { jump, hasMore: true }),
          ...(yield* redactForViewer(identity.orgId, viewer, stored)),
        };
        return {
          ...page,
          reactions: yield* Reactions.liveReactions({
            orgId: identity.orgId,
            chatId: input.chatId,
            messageIds: page.messages.map((message) => message.messageId),
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        };
      },
      (effect) => transaction(effect).pipe(NodeSqliteClient.readOnly),
    ),
    markRead: Effect.fn("AvalonChatService.markRead")(function* (identity, input) {
      identity = yield* identityFor(identity, input);
      const member = yield* memberFor(identity, input.chatId);
      yield* moveMarks(member, input.seq, false);
    }, transaction),
    typing: Effect.fn("AvalonChatService.typing")(function* (identity, input) {
      identity = yield* identityFor(identity, input);
      if (identity._tag !== "person") return;
      const member = yield* memberFor(identity, input.chatId);
      const now = yield* Clock.currentTimeMillis;
      const active = input.typing !== false;
      if (
        typingTracker.record({
          orgId: identity.orgId,
          chatId: input.chatId,
          memberId: member.memberId,
          typing: active,
          now,
        })
      ) {
        yield* hub.publish({
          type: "typing.updated",
          orgId: identity.orgId,
          chatId: input.chatId,
          memberId: member.memberId,
          personId: identity.personId,
          typing: active,
        });
      }
    }),
    controlTaskCard: Effect.fn("AvalonChatService.controlTaskCard")(function* (caller, input) {
      const identity = yield* personFor(caller, input);
      if (
        identity.orgId !== STORED_ID.defaultOrg ||
        !(yield* ownerLevel(identity.orgId, identity.personId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        return yield* notAllowed;
      const { widget } = yield* tapTarget(identity, input.widgetId);
      if (widget.type !== "task" || widget.widgetClass !== "native") return yield* invalidState;
      const state = yield* TaskCard.decodeTaskCardEffect(widget.state).pipe(
        Effect.mapError(() => invalidState),
      );
      const { threadId } = state;
      if (
        threadId === null ||
        state.remoteEnvironmentId !== null ||
        state.environmentId !== (yield* (yield* ServerEnvironment).getEnvironmentId) ||
        widget.widgetId !== (yield* taskCardWidgetId({ chatId: widget.chatId, threadId }))
      )
        return yield* notAllowed;
      if (widget.closedAt !== null || !avalonTaskCardActive(state.status))
        return yield* inactiveTask;
      const threads = yield* ThreadManagementService;
      const shell = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError(() => invalidState));
      if (shell === null) return yield* notFound;
      if (!avalonTaskCardActive(TaskCard.statusFor(shell))) return yield* inactiveTask;
      const projectId = shell.projectId;
      const id = SecureRandom.uuidV4Unsafe();
      const commandId = CommandId.make(`${STORED_ID.task}${id}`);
      if ("text" in input) {
        // Bind the steer to this run even while its provider starts. Never start a new turn.
        if (shell.activeRunId === null)
          return yield* invalid("You can only steer a task while it's running.");
        yield* threads
          .dispatch({
            type: "message.dispatch",
            threadId,
            commandId,
            messageId: MessageId.make(`${STORED_ID.taskMsg}${id}`),
            text: input.text,
            attachments: [],
            createdBy: "user",
            creationSource: "server",
            dispatchMode: { type: "steer_active", targetRunId: shell.activeRunId },
          })
          .pipe(Effect.mapError(() => invalidState));
      } else {
        const result = yield* threads
          .interruptThread({
            threadId,
            projectId,
            commandId,
            ...(shell.activeRunId === null ? {} : { runId: shell.activeRunId }),
          })
          .pipe(Effect.mapError(() => invalidState));
        if (result.type !== "interrupt_requested") return yield* invalidState;
      }
    }),
    createTaskCard: Effect.fn("AvalonChatService.createTaskCard")(function* (input) {
      if (input.orgId !== STORED_ID.defaultOrg) return yield* notFound;
      const environment = yield* ServerEnvironment;
      const orchestrator = yield* OrchestratorV2;
      const shell = yield* orchestrator
        .getThreadShell(input.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (shell === null) return yield* notFound;
      const agent = yield* requireRecord(
        repo.getAgent({ orgId: input.orgId, agentId: input.authorAgentId }),
      );
      if (agent.role !== "lead" || agent.retiredAt !== null) return yield* notFound;
      yield* requireRecord(repo.getChat(input));
      const member = (yield* repo.listMembers(input)).find(
        (member) =>
          member.leftAt === null &&
          member.principal._tag === "agent" &&
          member.principal.agentId === agent.agentId,
      );
      const thread = (yield* repo.listActiveAgentThreads()).find(
        (thread) => thread.orgId === input.orgId && thread.agentId === agent.agentId,
      );
      if (member === undefined || thread === undefined) return yield* notFound;
      const widgetId = yield* taskCardWidgetId(input);
      const clientId = yield* encodeAction([
        input.threadId,
        input.authorAgentId,
        input.title,
        input.model,
      ]).pipe(Effect.orDie);
      const existing = yield* repo.getWidget({ ...input, widgetId });
      if (Option.isSome(existing)) {
        const original = yield* repo.findClientMessage({
          ...input,
          memberId: member.memberId,
          kind: "task-card",
          clientId,
        });
        if (Option.isNone(original) || original.value.messageId !== existing.value.messageId)
          return yield* notAllowed;
        return existing.value;
      }
      const updatedAt = yield* now;
      const state = yield* TaskCard.decodeTaskCardEffect({
        taskId: input.taskId ?? input.threadId,
        ...(input.workKey === undefined
          ? {}
          : { workKey: input.workKey, workRecordId: input.workRecordId }),
        environmentId: yield* environment.getEnvironmentId,
        threadId: input.threadId,
        remoteEnvironmentId: null,
        title: input.title,
        model: input.model,
        ...(input.brief === undefined ? {} : { brief: input.brief }),
        status: "waiting",
        pullRequests: [],
        lastError: null,
        updatedAt,
      }).pipe(Effect.mapError(() => invalidState));
      const message = yield* repo.insertMessage({
        orgId: input.orgId,
        chatId: input.chatId,
        audience: input.audience,
        messageId: AvalonMessageId.make(SecureRandom.uuidV4Unsafe()),
        author: {
          _tag: "agent",
          agentId: agent.agentId,
          ownerPersonId: agent.ownerPersonId,
          threadId: thread.threadId,
          memberId: member.memberId,
        },
        serverPosted: true,
        body: "",
        intent: "answer",
        kind: "text",
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: { kind: "task-card", id: clientId },
        createdAt: updatedAt,
        editedAt: null,
      });
      const widget: AvalonWidget = {
        orgId: input.orgId,
        chatId: input.chatId,
        widgetId,
        messageId: message.messageId,
        widgetClass: "native",
        type: "task",
        revision: 1,
        state: TaskCard.taskCardState(state, shell, updatedAt),
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt,
      };
      yield* repo.insertWidget({ ...widget, audience: input.audience });
      const anchor = yield* requireRecord(
        repo.getMessage({ ...input, messageId: message.messageId }),
      );
      yield* hub.publish({ type: "message.posted", orgId: input.orgId, message: anchor });
      yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget });
      yield* sql.afterCommit(cards.track(widget));
      return widget;
    }, transaction),
    reviseChoice: Effect.fn("AvalonChatService.reviseChoice")(function* (input) {
      const existing = yield* requireRecord(repo.getWidget(input));
      if (existing.type !== "choice") return yield* invalidState;
      const card = yield* decodeChoiceCard(existing.state).pipe(
        Effect.mapError(() => invalidState),
      );
      // An ask's words and its sealed actions change together, only through `AvalonAsks.revise`.
      if (card.askId !== undefined) return yield* invalidState;
      if (
        existing.revision !== input.expectedRevision ||
        existing.closedAt !== null ||
        card.answer !== null
      )
        return yield* new AvalonChatError({
          reason: "widget_changed",
          message: REFUSAL_WORDS.cardChanged,
        });
      const widget = yield* repo.updateWidget({
        ...existing,
        audience: "chat",
        state: yield* validateState("choice", { ...card, ...input.state }),
        expectedRevision: input.expectedRevision,
        updatedAt: yield* now,
      });
      yield* input
        .rebind(widget)
        .pipe(Effect.mapError(toPersistenceSqlError("AvalonChatService.reviseChoice")));
      yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId: input.orgId, widget }));
      return widget;
    }, transaction),
    closeReplaced: Effect.fn("AvalonChatService.closeReplaced")(function* (input) {
      const existing = yield* repo.getWidget(input);
      if (Option.isNone(existing) || existing.value.type !== "choice") return;
      const card = yield* decodeChoiceCard(existing.value.state).pipe(
        Effect.mapError(() => invalidState),
      );
      if (card.answer !== null || existing.value.closedAt !== null) return;
      // An ask's card closes with its ask, which ends quietly with it.
      if (card.askId !== undefined)
        return yield* asks
          .endWithCard({
            orgId: input.orgId,
            askId: card.askId,
            ...(input.outcome === undefined ? {} : { outcome: input.outcome }),
            ...(input.by === undefined ? {} : { replacedBy: input.by }),
          })
          .pipe(Effect.mapError(askError));
      const at = yield* now;
      const widget = yield* repo.updateWidget({
        ...existing.value,
        // Closing writes no words.
        audience: "chat",
        state:
          input.outcome === undefined
            ? {
                ...card,
                replaced: true,
                ...(input.by === undefined ? {} : { replacedBy: { widgetId: input.by } }),
              }
            : {
                ...card,
                ...(input.question === undefined ? {} : { question: input.question }),
                outcome: input.outcome,
              },
        awaiting: [],
        expectedRevision: existing.value.revision,
        closedAt: at,
        updatedAt: at,
      });
      for (const item of yield* repo.waitingForWidget(widget)) yield* resolve(item, "closed");
      yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId: input.orgId, widget }));
    }, transaction),
    reopenClosed: Effect.fn("AvalonChatService.reopenClosed")(function* (input) {
      const existing = yield* repo.getWidget(input);
      if (Option.isNone(existing) || existing.value.type !== "choice") return false;
      const card = yield* decodeChoiceCard(existing.value.state).pipe(
        Effect.mapError(() => invalidState),
      );
      // An ended ask stays ended: its card is not opened again.
      if (
        card.askId !== undefined ||
        card.answer !== null ||
        existing.value.closedAt === null ||
        card.outcome === undefined
      )
        return false;
      const { outcome: _outcome, ...asked } = card;
      yield* reopenChoice(existing.value, asked, input.awaiting);
      return true;
    }, transaction),
    reopenAnswered: Effect.fn("AvalonChatService.reopenAnswered")(function* (input) {
      const existing = yield* repo.getWidget(input);
      if (
        Option.isNone(existing) ||
        existing.value.type !== "choice" ||
        existing.value.closedAt === null ||
        existing.value.revision !== input.revision
      )
        return false;
      const card = yield* decodeChoiceCard(existing.value.state).pipe(Effect.option);
      if (
        Option.isNone(card) ||
        card.value.outcome !== undefined ||
        card.value.answer?.via !== "tap" ||
        card.value.answer.personId !== input.personId ||
        card.value.answer.optionId !== input.optionId
      )
        return false;
      const sealed = yield* CardPlans.planFor({ ...input, chatId: existing.value.chatId }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(cardTapError),
      );
      if (sealed !== undefined) return false;
      const members = yield* repo.listMembers(existing.value);
      if (
        !members.some(
          (member) =>
            member.leftAt === null &&
            member.principal._tag === "person" &&
            member.principal.personId === input.personId,
        )
      )
        return false;
      const { decidedBy: _decidedBy, ...asked } = card.value;
      yield* reopenChoice(existing.value, { ...asked, answer: null }, [input.personId]);
      return true;
    }, transaction),
    setSendOutcome: Effect.fn("AvalonChatService.setSendOutcome")(function* (input) {
      const existing = yield* requireRecord(
        repo.getWidget({ orgId: input.orgId, widgetId: input.widgetId }),
      );
      if (existing.type !== "choice") return yield* notFound;
      const card = yield* decodeChoiceCard(existing.state).pipe(
        Effect.mapError(() => invalidState),
      );
      if (card.send === undefined) return yield* notFound;
      const updatedAt = yield* now;
      const widget = yield* repo.updateWidget({
        ...existing,
        audience: input.audience ?? "owner",
        state: { ...card, send: { ...card.send, outcome: input.outcome } },
        expectedRevision: existing.revision,
        updatedAt,
      });
      yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget });
      return widget;
    }, transaction),
    setDocCardSent: Effect.fn("AvalonChatService.setDocCardSent")(function* (input) {
      const existing = yield* requireRecord(
        repo.getWidget({ orgId: input.orgId, widgetId: input.widgetId }),
      );
      if (existing.type !== AVALON_DOC_CARD) return yield* notFound;
      const card = yield* decodeDocCard(existing.state).pipe(Effect.mapError(() => invalidState));
      if (card.draft === undefined) return yield* notFound;
      if (card.draft.sent !== undefined) return existing;
      const widget = yield* repo.updateWidget({
        ...existing,
        audience: "chat",
        state: { ...card, draft: { ...card.draft, sent: input.sent } },
        expectedRevision: existing.revision,
        updatedAt: yield* now,
      });
      yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget });
      return widget;
    }, transaction),
    setDocCardChangesFirst: Effect.fn("AvalonChatService.setDocCardChangesFirst")(function* (
      input,
    ) {
      const existing = yield* requireRecord(
        repo.getWidget({ orgId: input.orgId, widgetId: input.widgetId }),
      );
      if (existing.type !== AVALON_DOC_CARD) return yield* notFound;
      const card = yield* decodeDocCard(existing.state).pipe(Effect.mapError(() => invalidState));
      if (card.draft?.sent === undefined) return existing;
      const { sent: _sent, ...draft } = card.draft;
      const widget = yield* repo.updateWidget({
        ...existing,
        audience: "chat",
        state: { ...card, draft: { ...draft, changesFirst: input.changesFirst } },
        expectedRevision: existing.revision,
        updatedAt: yield* now,
      });
      yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget });
      return widget;
    }, transaction),
    setDocCardChanged: Effect.fn("AvalonChatService.setDocCardChanged")(function* (input) {
      const existing = yield* requireRecord(
        repo.getWidget({ orgId: input.orgId, widgetId: input.widgetId }),
      );
      if (existing.type !== AVALON_DOC_CARD) return yield* notFound;
      const card = yield* decodeDocCard(existing.state).pipe(Effect.mapError(() => invalidState));
      if (card.draft?.sent === undefined) return existing;
      const { sent: _sent, client, ...draft } = card.draft;
      const { title, client: nowClient } = input.now ?? { title: card.title, client };
      const widget = yield* repo.updateWidget({
        ...existing,
        audience: "chat",
        state: {
          ...card,
          title,
          draft: {
            ...draft,
            ...(nowClient === undefined ? {} : { client: nowClient }),
            changed: input.changed,
          },
        },
        expectedRevision: existing.revision,
        updatedAt: yield* now,
      });
      yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget });
      return widget;
    }, transaction),
    refreshDocCards: Effect.fn("AvalonChatService.refreshDocCards")(function* (input) {
      const rows = yield* sql<{ widgetId: AvalonWidgetId }>`SELECT widget_id AS "widgetId"
        FROM avalon_widgets WHERE org_id = ${input.orgId} AND type = ${AVALON_DOC_CARD}
          AND json_extract(state_json, '$.recordId') = ${input.recordId}
          ${input.text === undefined ? sql`` : sql`AND json_extract(state_json, '$.draft') IS NOT NULL`}
        ORDER BY widget_id`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatService.docCards")),
      );
      for (const { widgetId } of rows) {
        const existing = yield* requireRecord(repo.getWidget({ orgId: input.orgId, widgetId }));
        const card = yield* decodeDocCard(existing.state).pipe(Effect.mapError(() => invalidState));
        const widget = yield* repo.updateWidget({
          ...existing,
          audience: "chat",
          state:
            input.text === undefined || card.draft === undefined
              ? card
              : {
                  ...card,
                  draft: {
                    ...withoutWhole(card.draft),
                    text: input.text,
                    ...(input.whole === undefined ? {} : { whole: input.whole }),
                  },
                },
          expectedRevision: existing.revision,
          updatedAt: yield* now,
        });
        yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget });
      }
    }, transaction),
    mayPost: Effect.fn("AvalonChatService.mayPost")(function* (person, chatId) {
      const member = yield* memberFor(person, chatId);
      yield* canWrite(person, member);
      yield* answerable(person, chatId);
    }, transaction),
    setSendCard: Effect.fn("AvalonChatService.setSendCard")(function* (input) {
      const existing = yield* requireRecord(
        repo.getWidget({ orgId: input.orgId, widgetId: input.widgetId }),
      );
      if (existing.type !== "choice") return yield* notFound;
      const card = yield* decodeChoiceCard(existing.state).pipe(
        Effect.mapError(() => invalidState),
      );
      if (card.send === undefined) return yield* notFound;
      if (
        existing.revision !== input.revision ||
        card.answer !== null ||
        existing.closedAt !== null
      )
        return yield* new AvalonChatError({
          reason: "widget_changed",
          message: REFUSAL_WORDS.cardChanged,
        });
      const widget = yield* repo.updateWidget({
        ...existing,
        audience: "owner",
        state: { ...card, detail: input.detail, send: input.send },
        expectedRevision: existing.revision,
        updatedAt: existing.updatedAt,
      });
      yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget });
      return widget;
    }, transaction),
    upsertWidget: Effect.fn("AvalonChatService.upsertWidget")(function* (identity, input) {
      const member = yield* memberFor(identity, input.chatId);
      yield* canWrite(identity, member);
      if (input.type === "approval")
        return yield* new AvalonChatError({
          reason: "use_approvals",
          message: "Confirm this on the card itself.",
        });
      if (
        input.type === "owner_check" ||
        input.type === AVALON_MAIL_RULE_CARD_TYPE ||
        input.type === "deferral" ||
        // Only avalon_ask posts one, and only a tap answers it.
        input.type === "choice" ||
        // Only the doc tools post one, from the stored doc.
        input.type === AVALON_DOC_CARD ||
        // Only avalon_chart posts one, and it never changes.
        input.type === "chart" ||
        // Only avalon_visual posts one, and its page is stored once.
        input.type === AVALON_VISUAL_CARD_TYPE ||
        input.type === AVALON_MONEY_IN_CHECK_CARD ||
        (input.type === "task" && input.widgetId === undefined)
      )
        return yield* notAllowed;
      let state = yield* validateState(input.type, input.state);
      const audience = yield* authorAudience(identity);
      let widget: AvalonWidget;
      if (input.widgetId === undefined) {
        if (input.revision !== undefined) return yield* invalidState;
        const message = yield* post(identity, member, {
          chatId: input.chatId,
          body: "",
          intent: identity._tag === "agent" ? "answer" : null,
          kind: "text",
          mentions: [],
          replyTo: input.replyTo ?? null,
          widgetId: null,
          clientId: null,
          publish: false,
        });
        widget = {
          orgId: identity.orgId,
          chatId: input.chatId,
          widgetId: yield* decodeWidgetId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
          messageId: message.messageId,
          widgetClass: "native",
          type: input.type,
          revision: 1,
          state,
          source: null,
          feed: null,
          awaiting: input.closed === true ? [] : (input.awaiting ?? []),
          pinnedAt: null,
          closedAt: input.closed === true ? yield* now : null,
          updatedAt: yield* now,
        };
        yield* repo.insertWidget({ ...widget, audience });
        const anchor = yield* requireRecord(
          repo.getMessage({ orgId: identity.orgId, messageId: message.messageId }),
        );
        yield* hub.publish({ type: "message.posted", orgId: identity.orgId, message: anchor });
      } else {
        const existing = yield* requireRecord(
          repo.getWidget({ orgId: identity.orgId, widgetId: input.widgetId }),
        );
        if (existing.chatId !== input.chatId) return yield* notFound;
        if (identity._tag === "agent") {
          const anchor = yield* requireRecord(
            repo.getMessage({ orgId: identity.orgId, messageId: existing.messageId }),
          );
          if (anchor.author._tag !== "agent" || anchor.author.memberId !== member.memberId)
            return yield* notAllowed;
          // Its server-held fields come back to the caller, so a shared turn reads it first.
          if (!(yield* callerReads(identity, member, existing.messageId))) return yield* notFound;
        }
        if (
          existing.type !== input.type ||
          input.revision === undefined ||
          input.replyTo !== undefined
        )
          return yield* invalidState;
        const awaiting =
          input.closed === true || (input.closed === undefined && existing.closedAt !== null)
            ? []
            : (input.awaiting ?? existing.awaiting);
        if (existing.type === "task") {
          const previous = yield* TaskCard.decodeTaskCardEffect(existing.state).pipe(
            Effect.mapError(() => invalidState),
          );
          const next = TaskCard.decodeTaskCard(state);
          if (
            previous.threadId !== next.threadId ||
            previous.taskId !== next.taskId ||
            previous.environmentId !== next.environmentId ||
            previous.remoteEnvironmentId !== next.remoteEnvironmentId
          )
            return yield* invalidState;
          state = {
            // The brief is what the task was handed: the server's record, never the caller's.
            ...Struct.omit(next, ["failure", "brief", "progress", "workKey", "workRecordId"]),
            ...Struct.pick(previous, ["workKey", "workRecordId", "progress"]),
            status: previous.status,
            pullRequests: previous.pullRequests,
            lastError: previous.lastError,
            ...(previous.failure === undefined ? {} : { failure: previous.failure }),
            ...(previous.brief === undefined ? {} : { brief: previous.brief }),
            updatedAt: previous.updatedAt,
          };
          if (
            existing.revision === input.revision + 1 &&
            TaskCard.taskCardEquivalent(TaskCard.decodeTaskCard(state), previous) &&
            awaiting.length === existing.awaiting.length &&
            awaiting.every((personId, index) => personId === existing.awaiting[index]) &&
            (input.closed === undefined || input.closed === (existing.closedAt !== null))
          )
            return existing;
        }
        widget = yield* repo.updateWidget({
          ...existing,
          audience,
          state,
          awaiting,
          expectedRevision: input.revision,
          closedAt:
            input.closed === undefined ? existing.closedAt : input.closed ? yield* now : null,
          updatedAt: yield* now,
        });
      }
      for (const item of yield* repo.waitingForWidget(widget)) {
        if (widget.closedAt !== null || !widget.awaiting.includes(item.personId))
          yield* resolve(item, widget.closedAt !== null ? "closed" : "superseded");
      }
      if (widget.closedAt === null)
        for (const personId of new Set(widget.awaiting))
          yield* add(identity, {
            chatId: widget.chatId,
            personId,
            messageId: widget.messageId,
            widgetId: widget.widgetId,
            reason: "decision",
          });
      yield* sql.afterCommit(cards.track(widget));
      yield* hub.publish({ type: "widget.updated", orgId: identity.orgId, widget });
      return widget;
    }, transaction),
    act: Effect.fn("AvalonChatService.act")(function* (caller, input) {
      const committed = yield* committedDeferral(caller, input);
      const ahead = yield* choiceAheadOf(caller, input);
      return yield* refusedAfter(
        actInside(caller, input, committed).pipe(
          Effect.tap((result) =>
            isAvalonChatError(result) || "askMessage" in result
              ? Effect.void
              : answeredCard(caller, input),
          ),
          Effect.map((result) => ("askMessage" in result ? result.askMessage : result)),
        ),
        caller,
        input,
      ).pipe(Effect.provideService(TapAhead, ahead));
    }),
    attachDeferralItems: Effect.fn("AvalonChatService.attachDeferralItems")(
      function* (read, _github) {
        const attached = { read };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            deferralItems = attached;
          }),
          () =>
            Effect.sync(() => {
              if (deferralItems === attached) deferralItems = undefined;
            }),
        );
      },
    ),
    answeredApproval: Effect.fn("AvalonChatService.answeredApproval")(function* (people, actionId) {
      const widgetId = AvalonWidgetId.make(avalonApprovalWidgetId(actionId));
      for (const identity of people) {
        const card = yield* repo.getWidget({ orgId: identity.orgId, widgetId });
        if (Option.isNone(card) || card.value.type !== "approval") continue;
        const member = (yield* repo.listMembers(card.value)).find(
          (row) =>
            row.leftAt === null &&
            row.principal._tag === "person" &&
            row.principal.personId === identity.personId,
        );
        if (member === undefined) return;
        const message = yield* requireRecord(repo.getMessage(card.value));
        return yield* markAnswered(member, message.seq);
      }
    }, transaction),
    canTap: Effect.fn("AvalonChatService.canTap")(function* (identity, input) {
      yield* tapTarget(identity, input.widgetId);
    }),
    react: Effect.fn("AvalonChatService.react")(function* (caller, input) {
      const request = yield* decodeReact({
        messageId: input.messageId,
        emoji: input.emoji,
        on: input.on,
      }).pipe(Effect.mapError(() => invalidState));
      let identity: Identity | undefined = "_tag" in caller ? caller : undefined;
      if (identity === undefined)
        for (const candidate of caller as Viewers)
          if (
            Option.isSome(yield* repo.getMessage({ ...candidate, messageId: request.messageId }))
          ) {
            identity = candidate;
            break;
          }
      if (identity === undefined) return yield* notFound;
      const message = yield* requireRecord(
        repo.getMessage({ orgId: identity.orgId, messageId: request.messageId }),
      );
      if (input.chatId !== undefined && message.chatId !== input.chatId) return yield* notFound;
      // Membership of the message's own chat: a non-member, or another org's caller, gets not_found.
      const member = yield* memberFor(identity, message.chatId);
      yield* canWrite(identity, member);
      if (!(yield* callerReads(identity, member, message.messageId))) return yield* notFound;
      if (message.status !== "posted") return yield* notAllowed;
      const widget =
        message.widgetId === null
          ? null
          : yield* requireRecord(
              repo.getWidget({ orgId: identity.orgId, widgetId: message.widgetId }),
            );
      // A reaction never grants anything: approval, level, review and other cards refuse it.
      if (
        (widget !== null &&
          (widget.chatId !== message.chatId || !REACTABLE_WIDGETS.has(widget.type))) ||
        (yield* repo.approvalAtMessage(message))
      )
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "This card can't take reactions.",
        });
      const nowMs = yield* Clock.currentTimeMillis;
      const key = {
        orgId: identity.orgId,
        chatId: message.chatId,
        messageId: message.messageId,
        memberId: member.memberId,
        emoji: request.emoji,
      };
      const held = (yield* Reactions.liveReactions({
        ...key,
        messageIds: [message.messageId],
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql))).find(
        (row) => row.memberId === member.memberId && row.emoji === request.emoji,
      );
      // A retried add or remove changes nothing and answers nothing.
      if (request.on === (held !== undefined))
        return (
          held ??
          ({
            ...key,
            createdAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
            removedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
          } satisfies AvalonReaction)
        );
      if (request.on && identity._tag === "person" && widget?.type === "choice") {
        const card = yield* decodeChoice(widget.state).pipe(Effect.mapError(() => invalidState));
        if (card.askId !== undefined)
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: "Answer it on the card.",
          });
        const option = Reactions.reactionOption(card, request.emoji);
        // An option that runs an action takes a tap: the reaction stays only a reaction.
        const sealed =
          option === undefined
            ? new Set()
            : yield* CardPlans.sealedOptions(identity.orgId, widget.widgetId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError(cardTapError),
              );
        if (option !== undefined && sealed.size === 0) {
          if (card.answer !== null)
            return yield* new AvalonChatError({
              reason: "widget_changed",
              message: "This question was already answered.",
            });
          yield* actOn(
            identity,
            member,
            widget,
            {
              widgetId: widget.widgetId,
              revision: widget.revision,
              actionId: AVALON_CHOICE_CARD_ACTION,
              value: option.optionId,
              clientActionId: `reaction:${message.messageId}:${request.emoji}`,
            },
            { emoji: request.emoji },
          );
        }
      }
      const { reaction, changed, replaced } = yield* Reactions.setReaction({
        ...key,
        on: request.on,
        now: nowMs,
        wakeupId: identity._tag === "agent" ? (identity.wakeupId ?? null) : null,
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      if (reaction === null) return yield* notFound;
      for (const withdrawn of replaced)
        yield* hub.publish({
          type: "reaction.updated",
          orgId: identity.orgId,
          chatId: message.chatId,
          reaction: withdrawn,
        });
      if (request.on) yield* markAnswered(member, message.seq);
      if (changed)
        yield* hub.publish({
          type: "reaction.updated",
          orgId: identity.orgId,
          chatId: message.chatId,
          reaction,
        });
      return reaction;
    }, transaction),
    postAsk: Effect.fn("AvalonChatService.postAsk")(function* (identity, input) {
      if (identity.hostPosted !== true) return yield* notAllowed;
      return yield* postCard(identity, {
        chatId: input.chatId,
        clientMessageId: input.clientMessageId,
        askPersonId: input.personId,
        files: input.files,
        ...(input.forChat === true ? { forChat: true as const } : {}),
        silent: input.silent,
        type: "choice",
        intent: "question",
        state: validateState("choice", input.state),
      });
    }, transaction),
    readAsk: Effect.fn("AvalonChatService.readAsk")((caller, askId) =>
      asks.read(askId, caller).pipe(Effect.mapError(askError)),
    ),
    mootAsks: Effect.fn("AvalonChatService.mootAsks")((input) =>
      asks.moot(input).pipe(Effect.mapError(askError)),
    ),
    openHostAsk: Effect.fn("AvalonChatService.openHostAsk")(function* (input) {
      const opened = yield* asks.open(input).pipe(Effect.provideService(AvalonChatService, self));
      const [row] = yield* sql<{ widgetId: AvalonWidgetId; messageId: AvalonMessageId }>`SELECT
          a.widget_id AS "widgetId", w.message_id AS "messageId"
        FROM avalon_asks a JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
        WHERE a.org_id = ${input.orgId} AND a.ask_id = ${opened.askId}`;
      if (row === undefined) return yield* notFound;
      return { askId: opened.askId, ...row, retry: opened.retry };
    }, Effect.mapError(askError)),
    reviseHostAsk: Effect.fn("AvalonChatService.reviseHostAsk")((input) =>
      asks.revise(input).pipe(Effect.mapError(askError)),
    ),
    sweepAsks: Effect.fn("AvalonChatService.sweepAsks")((orgId, at) =>
      asks
        .expire(orgId, at)
        .pipe(Effect.andThen(asks.due(orgId, at)), Effect.asVoid, Effect.mapError(askError)),
    ),
    ask: Effect.fn("AvalonChatService.ask")(
      (identity, input) =>
        Effect.andThen(
          input.recheck ?? Effect.void,
          postCard(identity, {
            chatId: input.chatId,
            clientMessageId: input.clientMessageId,
            type: "choice",
            intent: "question",
            state: validateState("choice", ChoiceCard.choiceCardState(input)),
            ...(input.addressedTo?.kind === "person"
              ? { askPersonId: input.addressedTo.personId }
              : {}),
            ...(input.forChat === true ? { forChat: true as const } : {}),
            ...(input.mailRule === true ? { mailRule: true as const } : {}),
            silent: input.silent,
          }),
        ),
      transaction,
    ),
    picture: Effect.fn("AvalonChatService.picture")(function* (identity, input) {
      const member = yield* memberFor(identity, input.chatId);
      yield* canWrite(identity, member);
      const wakeupId = yield* figureLane(identity, input.chatId);
      if (wakeupId !== null)
        return {
          placed: "reply" as const,
          attachmentId: yield* stagePicture({ ...identity, wakeupId }, input),
        };
      return { placed: "message" as const, attachmentId: yield* postPicture(identity, input) };
    }, transaction),
    pictureRoom: Effect.fn("AvalonChatService.pictureRoom")(function* (identity, input) {
      const member = yield* memberFor(identity, input.chatId);
      yield* canWrite(identity, member);
      // Every picture is kept: past what one reply message holds, the rest follow it.
      yield* requireRecord(repo.getChat(member));
      return input.clientMessageIds.length;
    }),
    replyCard: Effect.fn("AvalonChatService.replyCard")(function* (agent, chatId) {
      return agent.wakeupId === undefined
        ? null
        : yield* repo.replyCard({ ...agent, wakeupId: agent.wakeupId, chatId });
    }),
    setChoiceOutcome,
    settleFigures: Effect.fn("AvalonChatService.settleFigures")(function* (agent, chatId, intent) {
      for (const row of yield* figureRows(agent, chatId, true)) {
        if (row.kind === "picture") {
          const picture = yield* decodePicture(row.json).pipe(Effect.mapError(cardTapError));
          yield* postPicture(agent, {
            chatId,
            intent,
            clientMessageId: `${STORED_ID.figure}${row.id}`,
            attachment: picture.attachment,
            doc: picture.doc,
          });
          yield* sql`UPDATE avalon_turn_figures SET message_id = (SELECT message_id FROM avalon_messages
              WHERE org_id = ${agent.orgId} AND chat_id = ${chatId}
                AND client_message_id = ${Repository.storedClientId("send", `${STORED_ID.figure}${row.id}`)}
              ORDER BY seq LIMIT 1)
            WHERE org_id = ${agent.orgId} AND figure_id = ${row.id} AND message_id IS NULL`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonChatService.settleFigures")),
          );
          continue;
        }
        const embed = yield* decodeEmbed(row.json).pipe(Effect.mapError(cardTapError));
        if (embed._tag === "broken") continue;
        const widget = yield* postCard(agent, {
          chatId,
          intent,
          clientMessageId: `${STORED_ID.figure}${row.id}`,
          type: embed._tag === "chart" ? "chart" : AVALON_VISUAL_CARD_TYPE,
          state: Effect.succeed(embed._tag === "chart" ? embed.chart : embed),
          ...(embed._tag === "visual" ? { file: embed.attachmentId } : {}),
        });
        yield* sql`UPDATE avalon_turn_figures SET message_id = ${widget.messageId}
            WHERE org_id = ${agent.orgId} AND figure_id = ${row.id} AND message_id IS NULL`.pipe(
          Effect.mapError(toPersistenceSqlError("AvalonChatService.settleFigures")),
        );
      }
    }, transaction),
    discardFigures: Effect.fn("AvalonChatService.discardFigures")(function* (input) {
      const removed = yield* sql<{ attachmentId: string | null }>`DELETE FROM avalon_turn_figures
        WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId}
          AND wakeup_id = ${input.wakeupId} AND message_id IS NULL
          ${input.chatId === undefined ? sql`` : sql`AND chat_id = ${input.chatId}`}
        RETURNING attachment_id AS "attachmentId"`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatService.discardFigures")),
      );
      if (Option.isSome(attachmentStore))
        yield* attachmentStore.value.remove(
          removed.flatMap((row) => (row.attachmentId === null ? [] : [row.attachmentId])),
        );
      return removed.length;
    }),
    chart: Effect.fn("AvalonChatService.chart")(function* (identity, input) {
      const chart = yield* ChartCard.chartCardState(input);
      const wakeupId = yield* figureLane(identity, input.chatId);
      if (wakeupId !== null) {
        const { figure } = yield* stageFigure({ ...identity, wakeupId }, input, {
          _tag: "chart",
          chart,
        });
        return { figure };
      }
      return yield* postCard(identity, {
        chatId: input.chatId,
        clientMessageId: input.clientMessageId,
        type: "chart",
        intent: input.intent,
        state: validateState("chart", chart),
      });
    }, transaction),
    visual: Effect.fn("AvalonChatService.visual")(function* (identity, input) {
      const page = yield* VisualCard.visualPage(input);
      const member = yield* memberFor(identity, input.chatId);
      yield* canWrite(identity, member);
      const wanted = avalonVisualFileReferences(page.html);
      if (wanted.length > 0) {
        const files = new Set((yield* repo.chatFiles(member)).map((file) => file.attachmentId));
        const missing = wanted.find((id) => !files.has(id));
        if (missing !== undefined)
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: `${AVALON_VISUAL_FILE_SCHEME}${missing} is not a file in this chat. Use the id of an image, audio or video already sent here, or put your own image in the page as a data: URL.`,
          });
      }
      if (Option.isNone(attachmentStore))
        return yield* new AvalonChatError({
          reason: "unavailable",
          message: "Attachments are unavailable.",
        });
      const store = attachmentStore.value;
      // The server decides the label, from what the turn was shown; the agent has no say.
      const sensitive =
        identity.wakeupId !== undefined &&
        (yield* turnSensitive(identity.orgId, identity.wakeupId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(toPersistenceSqlError("AvalonChatService.visual")),
        ));
      // Its outside media decision, by the rule a message's addresses follow: a turn that read
      // outside content makes the page load nothing from outside until someone taps.
      const load = yield* decideComposedPage({
        orgId: identity.orgId,
        authorKind: "agent",
        authorAgentId: identity.agentId,
        postingWakeupId: identity.wakeupId ?? null,
        clientMessageId: input.clientMessageId,
        serverPosted: identity.hostPosted === true,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("AvalonChatService.visual")),
      );
      const attachmentId = yield* store.storePage(page.html);
      const embed = {
        _tag: "visual" as const,
        title: page.title,
        attachmentId,
        height: page.height,
        ...(sensitive ? { sensitive: true as const } : {}),
      };
      const keepLoad = keepVisualPageLoad(identity.orgId, attachmentId, load).pipe(
        Effect.andThen(keepCardNames(identity.orgId, attachmentId, input.names ?? [])),
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("AvalonChatService.visual")),
      );
      const use = Effect.gen(function* () {
        const wakeupId = yield* figureLane(identity, input.chatId);
        if (wakeupId !== null) {
          const { figure, kept } = yield* stageFigure({ ...identity, wakeupId }, input, embed);
          if (kept) yield* keepLoad;
          return { result: { figure }, kept };
        }
        const widget = yield* postCard(identity, {
          chatId: input.chatId,
          clientMessageId: input.clientMessageId,
          type: AVALON_VISUAL_CARD_TYPE,
          intent: input.intent,
          state: validateState(AVALON_VISUAL_CARD_TYPE, embed),
          file: attachmentId,
        });
        const state = widget.state;
        const kept =
          typeof state === "object" &&
          state !== null &&
          "attachmentId" in state &&
          state.attachmentId === attachmentId;
        if (kept) yield* keepLoad;
        return { result: widget, kept };
      });
      return yield* transaction(use).pipe(
        Effect.tap(({ kept }) => (kept ? Effect.void : store.remove([attachmentId]))),
        Effect.onError(() => store.remove([attachmentId])),
        Effect.map(({ result }) => result),
      );
    }),
    visualSources: Effect.fn("AvalonChatService.visualSources")(function* (attachmentId) {
      const owner = yield* repo.attachmentChat(attachmentId);
      if (Option.isNone(owner))
        return yield* docPageSources(attachmentId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(toPersistenceSqlError("AvalonChatService.visualSources")),
        );
      const files = yield* repo.chatFiles(owner.value);
      return Option.some({
        orgId: owner.value.orgId,
        files: files.flatMap((file) =>
          file.attachmentId === attachmentId
            ? []
            : [{ attachmentId: file.attachmentId, mimeType: file.mimeType }],
        ),
      });
    }),
    showMailRule: Effect.fn("AvalonChatService.showMailRule")(function* (identity, input) {
      const card = yield* postCard(identity, {
        chatId: input.chatId,
        clientMessageId: `${STORED_ID.mailRule}${SecureRandom.uuidV4Unsafe()}`,
        type: AVALON_MAIL_RULE_CARD_TYPE,
        intent: "answer",
        state: validateState(AVALON_MAIL_RULE_CARD_TYPE, input.state),
        silent: true,
      });
      for (const widgetId of input.replaces ?? []) {
        const older = Option.getOrUndefined(
          yield* repo.getWidget({ orgId: identity.orgId, widgetId }),
        );
        if (older?.type !== AVALON_MAIL_RULE_CARD_TYPE || older.closedAt !== null) continue;
        const state = Option.getOrUndefined(decodeMailRuleCard(older.state));
        if (state?.decision.status !== "proposed") continue;
        const at = yield* now;
        const closed = yield* repo.updateWidget({
          ...older,
          audience: yield* mailRuleAudience(identity.orgId, older.chatId),
          state: { ...state, decision: { status: "replaced" } } satisfies AvalonMailRuleCardState,
          expectedRevision: older.revision,
          closedAt: at,
          updatedAt: at,
        });
        yield* sql.afterCommit(
          hub.publish({ type: "widget.updated", orgId: identity.orgId, widget: closed }),
        );
      }
      return card;
    }, transaction),
    showCard: Effect.fn("AvalonChatService.showCard")(
      (identity, input) =>
        postCard(identity, {
          chatId: input.chatId,
          clientMessageId: input.clientMessageId,
          type: input.type,
          intent: input.intent ?? "answer",
          state: validateState(input.type, input.state),
        }),
      transaction,
    ),
    addWaiting: Effect.fn("AvalonChatService.addWaiting")(function* (identity, input) {
      yield* memberFor(identity, input.chatId);
      if (input.reason === "approval") return yield* notAllowed;
      const message =
        input.messageId === null
          ? null
          : yield* requireRecord(
              repo.getMessage({ orgId: identity.orgId, messageId: input.messageId }),
            );
      if (message !== null && message.chatId !== input.chatId) return yield* notFound;
      if (message !== null && (yield* repo.approvalAtMessage(message))) return yield* notAllowed;
      for (const widgetId of new Set([input.widgetId, message?.widgetId ?? null])) {
        if (widgetId === null) continue;
        const widget = yield* requireRecord(repo.getWidget({ orgId: identity.orgId, widgetId }));
        if (widget.chatId !== input.chatId) return yield* notFound;
        if (widget.type === "approval" || (yield* repo.approvalAtMessage(widget)))
          return yield* notAllowed;
      }
      return yield* add(identity, input);
    }, transaction),
    resolveWaiting: Effect.fn("AvalonChatService.resolveWaiting")(function* (identity, input) {
      if (input.resolution.trim().length === 0) return yield* invalidState;
      const item = yield* requireRecord(
        repo.getWaiting({ orgId: identity.orgId, waitingId: input.waitingId }),
      );
      const member = yield* memberFor(identity, item.chatId);
      if (member.role === "guest" || item.reason === "approval" || item.askId !== undefined)
        return yield* notAllowed;
      const message =
        item.messageId === null
          ? null
          : yield* requireRecord(
              repo.getMessage({ orgId: identity.orgId, messageId: item.messageId }),
            );
      if (input.resolution === "answered" && message !== null && relayPerson(message) !== undefined)
        return yield* notAllowed;
      if (message !== null && (yield* repo.approvalAtMessage(message))) return yield* notAllowed;
      for (const widgetId of new Set([item.widgetId, message?.widgetId ?? null])) {
        if (widgetId === null) continue;
        const widget = yield* requireRecord(repo.getWidget({ orgId: identity.orgId, widgetId }));
        if (widget.type === "approval" || (yield* repo.approvalAtMessage(widget)))
          return yield* notAllowed;
      }
      if (identity._tag === "agent") {
        if (item.reason !== "question" || message === null) return yield* notAllowed;
        if (message.author._tag !== "agent" || message.author.agentId !== identity.agentId)
          return yield* notAllowed;
      } else if (identity.personId !== item.personId && !(yield* ownerSide(identity, member))) {
        return yield* notAllowed;
      }
      return yield* resolve(item, input.resolution);
    }, transaction),
  });
  return self;
});

export const layer = Layer.effect(AvalonChatService, make).pipe(
  Layer.provideMerge(TaskCard.layer),
  Layer.provideMerge(Asks.layer),
  // Statement card taps open the floor from Work's RPCs, through `AvalonServer`'s services.
  Layer.provideMerge(Floor.layer),
);
