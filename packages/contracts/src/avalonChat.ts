import { STORED_ID } from "./avalonStoredIds.ts";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthAvalonChatScope,
  EnvironmentAuthorizationError,
  type AuthEnvironmentScope,
} from "./auth.ts";
import {
  TrimmedNonEmptyString,
  AvalonTrimmedText,
  AvalonText,
  NonNegativeInt,
  PositiveInt,
  IsoDateTime,
  ThreadId,
  EnvironmentId,
  NodeId,
  TurnItemId,
} from "./baseSchemas.ts";
import { avalonEntityId } from "./avalonSchemas.ts";
import {
  AgentChatFileAttachment,
  ChatImageAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
} from "./chatAttachment.ts";
import { AvalonEmbed, AVALON_MESSAGE_FIGURES_MAX } from "./avalonEmbed.ts";
import { AvalonUiRef, AVALON_MESSAGE_UI_MAX } from "./avalonUiBlock.ts";
import { AvalonOutsideMediaItem } from "./avalonOutsideMedia.ts";
export { AvalonText, AvalonTrimmedText } from "./baseSchemas.ts";
import { TimeZone } from "./avalonTime.ts";

export const AvalonOrgId = avalonEntityId("AvalonOrgId");
export type AvalonOrgId = typeof AvalonOrgId.Type;
export const AvalonPersonId = avalonEntityId("AvalonPersonId");
export type AvalonPersonId = typeof AvalonPersonId.Type;
export const AvalonAgentId = avalonEntityId("AvalonAgentId");
export type AvalonAgentId = typeof AvalonAgentId.Type;
export const AvalonChatId = avalonEntityId("AvalonChatId");
export type AvalonChatId = typeof AvalonChatId.Type;
export const AvalonMemberId = avalonEntityId("AvalonMemberId");
export type AvalonMemberId = typeof AvalonMemberId.Type;
export const AvalonMessageId = avalonEntityId("AvalonMessageId");
export type AvalonMessageId = typeof AvalonMessageId.Type;
export const AvalonWidgetId = avalonEntityId("AvalonWidgetId");
export type AvalonWidgetId = typeof AvalonWidgetId.Type;
export const AvalonWaitingId = avalonEntityId("AvalonWaitingId");
export type AvalonWaitingId = typeof AvalonWaitingId.Type;
export const AvalonWakeupId = avalonEntityId("AvalonWakeupId");
export type AvalonWakeupId = typeof AvalonWakeupId.Type;
// Markdown keeps its whitespace, so this checks blank without trimming.
const isBlankBody = (value: string) => value.trim().length === 0;
const isNonBlankBody = Schema.makeFilter((value: string) => !isBlankBody(value), {
  expected: "a non-blank message body",
});

const isPlainLine = Schema.makeFilter((value: string) => !/\p{Cc}/u.test(value), {
  expected: "text without control characters",
});
/** A name or label shown to clients and in agents' prompts: one line, no control characters. */
export const AvalonLabelText = AvalonTrimmedText.check(isPlainLine);

/** What opens it: `record` in its Space, a doc in Files; the others were kept before Spaces. */
const AvalonRecordLinkKind = Schema.Literals([
  "record",
  "doc",
  "task",
  "client",
  "project",
  "entry",
]);
/** A doc section's id: its heading as a slug, unique in the doc; `top` is the text before any. */
export const AvalonDocSectionId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/),
);
export type AvalonDocSectionId = typeof AvalonDocSectionId.Type;
// Docs' and records' keys, such as `D-12` or `INV-16`; `AvalonRecordKey` lives in avalonWork, which imports this file.
const AvalonRefKey = Schema.String.check(Schema.isPattern(/^[A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8}$/));
export const AvalonSpaceRefId = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
/** A doc's key, or the id of a record in a Space, such as `task:12`. */
export const AvalonRecordName = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
/** What a person points at from the composer: a doc section, a record, or a Space. */
export const AvalonDocMessageRefInput = Schema.TaggedStruct("doc", {
  key: AvalonRefKey,
  version: PositiveInt,
  section: Schema.NullOr(AvalonDocSectionId),
});
export const AvalonRecordMessageRefInput = Schema.TaggedStruct("record", {
  key: AvalonRecordName,
});
export const AvalonSpaceMessageRefInput = Schema.TaggedStruct("space", {
  space: AvalonSpaceRefId,
  page: Schema.optional(AvalonSpaceRefId),
});
export const AvalonMessageRefInput = Schema.Union([
  AvalonDocMessageRefInput,
  AvalonRecordMessageRefInput,
  AvalonSpaceMessageRefInput,
]);
export type AvalonMessageRefInput = typeof AvalonMessageRefInput.Type;
/** A stored reference, with server-resolved display labels for the quote chip. */
export const AvalonDocMessageRef = Schema.TaggedStruct("doc", {
  ...AvalonDocMessageRefInput.fields,
  title: AvalonTrimmedText,
  sectionTitle: Schema.NullOr(AvalonText),
});
export const AvalonRecordMessageRef = Schema.TaggedStruct("record", {
  key: AvalonRecordName,
  title: AvalonTrimmedText,
  kind: AvalonRecordLinkKind,
  /** The Space it opens in, for a `record`. */
  space: Schema.optional(AvalonSpaceRefId),
  number: Schema.optional(TrimmedNonEmptyString),
});
export const AvalonSpaceMessageRef = Schema.TaggedStruct("space", {
  space: AvalonSpaceRefId,
  page: Schema.optional(AvalonSpaceRefId),
  title: AvalonTrimmedText,
});
export const AvalonMessageRef = Schema.Union([
  AvalonDocMessageRef,
  AvalonRecordMessageRef,
  AvalonSpaceMessageRef,
]);
export type AvalonMessageRef = typeof AvalonMessageRef.Type;
export const AVALON_MESSAGE_REFS_CAP = 5;

/** A file or folder in Files, such as `F-12`: the one handle anything that points at it keeps. */
export const AvalonFileId = Schema.String.check(Schema.isPattern(/^F-[1-9]\d{0,9}$/));
export type AvalonFileId = typeof AvalonFileId.Type;
/** What a message holds for a file it mentions: only the id, never its name, place or bytes. */
export const AvalonMessageFileRef = Schema.Struct({ id: AvalonFileId });
export type AvalonMessageFileRef = typeof AvalonMessageFileRef.Type;
export const AVALON_MESSAGE_FILE_REFS_CAP = 8;
/**
 * A mentioned file as this reader may see it, worked out by the host at read time: its current
 * name and place, in Trash, deleted for good, or locked (no name, no place, no size).
 */
export const AvalonMessageFileChip = Schema.Union([
  Schema.TaggedStruct("open", {
    id: AvalonFileId,
    name: AvalonTrimmedText,
    /** Its folders from the top, joined with " › "; empty at the top. */
    path: AvalonText,
    kind: Schema.Literals(["folder", "file"]),
  }),
  Schema.TaggedStruct("trashed", {
    id: AvalonFileId,
    name: AvalonTrimmedText,
    /** Absent while it is kept until a person deletes it (`AvalonFileItem.trashed`). */
    daysLeft: Schema.optional(NonNegativeInt),
    restorable: Schema.Boolean,
  }),
  Schema.TaggedStruct("gone", { id: AvalonFileId }),
  Schema.TaggedStruct("locked", { id: AvalonFileId }),
]);
export type AvalonMessageFileChip = typeof AvalonMessageFileChip.Type;

/** Where a name in a message goes: a chat, a teammate's profile, a record, a file, or Settings. */
export const AvalonMessageLinkTarget = Schema.Union([
  Schema.TaggedStruct("chat", { chatId: TrimmedNonEmptyString }),
  Schema.TaggedStruct("person", { personId: TrimmedNonEmptyString }),
  Schema.TaggedStruct("record", {
    key: AvalonRecordName,
    kind: AvalonRecordLinkKind,
    /** The Space it opens in, for a `record`. */
    space: Schema.optional(AvalonSpaceRefId),
  }),
  /** Sent only to a client that says `acceptFileLinks`. */
  Schema.TaggedStruct("file", {
    id: AvalonFileId,
    folder: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.TaggedStruct("settings", {}),
]);
export type AvalonMessageLinkTarget = typeof AvalonMessageLinkTarget.Type;
/**
 * Text in a message that names something this reader may open, worked out by the host for each
 * reader. `note` is the entry's one line, such as "Logo files · Open".
 */
export const AvalonMessageLink = Schema.Struct({
  text: AvalonTrimmedText,
  to: AvalonMessageLinkTarget,
  note: Schema.NullOr(AvalonText),
  /** From older hosts, where `text` is a record's id or key: what this reader calls it. */
  name: Schema.optional(AvalonTrimmedText),
});
export type AvalonMessageLink = typeof AvalonMessageLink.Type;
export const AVALON_MESSAGE_LINKS_CAP = 24;

export const AvalonChatKind = Schema.Literals(["direct", "team_group", "project_group", "router"]);
export type AvalonChatKind = typeof AvalonChatKind.Type;
export const AvalonRole = Schema.Literals(["owner", "member", "guest"]);
export type AvalonRole = typeof AvalonRole.Type;
export const AvalonAgentRole = Schema.Literals([
  "lead",
  "architect",
  "builder",
  "qa",
  "release",
  "router",
  "specialist",
]);
export type AvalonAgentRole = typeof AvalonAgentRole.Type;

export const AvalonChatTaskState = Schema.Literals(["open", "doing", "waiting", "done", "dropped"]);
export type AvalonChatTaskState = typeof AvalonChatTaskState.Type;

export const AvalonPrincipal = Schema.Union([
  Schema.TaggedStruct("person", { personId: AvalonPersonId }),
  Schema.TaggedStruct("agent", { agentId: AvalonAgentId }),
]);
export type AvalonPrincipal = typeof AvalonPrincipal.Type;

/** Live reference to the record a chat is about, for pinning on top and settling. */
export const AvalonChatTaskRef = Schema.Struct({
  key: AvalonRecordName,
  space: AvalonSpaceRefId,
  title: Schema.String,
  state: AvalonChatTaskState,
  /** What its Space calls the step it is on; null where it has none. Absent from older hosts. */
  stage: Schema.optionalKey(Schema.NullOr(Schema.String)),
  dueAt: Schema.NullOr(IsoDateTime),
  dueAllDay: Schema.Boolean,
  late: Schema.Boolean,
  closedAt: Schema.NullOr(IsoDateTime),
  steps: Schema.optionalKey(Schema.Struct({ done: NonNegativeInt, total: PositiveInt })),
  /** Who holds the task, by name; absent from older hosts. */
  holderName: Schema.optionalKey(Schema.String),
  /** Who holds the task, so a chat can tell which member stays; absent from older hosts. */
  holder: Schema.optionalKey(AvalonPrincipal),
  /** The first step not yet ticked, in its own words; absent with none, and from older hosts. */
  nextStep: Schema.optionalKey(Schema.String),
});
export type AvalonChatTaskRef = typeof AvalonChatTaskRef.Type;

export const AvalonChatRecordRef = Schema.Struct({
  key: AvalonRecordName,
  space: AvalonSpaceRefId,
  title: Schema.String,
});
export type AvalonChatRecordRef = typeof AvalonChatRecordRef.Type;

export const AvalonChat = Schema.Struct({
  recordRef: Schema.optional(AvalonChatRecordRef),
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  kind: AvalonChatKind,
  title: Schema.NullOr(AvalonTrimmedText),
  // `AVALON_COMPANY_CHAT_TEAM_ID` on the company chat while it is on.
  teamId: Schema.NullOr(TrimmedNonEmptyString),
  lastSeq: NonNegativeInt,
  lastMessageAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  archivedAt: Schema.NullOr(IsoDateTime),
  // A group's lead, who answers a message that names nobody. Absent from servers without groups.
  leadAgentId: Schema.optional(Schema.NullOr(AvalonAgentId)),
  /** The task this group chat discusses, when it is a task discussion chat; absent on ordinary chats. */
  task: Schema.optional(AvalonChatTaskRef),
  // False when a group has no default answerer (only @-named agents reply). Omitted when true.
  defaultAnswerer: Schema.optional(Schema.Boolean),
});
export type AvalonChat = typeof AvalonChat.Type;

export const AvalonChatMember = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  memberId: AvalonMemberId,
  principal: AvalonPrincipal,
  role: AvalonRole,
  joinedAt: IsoDateTime,
  leftAt: Schema.NullOr(IsoDateTime),
  mutedUntil: Schema.NullOr(IsoDateTime),
  // When this member pinned the chat to the top of their list; absent when it isn't pinned.
  pinnedAt: Schema.optionalKey(IsoDateTime),
});
export type AvalonChatMember = typeof AvalonChatMember.Type;

export const AvalonOrg = Schema.Struct({
  orgId: AvalonOrgId,
  name: AvalonTrimmedText,
  createdAt: IsoDateTime,
});
export type AvalonOrg = typeof AvalonOrg.Type;
/** What a person is in the company. Owner and co-owner are owner-level; a member is a teammate. */
export const AVALON_PERSON_ACCESS = ["owner", "co_owner", "member"] as const;
export const AvalonPersonAccess = Schema.Literals(AVALON_PERSON_ACCESS);
export type AvalonPersonAccess = typeof AvalonPersonAccess.Type;
export const avalonOwnerLevel = (access: AvalonPersonAccess | undefined) =>
  access === "owner" || access === "co_owner";

/** A word for what someone does, such as tech, design or sales: a short lowercase slug. */
export const AvalonRoleTag = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,23}$/));
export const AVALON_ROLE_TAGS_MAX = 6;
export const AvalonRoleTags = Schema.Array(AvalonRoleTag).check(
  Schema.isMaxLength(AVALON_ROLE_TAGS_MAX),
);
export type AvalonRoleTags = typeof AvalonRoleTags.Type;
export const AvalonPerson = Schema.Struct({
  personId: AvalonPersonId,
  orgId: AvalonOrgId,
  handle: AvalonTrimmedText,
  displayName: AvalonTrimmedText,
  githubLogin: Schema.NullOr(AvalonTrimmedText),
  // Absent from a host older than kinds.
  access: Schema.optional(AvalonPersonAccess),
});
export type AvalonPerson = typeof AvalonPerson.Type;
export const AvalonAgent = Schema.Struct({
  agentId: AvalonAgentId,
  orgId: AvalonOrgId,
  displayName: AvalonTrimmedText,
  role: AvalonAgentRole,
  ownerPersonId: AvalonPersonId,
});
export type AvalonAgent = typeof AvalonAgent.Type;

export const AvalonAuthor = Schema.Union([
  Schema.TaggedStruct("human", { personId: AvalonPersonId, memberId: AvalonMemberId }),
  Schema.TaggedStruct("agent", {
    agentId: AvalonAgentId,
    memberId: AvalonMemberId,
    ownerPersonId: AvalonPersonId,
    threadId: ThreadId,
  }),
  Schema.TaggedStruct("system", {}),
]);
export type AvalonAuthor = typeof AvalonAuthor.Type;

const { source: _imageSource, ...avalonImageAttachmentFields } = ChatImageAttachment.fields;
const { source: _fileSource, ...avalonFileAttachmentFields } = AgentChatFileAttachment.fields;
/**
 * A file stored by the thread composer's upload path. A message carries the reference and size,
 * never the bytes; clients read it the way a thread reads its own attachments.
 */
export const AvalonAttachment = Schema.Union([
  Schema.Struct(avalonImageAttachmentFields),
  Schema.Struct(avalonFileAttachmentFields),
]);
export type AvalonAttachment = typeof AvalonAttachment.Type;

/** The signed attachment URL can ask for a small image without changing what it authorizes. */
export const AVALON_ATTACHMENT_TILE_QUERY = "avalonTile";
export const AVALON_ATTACHMENT_TILE_EDGE = 256;

export const AvalonAgentIntent = Schema.Literals([
  "answer",
  "evidence",
  "objection",
  "decision",
  "question",
]);
export type AvalonAgentIntent = typeof AvalonAgentIntent.Type;
export const AvalonMessageKind = Schema.Literals(["text", "widget_action", "system"]);
export type AvalonMessageKind = typeof AvalonMessageKind.Type;
export const AvalonMessageStatus = Schema.Literals(["posted", "suggested", "dismissed", "deleted"]);
export type AvalonMessageStatus = typeof AvalonMessageStatus.Type;

/** Longest reason an agent gives when it takes a message back; people read it in the chat. */
export const AVALON_WITHDRAW_WHY_MAX = 80;
/**
 * An agent's message it took back before anyone in the chat read it, kept and shown as one line
 * (`status` is "deleted", so an older client draws "Message deleted"). `said` is the original
 * text, sent to the owner and co-owners only.
 */
export const AvalonMessageWithdrawn = Schema.Struct({
  why: AvalonText.check(Schema.isMaxLength(AVALON_WITHDRAW_WHY_MAX)),
  at: IsoDateTime,
  said: Schema.optional(AvalonText),
});
export type AvalonMessageWithdrawn = typeof AvalonMessageWithdrawn.Type;

/**
 * A message one agent sent into another's chat (`sent_by`, drawn on the viewer's side as "Sent by
 * <agent>", as a T3 thread draws a message from another thread), or the answer carried back to the
 * agent that asked (`reply_from`, a small callout naming who replied).
 */
export const AvalonMessageRelay = Schema.Struct({
  kind: Schema.Literals(["sent_by", "reply_from"]),
  agentId: AvalonAgentId,
  /**
   * A person's words an agent passed on to another person (`avalon_relay`): the agent's own message
   * in the receiver's chat, drawn as "Sent by <person>, via <agent>". Absent on agent-to-agent rows.
   */
  personId: Schema.optional(AvalonPersonId),
  /** Their name when it was passed on, so any reader can say whose words these are. */
  personName: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  /**
   * What the sending agent's turn had read from outside (a mail, a web page) before it sent this,
   * as a person reads it: the words follow that text, not only the asker's own. Absent otherwise.
   */
  afterReading: Schema.optional(Schema.String),
});
export type AvalonMessageRelay = typeof AvalonMessageRelay.Type;

/**
 * A person's own words Avalon posted again in another of their chats (`avalon_hand_off`): the agent
 * that passed them on, and the chat and message they were first written in. Never a person's send.
 */
export const AvalonMessageOrigin = Schema.Struct({
  agentId: AvalonAgentId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
});
export type AvalonMessageOrigin = typeof AvalonMessageOrigin.Type;

/**
 * A time the body names, such as when a held message arrives: `text` is how the body writes it,
 * on `zone`'s clock. A client puts the reader's own clock in its place (`avalonMessageBody`).
 */
export const AvalonMessageWhen = Schema.Struct({
  at: IsoDateTime,
  zone: TimeZone,
  text: TrimmedNonEmptyString,
  /** Whose clock `zone` is, when it is a person's: "Zoya Sheikh". */
  of: Schema.optional(TrimmedNonEmptyString),
});
export type AvalonMessageWhen = typeof AvalonMessageWhen.Type;

export const AVALON_TURN_CHANGES_SHOWN = 5;
/**
 * One record change an agent's wake-up made, as the reader may see it. `what` is Avalon's own short
 * phrase ("given to Finance"); `change` is what `avalon.lead.undoChange` takes with the org.
 */
export const AvalonTurnChange = Schema.Struct({
  key: AvalonRecordName,
  kind: AvalonRecordLinkKind,
  /** The Space it opens in, for a `record`. */
  space: Schema.optional(AvalonSpaceRefId),
  title: Schema.String,
  what: Schema.String,
  change: Schema.Struct({ agentId: AvalonAgentId, seq: PositiveInt }),
  // This reader may put it back now; false for a teammate, and once undone or changed since.
  undoable: Schema.Boolean,
  undone: Schema.Boolean,
});
export type AvalonTurnChange = typeof AvalonTurnChange.Type;
/** What one wake-up changed, oldest first: `count` of them this reader sees, `more` not listed. */
export const AvalonTurnChanges = Schema.Struct({
  count: NonNegativeInt,
  items: Schema.Array(AvalonTurnChange).check(Schema.isMaxLength(AVALON_TURN_CHANGES_SHOWN)),
  more: NonNegativeInt,
});
export type AvalonTurnChanges = typeof AvalonTurnChanges.Type;

export const AvalonAskId = AvalonTrimmedText.check(Schema.isMaxLength(80));
export type AvalonAskId = typeof AvalonAskId.Type;
/**
 * How an ask ended, on its line in the asking chat: never the answer. `at` is when, or for
 * `expired` the day it waited until.
 */
export const AvalonAskRefEnded = Schema.Struct({
  ending: Schema.Literals(["answered", "withdrawn", "replaced", "expired", "moot"]),
  at: IsoDateTime,
  /**
   * On a `moot` ending: the person tapped, but what the card would do had changed since, so
   * nothing was done. Clients that don't read it show the moot.
   */
  stale: Schema.optionalKey(Schema.Literal(true)),
});
export type AvalonAskRefEnded = typeof AvalonAskRefEnded.Type;
/**
 * What an owner card from another chat asks, so the asking chat's line says it in the reader's
 * language: a payment, an email, a calendar change, a delete, an access change, or an action.
 * Absent from older hosts, which say it in `body` only.
 */
export const AvalonAskRefAsked = Schema.Struct({
  agent: AvalonTrimmedText.check(Schema.isMaxLength(200)),
  what: Schema.Literals(["payment", "email", "calendar", "delete", "access", "action"]),
});
export type AvalonAskRefAsked = typeof AvalonAskRefAsked.Type;

export const AvalonMessage = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  seq: PositiveInt,
  changeSeq: Schema.optional(NonNegativeInt),
  // Groups separate reply and card rows in the feed without moving their stored seqs.
  sourceWakeupId: Schema.optionalKey(AvalonWakeupId),
  clientMessageId: Schema.optional(TrimmedNonEmptyString),
  author: AvalonAuthor,
  authorRole: AvalonRole,
  kind: AvalonMessageKind,
  body: AvalonText,
  // Absent on a message without files, so those stay the size they were.
  attachments: Schema.optional(Schema.Array(AvalonAttachment)),
  // Absent on a message that points at nothing.
  refs: Schema.optional(Schema.Array(AvalonMessageRef)),
  // What this reader may open from the text; absent when it names nothing they can.
  links: Schema.optional(Schema.Array(AvalonMessageLink)),
  // Files the sender mentioned, by id only; absent on a message that mentions none.
  fileRefs: Schema.optional(Schema.Array(AvalonMessageFileRef)),
  // Each of `fileRefs` as this reader may see it, worked out by the host; absent with none.
  files: Schema.optional(Schema.Array(AvalonMessageFileChip)),
  embeds: Schema.optional(
    Schema.Array(AvalonEmbed).check(Schema.isMaxLength(AVALON_MESSAGE_FIGURES_MAX)),
  ),
  // An agent's interactive figures (`avalon_ui`), by reference only; absent on everything else.
  ui: Schema.optional(Schema.Array(AvalonUiRef).check(Schema.isMaxLength(AVALON_MESSAGE_UI_MAX))),
  // An agent's progress update during a turn whose reply still comes; absent on everything else.
  progress: Schema.optional(Schema.Literal(true)),
  // A plain avalon_ask card in its own turn's chat, not a confirmation.
  ordinaryTurnAsk: Schema.optional(Schema.Boolean),
  /** A pointer for the asked person; the group's message contains no private card content. */
  askRef: Schema.optionalKey(
    Schema.Union([
      Schema.Struct({
        askId: AvalonAskId,
        personId: AvalonPersonId,
        ownerLevel: Schema.Literal(true),
        ended: Schema.optionalKey(AvalonAskRefEnded),
        asked: Schema.optionalKey(AvalonAskRefAsked),
      }),
      Schema.Struct({
        askId: AvalonAskId,
        personId: AvalonPersonId,
        ended: Schema.optionalKey(AvalonAskRefEnded),
      }),
    ]),
  ),
  intent: Schema.NullOr(AvalonAgentIntent),
  mentions: Schema.Array(AvalonMemberId),
  replyTo: Schema.NullOr(AvalonMessageId),
  widgetId: Schema.NullOr(AvalonWidgetId),
  floorRunId: Schema.NullOr(TrimmedNonEmptyString),
  status: AvalonMessageStatus,
  sentBy: Schema.NullOr(AvalonPersonId),
  createdAt: IsoDateTime,
  editedAt: Schema.NullOr(IsoDateTime),
  deletedAt: Schema.optional(IsoDateTime),
  // Absent on a message no agent sent across.
  relay: Schema.optional(AvalonMessageRelay),
  // Absent on everything but a person's words Avalon passed on for them.
  origin: Schema.optional(AvalonMessageOrigin),
  // Absent on a message that names no time.
  when: Schema.optional(AvalonMessageWhen),
  // An agent's reply from a wake-up, for each reader; absent on every other message.
  turnChanges: Schema.optional(AvalonTurnChanges),
  // Absent on every message its agent didn't take back.
  withdrawn: Schema.optional(AvalonMessageWithdrawn),
  /**
   * What the agent's turn had read from outside (a mail, a web page) when it put new words in this
   * message's place (`message_replace`), as the chat's people may see it, like `relay.afterReading`.
   * Absent otherwise, and from older hosts.
   */
  afterReading: Schema.optional(Schema.String),
  /** A question this message asked that nobody answered by its day; nothing more was done about it. Absent from older hosts. */
  lapsedQuestion: Schema.optional(Schema.Struct({ question: Schema.String, at: IsoDateTime })),
  /** Avalon's line that this person now manages the group, said in the reader's language from it. Absent from older hosts. */
  groupManager: Schema.optional(Schema.Struct({ name: Schema.String })),
  /**
   * Sent through a person's coding agent key (`tasksKey/chat.ts`): the key's label, drawn as
   * `<label> via <personName>`. Absent on messages typed directly by a person or from older hosts.
   */
  viaCodingAgent: Schema.optional(
    Schema.Struct({
      label: AvalonTrimmedText.check(Schema.isMaxLength(80)),
    }),
  ),
  // Outside pictures, video, audio, and link site icons in this message, decided by the server for
  // this viewer; absent when the message has none or on older hosts.
  outsideMedia: Schema.optional(Schema.Array(AvalonOutsideMediaItem)),
});
export type AvalonMessage = typeof AvalonMessage.Type;

export const AvalonWidgetClass = Schema.Literals(["native", "generated", "live"]);
export type AvalonWidgetClass = typeof AvalonWidgetClass.Type;
export const AvalonNativeCardType = Schema.Literals([
  "approval",
  "decision",
  "task",
  "deferral",
  "poll",
  "checklist",
  "form",
  "date",
  "choice",
  "mail_rule",
]);
export type AvalonNativeCardType = typeof AvalonNativeCardType.Type;

/** The one reaction set: what a person's menu offers and what a lead may react with. */
export const AVALON_REACTION_EMOJI = [
  "👍",
  "✅",
  "👎",
  "❌",
  "❤️",
  "👀",
  "😂",
  "🎉",
  "😮",
  "🔥",
  "🙏",
  "😢",
  "💯",
] as const;
export const AvalonReactionEmoji = Schema.Literals(AVALON_REACTION_EMOJI);
export type AvalonReactionEmoji = typeof AvalonReactionEmoji.Type;
export const AVALON_YES_REACTIONS = [
  "👍",
  "✅",
] as const satisfies ReadonlyArray<AvalonReactionEmoji>;
export const AVALON_NO_REACTIONS = [
  "👎",
  "❌",
] as const satisfies ReadonlyArray<AvalonReactionEmoji>;

export const AvalonReaction = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  memberId: AvalonMemberId,
  emoji: AvalonReactionEmoji,
  createdAt: IsoDateTime,
  // Set when the member withdrew it; stream consumers drop the reaction.
  removedAt: Schema.NullOr(IsoDateTime),
});
export type AvalonReaction = typeof AvalonReaction.Type;

export const AvalonChoiceOption = Schema.Struct({
  optionId: AvalonTrimmedText.check(Schema.isMaxLength(40)),
  label: AvalonTrimmedText.check(Schema.isMaxLength(80)),
  // Marks a yes/no question's two answers; clients say a plain no as "No".
  kind: Schema.optional(Schema.Literals(["yes", "no"])),
  /**
   * A refusal that is more than a plain no to this one question, so it always reads as written:
   * the agent's own words, which are its answer, or one that lasts ("Not a billing sender").
   */
  refusal: Schema.optionalKey(Schema.Literals(["own_words", "lasting"])),
  /** Set by the server when a tap on this option runs a fixed action: what it does, in its words. */
  action: Schema.optionalKey(
    Schema.Struct({
      line: AvalonText.check(Schema.isMaxLength(200)),
      /** It stops a working agent: only someone who may stop agents in the chat can use it. */
      stopsAgent: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
});
export type AvalonChoiceOption = typeof AvalonChoiceOption.Type;
/**
 * What the server adds to a choice card's `detail` for options that run an action, so a client
 * that doesn't know `action` still shows each line; one that does shows them under the options.
 */
export const avalonChoiceActionNote = (options: ReadonlyArray<AvalonChoiceOption>) => {
  const lines = options.flatMap((option) =>
    option.action === undefined ? [] : [`${option.label}: ${option.action.line}`],
  );
  return lines.length === 0 ? "" : lines.join("\n");
};
/** A `choice` card's buttons post `actionId: "choose"` with the option id as `value`. */
export const AVALON_CHOICE_CARD_ACTION = "choose";
/** Reverses the settled action named by a choice card's outcome. */
export const AVALON_CHOICE_UNDO_ACTION = "undo";
/**
 * Closes an open choice card without choosing, for the person it asks; posts nothing in the chat.
 * A Confirm card for something leaving the company (`send`) is never dismissed.
 */
export const AVALON_CHOICE_DISMISS_ACTION = "dismiss";
/** The dismisser's Undo: the card opens again as it was while nothing else closed its question. */
export const AVALON_CHOICE_UNDISMISS_ACTION = "undismiss";
/**
 * An unanswered choice card stops taking taps this long after it was posted (its revision-1
 * `updatedAt`): the same day-long window after which Avalon stops waking a lead for old messages.
 */
export const AVALON_CHOICE_CARD_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * What an "Ask me" call to a connection would send, in full, as the owner's Confirm will send
 * it. `outcome` is set by the server after the tap: sending, then sent or failed with a reason.
 */
/** One try at a mail: the ask that sent it, and when it ended. */
export const AvalonSendTry = Schema.Struct({
  tryId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  at: IsoDateTime,
  seenInSentAt: Schema.optional(IsoDateTime),
  /** That try's own subject and who it went to: it may differ from this card's. */
  subject: Schema.optionalKey(AvalonText),
  to: Schema.optionalKey(Schema.Array(AvalonText)),
  /** That try went through a draft that may still be in the mailbox's Drafts if it didn't go. */
  draftLeft: Schema.optionalKey(Schema.Literal(true)),
});
export type AvalonSendTry = typeof AvalonSendTry.Type;
/**
 * Where a confirmed held call's answer went when not to the card's own chat (`elsewhere`: the
 * confirmer's own chat with the agent), or why its confirmer didn't get it. Clients word it.
 */
export const AvalonSendAnswer = Schema.Struct({
  status: Schema.Literals([
    "elsewhere",
    "demoted",
    "retired",
    "archived",
    "person_left",
    "agent_left",
    "other_reader",
    "not_delivered",
  ]),
  personId: AvalonPersonId,
  name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
  agentId: AvalonAgentId,
  agent: AvalonTrimmedText.check(Schema.isMaxLength(200)),
});
export type AvalonSendAnswer = typeof AvalonSendAnswer.Type;
export const AvalonSendCard = Schema.Struct({
  service: AvalonTrimmedText.check(Schema.isMaxLength(80)),
  action: Schema.Literals(["email", "reply", "event", "call"]),
  /** Deletion uses the plain call presentation on older clients, not the event-save wording. */
  calendarDelete: Schema.optionalKey(Schema.Literal(true)),
  /** The address it goes from; on cards from before accounts, the signed-in account. */
  from: Schema.NullOr(AvalonText.check(Schema.isMaxLength(320))),
  /** The From name shown beside the address, such as "Ana Rao". */
  fromName: Schema.optionalKey(Schema.NullOr(AvalonText.check(Schema.isMaxLength(200)))),
  /** The connected account it goes from, or whose calendar an event is on. */
  account: Schema.optionalKey(Schema.NullOr(AvalonText.check(Schema.isMaxLength(320)))),
  /** What the owner may switch From to before Confirm; `id` is what the switch names. */
  fromChoices: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: AvalonTrimmedText.check(Schema.isMaxLength(400)),
        account: AvalonText.check(Schema.isMaxLength(320)),
        address: AvalonText.check(Schema.isMaxLength(320)),
        name: Schema.NullOr(AvalonText.check(Schema.isMaxLength(200))),
      }),
    ).check(Schema.isMaxLength(30)),
  ),
  /** A reply's thread as it stands: so the owner sees it is the right one. */
  thread: Schema.optionalKey(
    Schema.Struct({
      subject: AvalonText.check(Schema.isMaxLength(400)),
      replyingTo: AvalonText.check(Schema.isMaxLength(400)),
      date: Schema.NullOr(AvalonText.check(Schema.isMaxLength(100))),
      lines: AvalonText.check(Schema.isMaxLength(600)),
    }),
  ),
  /** The earlier message quoted under the body, as Gmail quotes it; sent after the body. */
  quoted: Schema.optionalKey(Schema.NullOr(AvalonText.check(Schema.isMaxLength(6_000)))),
  // No count or length here: a mail is as long and as widely sent as its provider takes.
  to: Schema.Array(AvalonText.check(Schema.isMaxLength(320))),
  cc: Schema.Array(AvalonText.check(Schema.isMaxLength(320))),
  /** The subject, or an event's title, or the tool for a plain call. */
  subject: AvalonText,
  /** The whole body, an event's time and notes, or a call's arguments. */
  body: AvalonText,
  attachments: Schema.Array(
    Schema.Struct({
      name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
      /** "Invoice INV/26-27/004 · ₹1,18,000.00", read by the server from the record. */
      label: Schema.NullOr(AvalonText.check(Schema.isMaxLength(200))),
      bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      /** What it holds, so a client opens the very file that goes. Absent on older cards. */
      sha256: Schema.optionalKey(Schema.String),
      /** An invoice's, drawn while the company had no bank account or UPI id to be paid to. */
      bankMissing: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
  outcome: Schema.NullOr(
    Schema.Struct({
      state: Schema.Literals(["sending", "sent", "failed"]),
      reason: Schema.NullOr(AvalonText.check(Schema.isMaxLength(500))),
      at: IsoDateTime,
      /** On a held call that answered: where its answer went, or why its confirmer got none. */
      answer: Schema.optionalKey(AvalonSendAnswer),
    }),
  ),
  /**
   * Set on an unanswered mail card while an earlier try at the same mail may already have gone
   * (which try, and when it ended). Its Confirm then carries that try as `checkedSent`; the host
   * refuses one without.
   */
  mayHaveGone: Schema.optionalKey(AvalonSendTry),
  /** A call's tool as its maker describes it: the description's first sentence, if it has one. */
  // Cut to 200 characters by the host; 400 leaves room for characters that take two code units.
  does: Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(400))),
  /**
   * On a card a teammate's ask is held on: who asked, and why it waits for an owner or co-owner
   * (it may send money or mail, delete for good, change access, or isn't judged yet).
   */
  askedBy: Schema.optionalKey(
    Schema.Struct({
      name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
      why: Schema.Literals(["money", "mail", "delete", "access", "unjudged", "other"]),
    }),
  ),
  /** Set while the words shown are a person's saved edit, not the agent's draft: who, by name. */
  edited: Schema.optionalKey(
    Schema.Struct({
      personId: AvalonPersonId,
      name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
    }),
  ),
});
export type AvalonSendCard = typeof AvalonSendCard.Type;
export const AvalonChoiceCardState = Schema.Struct({
  question: AvalonTrimmedText,
  detail: Schema.NullOr(AvalonText),
  /** Decode separately with decodeAvalonAskBlocks; keep question, detail and options for older clients. */
  blocks: Schema.optionalKey(Schema.Unknown),
  /** The ask this card represents; absent on legacy cards. */
  askId: Schema.optionalKey(AvalonAskId),
  addressedTo: Schema.optionalKey(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("person"), personId: AvalonPersonId }),
      Schema.Struct({ kind: Schema.Literal("owner_level") }),
    ]),
  ),
  /**
   * Asked for someone else: who asks, and through which agent, as the card's first line, above
   * the question. `detail` opens with the same line for older clients.
   */
  askedBy: Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(500))),
  /**
   * What holds only until someone answers, such as "Until someone chooses, …": shown while the
   * card is open, never once it is settled. `detail` opens with it for older clients.
   */
  whileOpen: Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(600))),
  /**
   * A teammate's draft sent up for approval, as written (markdown): shown rendered, as a doc is.
   * `detail` carries the same words for older clients.
   */
  draft: Schema.optionalKey(AvalonText.check(Schema.isMaxLength(2000))),
  /**
   * Set when `draft` is only the opening of a longer one: the doc and the version that went up,
   * which is the one an Approve approves. `detail` says so for older clients.
   */
  draftDoc: Schema.optionalKey(
    Schema.Struct({ recordId: AvalonTrimmedText, key: AvalonRefKey, version: PositiveInt }),
  ),
  /** On a card that asks to publish a Space: its draft, which opens to be looked round first. */
  spaceDraft: Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(200))),
  // As many options as the asker gives: an agent's avalon_ask or one of Avalon's own cards, such as a statement's currency.
  /** For one-button asks, include that button plus the ask's other option or "Reply in words". */
  options: Schema.Array(AvalonChoiceOption).check(Schema.isMinLength(2)),
  /** A picture of what is asked about, such as a new logo: a file in this card's chat. */
  image: Schema.optionalKey(
    Schema.Struct({
      attachmentId: AvalonTrimmedText,
      mimeType: AvalonTrimmedText.check(Schema.isMaxLength(100)),
    }),
  ),
  /** Set on a card that asks to send something out of the company: exactly what goes. */
  send: Schema.optionalKey(AvalonSendCard),
  /** Set when a newer card for the same thing closed this one. */
  replaced: Schema.optionalKey(Schema.Literal(true)),
  /** On a replaced card: the newer one, and once that was answered, who chose what on it. */
  replacedBy: Schema.optionalKey(
    Schema.Struct({
      widgetId: AvalonWidgetId,
      decided: Schema.optionalKey(
        Schema.Struct({
          name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
          label: AvalonTrimmedText.check(Schema.isMaxLength(80)),
        }),
      ),
    }),
  ),
  /**
   * On an ask answered outside the chat it was asked from: who is told of the answer, by name
   * (that chat, or its agent when the chat is someone's own). Never the answer itself.
   */
  toldTo: Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(200))),
  /** What the person wrote: their words (on the card or in chat), else the values they filled in. */
  answerWords: Schema.optionalKey(AvalonText),
  /** Who settled the card, by name at the time; set by the host beside `answer`. */
  decidedBy: Schema.optionalKey(
    Schema.Struct({
      personId: AvalonPersonId,
      name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
      codingAgent: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
  /** An agent's open question: it takes taps until the question closes, not for a day. */
  untilAnswered: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Set while the person it asked dismissed it without choosing: by whom, by name then, and when.
   * The card is closed; its Undo (`AVALON_CHOICE_UNDISMISS_ACTION`) opens it again as it was.
   */
  dismissed: Schema.optionalKey(
    Schema.Struct({
      personId: AvalonPersonId,
      name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
      codingAgent: Schema.optionalKey(Schema.Literal(true)),
      at: IsoDateTime,
    }),
  ),
  /**
   * What the answer did, in the owner's words, set by the server on a card Avalon asked itself: a
   * past-tense title ("Money recorded") and what happened ("Receipt RCT/26-27/001 for ₹25,000…").
   */
  outcome: Schema.optionalKey(
    Schema.Struct({
      title: AvalonTrimmedText.check(Schema.isMaxLength(120)),
      text: AvalonText.check(Schema.isMaxLength(600)),
      /** Where what the tap made lives, for the card to open: a list, in its place. */
      open: Schema.optionalKey(
        Schema.Struct({
          place: Schema.Literals(["money", "clients", "docs"]),
          list: AvalonTrimmedText.check(Schema.isMaxLength(40)),
          /** Money's Subscriptions, which shows this list. */
          subscriptions: Schema.optionalKey(Schema.Literal(true)),
        }),
      ),
      /** The Space the tap put live, for the card to open. */
      space: Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(200))),
      /** Spaces the tap put live with nobody but owners in them: whoever tapped is asked who gets them. */
      unheld: Schema.optionalKey(
        Schema.Array(AvalonTrimmedText.check(Schema.isMaxLength(200))).check(
          Schema.isMaxLength(50),
        ),
      ),
      /** The tap was refused and did nothing, as the text says: nobody chose anything. */
      refused: Schema.optionalKey(Schema.Literal(true)),
      /** The outcome is all the settled card says: its detail is cleared. */
      alone: Schema.optionalKey(Schema.Literal(true)),
      /** A settled action the original tapper or an owner can reverse from the card. */
      undo: Schema.optionalKey(
        Schema.Struct({
          actionId: Schema.Literal(AVALON_CHOICE_UNDO_ACTION),
          label: AvalonTrimmedText.check(Schema.isMaxLength(80)),
          line: AvalonText.check(Schema.isMaxLength(200)),
        }),
      ),
      /** Files the tap changed, as one batch: what `avalon.files.undo` takes, with this card's id. */
      files: Schema.optionalKey(
        Schema.Struct({ batchId: AvalonTrimmedText.check(Schema.isMaxLength(200)) }),
      ),
      /** Set when a person undid what the tap, or a default, did: who, by name then, and when. */
      undone: Schema.optionalKey(
        Schema.Struct({
          personId: AvalonPersonId,
          name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
          at: IsoDateTime,
        }),
      ),
      /**
       * Set when the question lapsed with nobody answering: who was asked, by name then, and
       * when. `text` says the same for older clients.
       */
      lapsed: Schema.optionalKey(
        Schema.Struct({
          personId: AvalonPersonId,
          name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
          at: IsoDateTime,
        }),
      ),
    }),
  ),
  // The first answer settles the card.
  answer: Schema.NullOr(
    Schema.Struct({
      optionId: AvalonTrimmedText,
      personId: AvalonPersonId,
      via: Schema.Literals(["tap", "reaction"]),
      emoji: Schema.NullOr(AvalonReactionEmoji),
      answeredAt: IsoDateTime,
    }),
  ),
});
export type AvalonChoiceCardState = typeof AvalonChoiceCardState.Type;
export type AvalonChoiceOutcome = NonNullable<AvalonChoiceCardState["outcome"]>;

/** The line under a long draft's opening on its Approve card (`AvalonChoiceCardState.draftDoc`). */
export const avalonApproveOpeningNote = (key: string) =>
  `This is only the opening. Open ${key} to read the whole draft before you approve.`;

export const AvalonPresenceState = Schema.Literals([
  // Older servers only; clients show no line for it.
  "seen",
  "starting",
  "thinking",
  "working",
  "writing",
  "stalled",
  "paused",
  "deferred",
]);
export type AvalonPresenceState = typeof AvalonPresenceState.Type;
/**
 * One agent's live status line in a chat. Never persisted. Clients render it statically and
 * keep their own elapsed timer from `startedAt` (wake-up start) and `since` (state start; for
 * `stalled`, the last output).
 */
export const AvalonPresence = Schema.Struct({
  agentId: AvalonAgentId,
  wakeupId: Schema.NullOr(AvalonWakeupId),
  startedByPersonId: Schema.optionalKey(AvalonPersonId),
  state: AvalonPresenceState,
  // What the agent is doing, from the server's fixed table ("Reading memory", "Setting a
  // reminder") or a refusal ("Couldn't post: limit"); never model or user text. At most 60.
  label: Schema.NullOr(AvalonText.check(Schema.isMaxLength(60))),
  startedAt: IsoDateTime,
  since: IsoDateTime,
});
export type AvalonPresence = typeof AvalonPresence.Type;
const AvalonActiveWakeup = Schema.Struct({ agentId: AvalonAgentId, wakeupId: AvalonWakeupId });
export const avalonHasActiveWakeup = (
  line: AvalonPresence,
): line is AvalonPresence & typeof AvalonActiveWakeup.Type =>
  line.wakeupId !== null && line.state !== "seen" && line.state !== "deferred";

/** An agent reply still streaming. `text` in a backlog is the whole draft so far. */
export const AvalonDraft = Schema.Struct({
  draftId: TrimmedNonEmptyString,
  agentId: AvalonAgentId,
  sourceWakeupId: Schema.optionalKey(AvalonWakeupId),
  text: AvalonText,
});
export type AvalonDraft = typeof AvalonDraft.Type;

export const AvalonWidget = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  widgetId: AvalonWidgetId,
  messageId: AvalonMessageId,
  widgetClass: AvalonWidgetClass,
  type: AvalonTrimmedText,
  revision: PositiveInt,
  state: Schema.Unknown,
  source: Schema.NullOr(Schema.Struct({ threadId: ThreadId, itemId: TurnItemId })),
  feed: Schema.NullOr(Schema.Struct({ kind: AvalonTrimmedText, key: AvalonTrimmedText })),
  awaiting: Schema.Array(AvalonPersonId),
  pinnedAt: Schema.NullOr(IsoDateTime),
  closedAt: Schema.NullOr(IsoDateTime),
  updatedAt: IsoDateTime,
});
export type AvalonWidget = typeof AvalonWidget.Type;

/** A failed task's cause the server can tell from its provider's failure. */
export const AvalonTaskFailure = Schema.Literals([
  "model_not_offered",
  "signed_out",
  "unreachable",
  "usage_limit",
]);
export type AvalonTaskFailure = typeof AvalonTaskFailure.Type;

/** A task card's brief is cut to this, so it can't swell every chat read that carries the card. */
export const AVALON_TASK_BRIEF_MAX = 2_000;

export const AVALON_TASK_PROGRESS_MAX = 200;
export const AVALON_TASK_STEER_MAX = 2000;

export const AvalonTaskCardState = Schema.Struct({
  workKey: Schema.optional(AvalonRecordName),
  workRecordId: Schema.optional(TrimmedNonEmptyString),
  progress: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(AVALON_TASK_PROGRESS_MAX))),
  taskId: NodeId,
  environmentId: EnvironmentId,
  threadId: Schema.NullOr(ThreadId),
  remoteEnvironmentId: Schema.NullOr(EnvironmentId),
  title: AvalonTrimmedText,
  model: Schema.NullOr(AvalonText),
  /** What the agent handed the task, so the person sees everything it carried; absent from older cards. */
  brief: Schema.optional(AvalonText.check(Schema.isMaxLength(AVALON_TASK_BRIEF_MAX))),
  status: Schema.Literals([
    "working",
    "waiting",
    "needs_decision",
    "blocked",
    "done",
    "failed",
    "cancelled",
  ]),
  pullRequests: Schema.Array(Schema.Struct({ url: Schema.String, number: Schema.Int })),
  lastError: Schema.NullOr(AvalonText),
  /** Why a failed task stopped, where the server can tell; null when it can't, absent from older servers. */
  failure: Schema.optional(Schema.NullOr(AvalonTaskFailure)),
  /** The docs a document job filed; the card opens them once it is done. */
  documents: Schema.optional(
    Schema.Array(
      Schema.Struct({
        recordId: TrimmedNonEmptyString,
        key: TrimmedNonEmptyString,
        title: AvalonTrimmedText,
      }),
    ),
  ),
  updatedAt: IsoDateTime,
});
export type AvalonTaskCardState = typeof AvalonTaskCardState.Type;

export const avalonTaskCardActive = (status: AvalonTaskCardState["status"]) =>
  status === "working" || status === "waiting" || status === "needs_decision";

export const AvalonTaskCardCancelInput = Schema.Struct({ widgetId: AvalonWidgetId });
export type AvalonTaskCardCancelInput = typeof AvalonTaskCardCancelInput.Type;
export const AvalonTaskCardSteerInput = Schema.Struct({
  widgetId: AvalonWidgetId,
  text: AvalonTrimmedText.check(Schema.isMaxLength(AVALON_TASK_STEER_MAX)),
});
export type AvalonTaskCardSteerInput = typeof AvalonTaskCardSteerInput.Type;

export const AvalonWaitingReason = Schema.Literals([
  "approval",
  "decision",
  "question",
  "suggestion",
  "mention",
]);
export type AvalonWaitingReason = typeof AvalonWaitingReason.Type;
/** An agent's open question waiting on a card: what it does, and on which day, unless answered. */
export const AvalonWaitingAsk = Schema.Struct({
  agent: AvalonTrimmedText.check(Schema.isMaxLength(80)),
  /** The option it takes on `by`; null when nothing is safe to do without the person. */
  default: Schema.NullOr(AvalonTrimmedText.check(Schema.isMaxLength(80))),
  by: IsoDateTime,
  revision: Schema.Int,
  options: Schema.Array(
    Schema.Struct({
      optionId: AvalonTrimmedText.check(Schema.isMaxLength(40)),
      label: AvalonTrimmedText.check(Schema.isMaxLength(80)),
    }),
  ),
});
export type AvalonWaitingAsk = typeof AvalonWaitingAsk.Type;
export const AvalonWaitingItem = Schema.Struct({
  waitingId: AvalonWaitingId,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  chatId: AvalonChatId,
  messageId: Schema.NullOr(AvalonMessageId),
  widgetId: Schema.NullOr(AvalonWidgetId),
  reason: AvalonWaitingReason,
  createdAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
  resolution: Schema.NullOr(AvalonTrimmedText),
  /** The card's question, when a card waits; absent from servers without it. */
  question: Schema.optional(Schema.NullOr(AvalonTrimmedText)),
  /** Set while an agent's question on that card is open; absent from servers without it. */
  ask: Schema.optional(AvalonWaitingAsk),
  /** One-ask rows still use the "question" reason. */
  askId: Schema.optional(AvalonAskId),
  status: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(200))),
  /** The agent and source wake-up, only for an ordinary question card raised in its own turn. */
  ordinaryTurnAsk: Schema.optional(AvalonActiveWakeup),
  /** What the waiting card is, when more than a question: a mail ready to send, a draft sent up. */
  card: Schema.optional(Schema.Literals(["mail", "draft"])),
  /** The first lines of what the card asks about, such as a draft or a doc; absent without one. */
  excerpt: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(300))),
  /**
   * Set when this waits for someone else, not the viewer: whom, by name. Sent only to a client
   * that asks for it; the viewer may look but not answer, and the host refuses any answer.
   */
  waitsFor: Schema.optional(
    Schema.Struct({
      personId: AvalonPersonId,
      name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
    }),
  ),
});
export type AvalonWaitingItem = typeof AvalonWaitingItem.Type;
/** A person's own morning message, written by the host itself (`personMorning.ts`): drawn as a message, not a notice. */
export const avalonIsMorningNote = (messageId: string) =>
  messageId.startsWith(STORED_ID.holderDash);
/** The host's notices of a task or project that came to someone or changed (`assignNotices.ts`). */
export const avalonIsMoveNotice = (messageId: string) =>
  messageId.startsWith(STORED_ID.assignDash) || messageId.startsWith(STORED_ID.taskMoveDash);
/** Such a notice as people read it: each entry by its name. Its key stays in the body to open it by. */
export const avalonNoticeWords = (messageId: string, body: string) =>
  avalonIsMoveNotice(messageId) ? body.replace(/^(.*?)\b[A-Z]{1,4}-\d{1,6} (?=\S)/gm, "$1") : body;
/** A structured message's line for a chat row, sent with `acceptPreview` instead of its whole body. */
export const AvalonChatPreview = Schema.Struct({
  /** `avalonPageGist` of the whole body. */
  gist: AvalonText,
  /** Always false and read by nobody: installed apps refuse a preview without it. */
  brief: Schema.Boolean,
});
export type AvalonChatPreview = typeof AvalonChatPreview.Type;
const AvalonInboxLine = Schema.Struct({
  text: AvalonText,
  personId: Schema.optional(AvalonPersonId),
  agentId: Schema.optional(AvalonAgentId),
});

export const AvalonChatSummary = Schema.Struct({
  ...AvalonChat.fields,
  // A direct chat's two members. A group's row carries only the viewer's own, with `leftAt` set
  // once they are no longer in it; `avalon.chat.members` lists the rest.
  members: Schema.Array(AvalonChatMember),
  lastMessage: Schema.NullOr(AvalonMessage),
  /** A lightweight inbox row carries the rendered line in place of a history message. */
  lastLine: Schema.optional(AvalonInboxLine),
  /**
   * With `acceptPreview`, when `lastMessage` is structured: its line, and that message then comes with
   * the gist (or a short prefix) as its body, without embeds or turn changes. Absent otherwise.
   */
  lastPreview: Schema.optional(AvalonChatPreview),
  // In a group, the person who wrote `lastMessage`, when it wasn't the viewer.
  lastAuthorName: Schema.optional(AvalonTrimmedText),
  unread: NonNegativeInt,
  /** An agent in the chat is on a live wake-up. Absent from servers without it. */
  working: Schema.optional(Schema.Boolean),
  /**
   * When a stalled agent run in the chat last gave a sign of life; absent while moving or from
   * older hosts.
   */
  stalledSince: Schema.optional(IsoDateTime),
  /** Active wakes in this chat; absent when none are known or from older hosts. */
  activeWakeups: Schema.optional(Schema.Array(AvalonActiveWakeup)),
  /**
   * A group's picture: up to three of its members, the others before the viewer, and how many it
   * has in all. Absent from direct chats and from older hosts.
   */
  faces: Schema.optional(
    Schema.Struct({
      shown: Schema.Array(AvalonPrincipal).check(Schema.isMaxLength(3)),
      count: NonNegativeInt,
    }),
  ),
});
export type AvalonChatSummary = typeof AvalonChatSummary.Type;

const AvalonInboxCursor = Schema.String.check(Schema.isMaxLength(64));

/**
 * Row slot 8, who wrote the last message when it was not the viewer: another person as
 * `[personId, name]`, an agent by id, or `0` for the group's own `agentId` (saves repeating it).
 * Absent or `null`: the viewer wrote it.
 */
const AvalonInboxGroupAuthor = Schema.Union([
  Schema.Tuple([AvalonPersonId, Schema.NullOr(AvalonTrimmedText)]),
  AvalonAgentId,
  Schema.Literal(0),
]);

// General groups and (with acceptCompact) direct, agent-authored and preview-shortened rows share
// these fields across the first inbox response.
export const AvalonInboxGroup = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  role: AvalonRole,
  kind: Schema.Literals(["team_group", "project_group", "direct"]),
  /** Shared counterpart agent for `direct` rows, or shared agent author. Absent on legacy groups. */
  agentId: Schema.optional(AvalonAgentId),
  /** Shared counterpart role for `direct` rows when not `"member"`. */
  agentRole: Schema.optional(AvalonRole),
  /** Shared lead agent for groups with a lead. Absent when null or on legacy groups. */
  leadAgentId: Schema.optional(AvalonAgentId),
  since: Schema.Int,
  /**
   * One chat per row. Trailing slots are left off when empty, so a later slot that is present
   * writes `null` in the earlier ones (a row with slot 10 always has 8 and 9).
   */
  rows: Schema.Array(
    Schema.Tuple([
      AvalonChatId, // 0 chatId
      AvalonMemberId, // 1 the viewer's memberId
      Schema.NullOr(AvalonTrimmedText), // 2 title; null only for direct chats
      Schema.Int, // 3 creation time, relative to since (also when members joined)
      Schema.Int, // 4 last message time, relative to since
      NonNegativeInt, // 5 last seq
      NonNegativeInt, // 6 unread
      AvalonText, // 7 the line shown in the list; with slot 10, lastPreview.gist as written
      Schema.optionalKey(Schema.NullOr(AvalonInboxGroupAuthor)), // 8 last author, see above
      Schema.optionalKey(Schema.NullOr(AvalonMemberId)), // 9 direct chats: the agent's memberId
      Schema.optionalKey(Schema.Boolean), // 10 false; present iff the row has lastPreview
    ]),
  ),
  /** The members drawn in these rows' pictures, each once. Absent from older hosts. */
  principals: Schema.optional(Schema.Array(AvalonPrincipal)),
  /** Per row, in order: `[member count, ...indexes into principals]`, or `[]` without a picture. */
  faces: Schema.optional(Schema.Array(Schema.Array(NonNegativeInt))),
});
export type AvalonInboxGroup = typeof AvalonInboxGroup.Type;

/** A compact row's `AvalonChatSummary.faces`, or undefined when it has none or refers past the table. */
export const avalonInboxGroupFaces = (
  { principals, faces }: Pick<AvalonInboxGroup, "principals" | "faces">,
  row: number,
): AvalonChatSummary["faces"] => {
  const [count, ...indexes] = faces?.[row] ?? [];
  const shown = indexes.flatMap((index) => principals?.[index] ?? []);
  return count === undefined || shown.length !== indexes.length || shown.length > 3
    ? undefined
    : { shown, count };
};

export const AvalonChatListEvent = Schema.Union([
  Schema.TaggedStruct("snapshot", {
    chats: Schema.Array(AvalonChatSummary),
    waiting: Schema.Array(AvalonWaitingItem),
    groups: Schema.optional(Schema.Array(AvalonInboxGroup)),
    cursor: Schema.NullOr(AvalonInboxCursor),
  }),
  Schema.TaggedStruct("resumed", {
    chats: Schema.Array(AvalonChatSummary),
    waiting: Schema.Array(AvalonWaitingItem),
    removedWaiting: Schema.Array(AvalonWaitingId),
    groups: Schema.optional(Schema.Array(AvalonInboxGroup)),
    cursor: AvalonInboxCursor,
  }),
  Schema.TaggedStruct("chat", {
    chat: AvalonChatSummary,
    cursor: Schema.NullOr(AvalonInboxCursor),
  }),
  Schema.TaggedStruct("waiting", {
    item: AvalonWaitingItem,
    cursor: Schema.NullOr(AvalonInboxCursor),
  }),
]);
export type AvalonChatListEvent = typeof AvalonChatListEvent.Type;

export const AvalonChatReadMark = Schema.Struct({
  memberId: AvalonMemberId,
  seq: NonNegativeInt,
});
export type AvalonChatReadMark = typeof AvalonChatReadMark.Type;

export const AvalonChatTypingInput = Schema.Struct({
  chatId: AvalonChatId,
  /** Defaults to true; pass false on send or blur to clear. */
  typing: Schema.optional(Schema.Boolean),
});
export type AvalonChatTypingInput = typeof AvalonChatTypingInput.Type;

export const AvalonChatTypingResult = Schema.Struct({});
export type AvalonChatTypingResult = typeof AvalonChatTypingResult.Type;

export const AvalonChatStreamEvent = Schema.Union([
  Schema.TaggedStruct("backlog", {
    messages: Schema.Array(AvalonMessage),
    widgets: Schema.Array(AvalonWidget),
    lastSeq: NonNegativeInt,
    lastChangeSeq: Schema.optional(NonNegativeInt),
    // The chat's `lastSeq` when it was last cleared: no message is at or below it. Absent
    // when it never was.
    clearedSeq: Schema.optional(NonNegativeInt),
    // Live reactions on the backlog's messages; absent from servers without reactions.
    reactions: Schema.optional(Schema.Array(AvalonReaction)),
    presence: Schema.optional(Schema.Array(AvalonPresence)),
    drafts: Schema.optional(Schema.Array(AvalonDraft)),
    /**
     * On a stream's first backlog: the viewer's own read mark, which later `read` events for
     * their member move. Never another member's. Absent from servers without it.
     */
    readSeq: Schema.optional(NonNegativeInt),
    /** On a stream's first backlog: each person's read mark (people only). Absent from older hosts. */
    reads: Schema.optional(Schema.Array(AvalonChatReadMark)),
    /** On a stream's first backlog: changes when what this reader may open as a link may have changed, so a client drops its cached links for the chat. Absent from older hosts. */
    accessStamp: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
    /** The host's setting: a turn's progress updates leave the feed once its reply is posted. Absent from older hosts. */
    clearUpdates: Schema.optional(Schema.Boolean),
  }),
  Schema.TaggedStruct("reset", {
    readSeq: Schema.optional(NonNegativeInt),
    reads: Schema.optional(Schema.Array(AvalonChatReadMark)),
    reactions: Schema.optional(Schema.Array(AvalonReaction)),
    lastSeq: NonNegativeInt,
    lastChangeSeq: Schema.optional(NonNegativeInt),
    // The first event can be a reset instead of a backlog; history needs the same running lines.
    presence: Schema.optional(Schema.Array(AvalonPresence)),
    // The chat was cleared: nothing held from before is kept, drafts and reactions included.
    cleared: Schema.optional(Schema.Boolean),
    clearedSeq: Schema.optional(NonNegativeInt),
  }),
  Schema.TaggedStruct("message", { message: AvalonMessage }),
  Schema.TaggedStruct("widget", { widget: AvalonWidget }),
  Schema.TaggedStruct("member", { member: AvalonChatMember }),
  Schema.TaggedStruct("read", { memberId: AvalonMemberId, seq: NonNegativeInt }),
  // Batched live read marks for other people in the chat (at most one batch every 2 s per stream).
  Schema.TaggedStruct("reads", { marks: Schema.Array(AvalonChatReadMark) }),
  // Ephemeral typing indicator for another person in the chat; never persisted or pushed.
  Schema.TaggedStruct("typing", { memberId: AvalonMemberId, typing: Schema.Boolean }),
  // Appends `text` at `offset`. A client whose draft length isn't `offset` ignores the
  // deltas until `end`, the durable message, or the next backlog.
  Schema.TaggedStruct("draft", {
    ...AvalonDraft.fields,
    offset: NonNegativeInt,
    // On the last event: the message it became (sent before this event), or null when the
    // text was not posted. Drop the draft either way.
    end: Schema.optional(Schema.Struct({ messageId: Schema.NullOr(AvalonMessageId) })),
  }),
  // Sent on state change only; null clears the agent's line.
  Schema.TaggedStruct("presence", {
    agentId: AvalonAgentId,
    presence: Schema.NullOr(AvalonPresence),
  }),
  Schema.TaggedStruct("reaction", { reaction: AvalonReaction }),
  /** Live update to a task chat's pinned task reference when the task changes. */
  Schema.TaggedStruct("task", { task: AvalonChatTaskRef }),
]);
export type AvalonChatStreamEvent = typeof AvalonChatStreamEvent.Type;

export const AvalonOrgsListInput = Schema.Struct({});
export type AvalonOrgsListInput = typeof AvalonOrgsListInput.Type;
export const AvalonOrgsListResult = Schema.Struct({
  orgs: Schema.Array(
    Schema.Struct({
      ...AvalonOrg.fields,
      agents: Schema.Array(
        Schema.Struct({
          agentId: AvalonAgentId,
          displayName: Schema.String,
          retired: Schema.Boolean,
        }),
      ),
      /**
       * The company's other agents, by name only: everyone on the team may know who holds a task,
       * not message them. Absent from older hosts.
       */
      otherAgents: Schema.optional(
        Schema.Array(
          Schema.Struct({
            agentId: AvalonAgentId,
            displayName: Schema.String,
            retired: Schema.Boolean,
          }),
        ),
      ),
    }),
  ),
  me: Schema.Array(
    Schema.Struct({
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      // Absent from a host older than briefs.
      displayName: Schema.optional(Schema.String),
    }),
  ),
});
export type AvalonOrgsListResult = typeof AvalonOrgsListResult.Type;
export const AvalonChatsSubscribeInput = Schema.Struct({
  orgId: Schema.optional(AvalonOrgId),
  /** The client reads `lastPreview`; older servers ignore it and send whole messages. */
  acceptPreview: Schema.optional(Schema.Boolean),
  /** The client shows `waitsFor` rows read-only; others get none of them. */
  acceptWaitsFor: Schema.optional(Schema.Boolean),
  /** The client expands compact direct, agent-authored and preview-shortened rows; older servers ignore it. */
  acceptCompact: Schema.optional(Schema.Boolean),
  /** The client opens `file` links; without it a file's name in a message is plain words. */
  acceptFileLinks: Schema.optional(Schema.Boolean),
  /** Null asks for a checkpoint. Only send a cursor from the inbox this stream still holds. */
  resumeFrom: Schema.NullOr(AvalonInboxCursor),
});
export type AvalonChatsSubscribeInput = typeof AvalonChatsSubscribeInput.Type;
export const AvalonChatsCreateDirectInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
});
export type AvalonChatsCreateDirectInput = typeof AvalonChatsCreateDirectInput.Type;
/** Anyone opens their chat with a teammate: the same one every time, made the first time. */
export const AvalonChatsWithPersonInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
});
export type AvalonChatsWithPersonInput = typeof AvalonChatsWithPersonInput.Type;
export const AVALON_GROUP_TITLE_MAX_LENGTH = 60;
export const AvalonGroupTitle = AvalonTrimmedText.check(
  Schema.isMaxLength(AVALON_GROUP_TITLE_MAX_LENGTH),
);
/** A new group: its name and who is in it besides the owner. The first lead listed leads it. */
export const AvalonChatsCreateGroupInput = Schema.Struct({
  orgId: AvalonOrgId,
  title: AvalonGroupTitle,
  agentIds: Schema.Array(AvalonAgentId),
  personIds: Schema.Array(AvalonPersonId),
  /** Optional default answerer; pass `null` for a group where no agent answers unless named. */
  leadAgentId: Schema.optional(Schema.NullOr(AvalonAgentId)),
});
export type AvalonChatsCreateGroupInput = typeof AvalonChatsCreateGroupInput.Type;
export const AvalonChatMembersInput = Schema.Struct({ chatId: AvalonChatId });
export type AvalonChatMembersInput = typeof AvalonChatMembersInput.Type;
/** Who is in a chat, by name: what a group draws its authors, mentions and details from. */
export const AvalonChatMembersResult = Schema.Struct({
  chat: AvalonChat,
  members: Schema.Array(
    Schema.Struct({ ...AvalonChatMember.fields, displayName: AvalonTrimmedText }),
  ),
  /** The host would let the caller rename, change and delete this group. Absent from older hosts. */
  canManage: Schema.optional(Schema.Boolean),
  /** The host would let the caller clear its history. Absent from older hosts. */
  canClear: Schema.optional(Schema.Boolean),
  /** The host would let the caller delete it. Absent from older hosts. */
  canDelete: Schema.optional(Schema.Boolean),
  /** Someone the caller adds with `showEarlier` would read earlier messages. Absent when not. */
  canShowEarlier: Schema.optional(Schema.Boolean),
  /** Members the caller may not take out: owner-level people, for a teammate. Absent from older hosts. */
  keptIn: Schema.optional(Schema.Array(AvalonMemberId)),
  /** Only people who can already read this invoice may be invited to its discussion. */
  invoiceReaders: Schema.optional(Schema.Array(AvalonPersonId)),
  /** The host would let the caller stop agents working here. Absent from older hosts. */
  canStopAgents: Schema.optional(Schema.Boolean),
});
export type AvalonChatMembersResult = typeof AvalonChatMembersResult.Type;
/**
 * Other agents a chat's messages were handed to, while that work is queued or running. Each
 * names its agent and the chat it runs in (null when the caller isn't in that chat).
 */
export const AvalonChatWorkingResult = Schema.Struct({
  handoffs: Schema.Array(
    Schema.Struct({
      agentId: AvalonAgentId,
      chatId: Schema.NullOr(AvalonChatId),
      // Null while queued; a running one can be stopped by its wake-up.
      wakeupId: Schema.NullOr(AvalonWakeupId),
      state: Schema.Literals(["queued", "running"]),
      // The asking message's opening words, which the caller can already read in this chat.
      asked: AvalonText.check(Schema.isMaxLength(80)),
      since: IsoDateTime,
    }),
  ),
});
export type AvalonChatWorkingResult = typeof AvalonChatWorkingResult.Type;
export const AvalonGroupAddMemberInput = Schema.Struct({
  chatId: AvalonChatId,
  principal: AvalonPrincipal,
  /** For a person added to an already-shared group: they read from `shared_from_seq` on. */
  showEarlier: Schema.optional(Schema.Boolean),
});
export type AvalonGroupAddMemberInput = typeof AvalonGroupAddMemberInput.Type;
export const AvalonGroupRemoveMemberInput = Schema.Struct({
  chatId: AvalonChatId,
  memberId: AvalonMemberId,
});
export type AvalonGroupRemoveMemberInput = typeof AvalonGroupRemoveMemberInput.Type;
export const AvalonGroupSetLeadInput = Schema.Struct({
  chatId: AvalonChatId,
  agentId: Schema.NullOr(AvalonAgentId),
});
export type AvalonGroupSetLeadInput = typeof AvalonGroupSetLeadInput.Type;
export const AvalonGroupRenameInput = Schema.Struct({
  chatId: AvalonChatId,
  title: AvalonGroupTitle,
});
export type AvalonGroupRenameInput = typeof AvalonGroupRenameInput.Type;
export const AvalonGroupDeleteInput = Schema.Struct({ chatId: AvalonChatId });
export type AvalonGroupDeleteInput = typeof AvalonGroupDeleteInput.Type;
export const AvalonGroupDone = Schema.Struct({});
/** Unlike task chats, these groups require active membership as well as record access. */
export const AVALON_INVOICE_CHAT_TEAM_PREFIX = "invoice:";
export const avalonInvoiceChatRecordId = (teamId: string | null) =>
  teamId?.startsWith(AVALON_INVOICE_CHAT_TEAM_PREFIX)
    ? teamId.slice(AVALON_INVOICE_CHAT_TEAM_PREFIX.length)
    : null;

/** `AvalonChat.teamId` of the company chat while it is on: the one group everyone on the team is in. */
export const AVALON_COMPANY_CHAT_TEAM_ID = "company";
/**
 * `AvalonChat.teamId` of a chat between two people starts with this, then their two person ids in
 * order: one chat per pair. Only the two of them are in it; nobody else reads it.
 */
export const AVALON_PEOPLE_CHAT_TEAM_PREFIX = "people:";
export const avalonPeopleChatTeamId = (one: string, other: string) =>
  `${AVALON_PEOPLE_CHAT_TEAM_PREFIX}${[one, other].sort().join(":")}`;
export const avalonIsPeopleChat = (chat: {
  readonly kind: string;
  readonly teamId: string | null;
}): boolean =>
  chat.kind === "team_group" && (chat.teamId?.startsWith(AVALON_PEOPLE_CHAT_TEAM_PREFIX) ?? false);
/** Turns the company chat on with this agent answering by default, or off with null. Owner only. */
export const AvalonGroupSetCompanyInput = Schema.Struct({
  orgId: AvalonOrgId,
  leadAgentId: Schema.NullOr(AvalonAgentId),
});
export type AvalonGroupSetCompanyInput = typeof AvalonGroupSetCompanyInput.Type;
export const AvalonGroupSetCompanyResult = Schema.Struct({ chat: Schema.NullOr(AvalonChat) });
export type AvalonGroupSetCompanyResult = typeof AvalonGroupSetCompanyResult.Type;
/** Optional stream event kinds a subscriber opts into (for example `["reads", "typing"]`). */
export const AvalonChatSubscribeEventTag = TrimmedNonEmptyString.check(Schema.isMaxLength(32));
export type AvalonChatSubscribeEventTag = typeof AvalonChatSubscribeEventTag.Type;

export const AvalonChatSubscribeInput = Schema.Struct({
  chatId: AvalonChatId,
  afterSeq: Schema.optional(NonNegativeInt),
  afterChangeSeq: Schema.optional(NonNegativeInt),
  /**
   * Opt-in stream event kinds the client knows how to decode. Omitted by default so older clients
   * never receive newer event tags they cannot decode.
   */
  acceptEvents: Schema.optional(
    Schema.Array(AvalonChatSubscribeEventTag).check(Schema.isMaxLength(16)),
  ),
  /** The client opens `file` links; without it a file's name in a message is plain words. */
  acceptFileLinks: Schema.optional(Schema.Boolean),
});
export type AvalonChatSubscribeInput = typeof AvalonChatSubscribeInput.Type;
export const AvalonChatHistoryInput = Schema.Struct({
  aroundSeq: Schema.optional(PositiveInt),
  aroundMessageId: Schema.optional(AvalonMessageId),
  chatId: AvalonChatId,
  beforeSeq: PositiveInt,
  limit: PositiveInt.check(Schema.isLessThanOrEqualTo(100)),
  /** The client opens `file` links; without it a file's name in a message is plain words. */
  acceptFileLinks: Schema.optional(Schema.Boolean),
});
export type AvalonChatHistoryInput = typeof AvalonChatHistoryInput.Type;
export const AvalonChatHistoryResult = Schema.Struct({
  jump: Schema.optional(Schema.Struct({ target: AvalonMessageId, beforeSeq: PositiveInt })),
  messages: Schema.Array(AvalonMessage),
  widgets: Schema.Array(AvalonWidget),
  hasMore: Schema.Boolean,
  reactions: Schema.optional(Schema.Array(AvalonReaction)),
});
export type AvalonChatHistoryResult = typeof AvalonChatHistoryResult.Type;
/** The wire's bound on one message's words, sized for the WebSocket; no typed message meets it. */
export const AVALON_MESSAGE_BODY_MAX_LENGTH = 1_000_000;
/** What an agent may post: text, always. Only a person's message can be files alone. */
export const AvalonAgentMessageBody = AvalonText.check(isNonBlankBody);
export const AvalonMessagesSendInput = Schema.Struct({
  chatId: AvalonChatId,
  clientMessageId: TrimmedNonEmptyString,
  body: AvalonText.check(Schema.isMaxLength(AVALON_MESSAGE_BODY_MAX_LENGTH)),
  // Uploads still pending from `attachments.createUploadUrl`; the host claims them for the chat.
  attachments: Schema.optional(
    Schema.Array(AvalonAttachment).check(Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS)),
  ),
  replyTo: Schema.optional(AvalonMessageId),
  /**
   * Doc sections the message is about; the host quotes their text to the agent. A teammate points
   * only at docs everyone in the chat reads.
   */
  refs: Schema.optional(
    Schema.Array(AvalonMessageRefInput).check(Schema.isMaxLength(AVALON_MESSAGE_REFS_CAP)),
  ),
  /** Files the message mentions, by id; the host checks the sender may open each. */
  fileRefs: Schema.optional(
    Schema.Array(AvalonMessageFileRef).check(Schema.isMaxLength(AVALON_MESSAGE_FILE_REFS_CAP)),
  ),
}).check(
  Schema.makeFilter(
    (input: {
      readonly body: string;
      readonly attachments?: ReadonlyArray<unknown> | undefined;
      readonly fileRefs?: ReadonlyArray<unknown> | undefined;
    }) =>
      isBlankBody(input.body) &&
      (input.attachments?.length ?? 0) === 0 &&
      (input.fileRefs?.length ?? 0) === 0
        ? "a message needs text, an attachment or a file"
        : undefined,
  ),
);
export type AvalonMessagesSendInput = typeof AvalonMessagesSendInput.Type;
export const AvalonMessagesEditInput = Schema.Struct({
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  body: AvalonText.check(Schema.isMaxLength(AVALON_MESSAGE_BODY_MAX_LENGTH), isNonBlankBody),
});
export type AvalonMessagesEditInput = typeof AvalonMessagesEditInput.Type;
export const AvalonMessagesDeleteInput = Schema.Struct({
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
});
export type AvalonMessagesDeleteInput = typeof AvalonMessagesDeleteInput.Type;
export const AVALON_REPLY_FAILURE_KIND = STORED_ID.replyFailed;
export const AVALON_REPLY_FAILURE_PREFIX = `${AVALON_REPLY_FAILURE_KIND}:subject:`;
const AvalonMessagesRetryInput = Schema.Struct({
  chatId: AvalonChatId,
  noticeId: AvalonMessageId,
  // The same notice can offer a new retry after another failure.
  wakeupId: AvalonWakeupId,
});
export type AvalonMessagesRetryInput = typeof AvalonMessagesRetryInput.Type;
export const AvalonMessagesMarkReadInput = Schema.Struct({
  chatId: AvalonChatId,
  seq: NonNegativeInt,
});
export type AvalonMessagesMarkReadInput = typeof AvalonMessagesMarkReadInput.Type;
export const AvalonMessagesMarkReadResult = Schema.Struct({});
/** Mutes or unmutes the caller's own notifications for one chat; the badge still counts it. */
export const AvalonChatsMuteInput = Schema.Struct({ chatId: AvalonChatId, muted: Schema.Boolean });
export type AvalonChatsMuteInput = typeof AvalonChatsMuteInput.Type;
/** Moves the caller's own read mark back to just before the chat's last message from others. */
export const AvalonChatsMarkUnreadInput = Schema.Struct({ chatId: AvalonChatId });
export type AvalonChatsMarkUnreadInput = typeof AvalonChatsMarkUnreadInput.Type;
export const AvalonChatsMarkUnreadResult = Schema.Struct({});
export type AvalonChatsMarkUnreadResult = typeof AvalonChatsMarkUnreadResult.Type;
/** Pins or unpins one chat at the top of the caller's own list. */
export const AvalonChatsPinInput = Schema.Struct({ chatId: AvalonChatId, pinned: Schema.Boolean });
export type AvalonChatsPinInput = typeof AvalonChatsPinInput.Type;
export type AvalonMessagesMarkReadResult = typeof AvalonMessagesMarkReadResult.Type;
/**
 * Empties a chat for everyone in it, for good: its messages, cards, reactions and files. The chat,
 * its members and what its leads remember stay, and so do files a doc uses. A group's owner, or
 * the one person in a direct chat with a lead, may. `preview` changes nothing and says what stays.
 */
export const AvalonChatsClearInput = Schema.Struct({
  chatId: AvalonChatId,
  preview: Schema.optional(Schema.Boolean),
});
export type AvalonChatsClearInput = typeof AvalonChatsClearInput.Type;
/** `keptFiles`: the chat's files that stay because a doc uses them. Absent from older servers. */
export const AvalonChatsClearResult = Schema.Struct({ keptFiles: Schema.optional(NonNegativeInt) });
export type AvalonChatsClearResult = typeof AvalonChatsClearResult.Type;
export const AvalonWidgetsActInput = Schema.Struct({
  widgetId: AvalonWidgetId,
  revision: PositiveInt,
  actionId: TrimmedNonEmptyString,
  value: Schema.optional(Schema.Unknown),
  clientActionId: TrimmedNonEmptyString,
  /**
   * The person checked the account's sent mail for the try a card's `send.mayHaveGone` names.
   * A tick for another try does not count.
   */
  checkedSent: Schema.optional(AvalonSendTry),
});
export type AvalonWidgetsActInput = typeof AvalonWidgetsActInput.Type;
/** Adds (`on: true`) or withdraws the caller's reaction. A lead reacts only through `avalon_react`. */
export const AvalonMessagesReactInput = Schema.Struct({
  messageId: AvalonMessageId,
  emoji: AvalonReactionEmoji,
  on: Schema.Boolean,
});
export type AvalonMessagesReactInput = typeof AvalonMessagesReactInput.Type;
/** Owner-only Stop on a wake-up, from its presence line. */
export const AvalonLeadInterruptInput = Schema.Struct({
  orgId: AvalonOrgId,
  wakeupId: AvalonWakeupId,
});
export type AvalonLeadInterruptInput = typeof AvalonLeadInterruptInput.Type;
export const AvalonLeadInterruptResult = Schema.Struct({
  // False when the wake-up had already ended.
  interrupted: Schema.Boolean,
});
export type AvalonLeadInterruptResult = typeof AvalonLeadInterruptResult.Type;

/** Stops every running turn and cancels queued agent events in a chat (or for one message). */
export const AvalonChatStopAllInput = Schema.Struct({
  chatId: AvalonChatId,
  messageId: Schema.optional(AvalonMessageId),
});
export type AvalonChatStopAllInput = typeof AvalonChatStopAllInput.Type;
export const AvalonChatStopAllResult = Schema.Struct({
  interrupted: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  cancelled: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type AvalonChatStopAllResult = typeof AvalonChatStopAllResult.Type;

/**
 * During a company pause, the work still running: the agents with a run that hasn't ended yet, even
 * one already asked to stop, and whether work with no agent (memory tidy-up, scheduled routines)
 * still runs too. `hiddenAgents` counts running agents left out of `agents` because the reader may
 * not see them.
 */
export const AvalonStillRunning = Schema.Struct({
  agents: Schema.Array(AvalonAgentId),
  other: Schema.Boolean,
  hiddenAgents: Schema.optionalKey(NonNegativeInt),
});
export type AvalonStillRunning = typeof AvalonStillRunning.Type;

export const AvalonUpdateConflicts = Schema.Struct({
  stays: Schema.Array(AvalonTrimmedText),
  leaves: Schema.Array(AvalonTrimmedText),
});

export class AvalonChatError extends Schema.TaggedError<AvalonChatError>()("AvalonChatError", {
  reason: Schema.Literals([
    "not_found",
    "not_allowed",
    "unavailable",
    "disabled",
    "widget_changed",
    "use_approvals",
    "invalid_state",
    "limit",
    "floor_not_granted",
    "floor_closed",
    "conflict",
    // The org has no lead yet to copy models from, and the request named none.
    "no_models",
  ]),
  message: Schema.String,
  updateConflict: Schema.optional(Schema.Boolean),
  conflicts: Schema.optional(AvalonUpdateConflicts),
  /** Visible namesakes on a client form, with a short distinguishing detail where available. */
  clientMatches: Schema.optionalKey(
    Schema.Array(Schema.Struct({ key: Schema.String, detail: Schema.String })),
  ),
  /** On a send refused for its sent-mail tick: the try, for the words that were refused. */
  mayHaveGone: Schema.optionalKey(AvalonSendTry),
  /** On a person's save whose amount reads like a slip: the list and its largest entry, if any. */
  farAbove: Schema.optionalKey(
    Schema.Struct({
      list: Schema.String,
      largest: Schema.NullOr(Schema.Struct({ minor: Schema.Number, currency: Schema.String })),
    }),
  ),
  /** On a doc filed as the reader's own draft that an owner has since kept to owners only: who. */
  privateNow: Schema.optionalKey(Schema.Struct({ by: Schema.String })),
  /** On a company pause that couldn't stop everything: what still runs. */
  stillRunning: Schema.optionalKey(AvalonStillRunning),
  /** On adding a connection whose address is inside the owner's own network: the host to allow. */
  insideHost: Schema.optionalKey(Schema.String),
}) {}

export const AvalonChatPinId = avalonEntityId("AvalonChatPinId");
export type AvalonChatPinId = typeof AvalonChatPinId.Type;

const AvalonChatPinMeta = {
  pinId: AvalonChatPinId,
  pinnedAt: IsoDateTime,
  pinnedBy: Schema.String,
};
export const AvalonChatPin = Schema.Union([
  Schema.TaggedStruct("record", {
    ...AvalonChatPinMeta,
    key: AvalonRecordName,
    space: AvalonSpaceRefId,
    title: Schema.String,
    state: AvalonChatTaskState,
    stage: Schema.optionalKey(Schema.NullOr(Schema.String)),
    dueAt: Schema.NullOr(IsoDateTime),
    dueAllDay: Schema.Boolean,
    late: Schema.Boolean,
  }),
  Schema.TaggedStruct("gone", {
    pinId: AvalonChatPinId,
    pinnedAt: Schema.optionalKey(IsoDateTime),
    pinnedBy: Schema.optionalKey(Schema.String),
  }),
  Schema.TaggedStruct("hidden", { pinId: AvalonChatPinId }),
]);
export type AvalonChatPin = typeof AvalonChatPin.Type;

export const AvalonChatPinsInput = Schema.Struct({ orgId: AvalonOrgId, chatId: AvalonChatId });
export type AvalonChatPinsInput = typeof AvalonChatPinsInput.Type;
export const AvalonChatPinInput = Schema.Struct({
  ...AvalonChatPinsInput.fields,
  key: AvalonRecordName,
});
export type AvalonChatPinInput = typeof AvalonChatPinInput.Type;
export const AvalonChatUnpinInput = Schema.Struct({
  ...AvalonChatPinsInput.fields,
  pinId: AvalonChatPinId,
});
export type AvalonChatUnpinInput = typeof AvalonChatUnpinInput.Type;
export const AvalonChatPinsResult = Schema.Struct({
  pins: Schema.Array(AvalonChatPin),
});
export type AvalonChatPinsResult = typeof AvalonChatPinsResult.Type;
export const AvalonChatPinnedInInput = Schema.Struct({ orgId: AvalonOrgId, key: AvalonRecordName });
export type AvalonChatPinnedInInput = typeof AvalonChatPinnedInInput.Type;
/** The asker's own chats this record is pinned in. */
export const AvalonChatPinnedInResult = Schema.Struct({
  pins: Schema.Array(Schema.Struct({ chatId: AvalonChatId, pinId: AvalonChatPinId })),
});
export type AvalonChatPinnedInResult = typeof AvalonChatPinnedInResult.Type;

export const AVALON_CHAT_WS_METHODS = {
  orgsList: "avalon.orgs.list",
  chatsSubscribe: "avalon.chats.subscribe",
  chatsCreateDirect: "avalon.chats.createDirect",
  chatsWithPerson: "avalon.chats.withPerson",
  chatsMute: "avalon.chats.mute",
  chatsPin: "avalon.chats.pin",
  chatsMarkUnread: "avalon.chats.markUnread",
  chatsClear: "avalon.chats.clear",
  chatMembers: "avalon.chat.members",
  chatWorking: "avalon.chat.working",
  chatStopAll: "avalon.chat.stopAll",
  chatTyping: "avalon.chat.typing",
  chatSubscribe: "avalon.chat.subscribe",
  chatHistory: "avalon.chat.history",
  chatPins: "avalon.chat.pins",
  chatPin: "avalon.chat.pin",
  chatUnpin: "avalon.chat.unpin",
  chatPinnedIn: "avalon.chat.pinnedIn",
  messagesSend: "avalon.messages.send",
  messagesEdit: "avalon.messages.edit",
  messagesDelete: "avalon.messages.delete",
  messagesRetry: "avalon.messages.retry",
  messagesMarkRead: "avalon.messages.markRead",
  asksGet: "avalon.asks.get",
  widgetsAct: "avalon.widgets.act",
  taskCardCancel: "avalon.taskCard.cancel",
  taskCardSteer: "avalon.taskCard.steer",
  messagesReact: "avalon.messages.react",
} as const;

export const AvalonAsksGetRpc = Rpc.make(AVALON_CHAT_WS_METHODS.asksGet, {
  payload: Schema.Struct({ askId: AvalonAskId }),
  success: Schema.Struct({ askId: AvalonAskId, chatId: AvalonChatId, widget: AvalonWidget }),
  error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
});

export const AvalonChatRpcs = [
  AvalonAsksGetRpc,
  Rpc.make(AVALON_CHAT_WS_METHODS.orgsList, {
    payload: AvalonOrgsListInput,
    success: AvalonOrgsListResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatsSubscribe, {
    payload: AvalonChatsSubscribeInput,
    success: AvalonChatListEvent,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
    stream: true,
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatsCreateDirect, {
    payload: AvalonChatsCreateDirectInput,
    success: AvalonChat,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatsWithPerson, {
    payload: AvalonChatsWithPersonInput,
    success: AvalonChat,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatsMute, {
    payload: AvalonChatsMuteInput,
    success: AvalonChatMember,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatsPin, {
    payload: AvalonChatsPinInput,
    success: AvalonChatMember,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatsMarkUnread, {
    payload: AvalonChatsMarkUnreadInput,
    success: AvalonChatsMarkUnreadResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatsClear, {
    payload: AvalonChatsClearInput,
    success: AvalonChatsClearResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatMembers, {
    payload: AvalonChatMembersInput,
    success: AvalonChatMembersResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatWorking, {
    payload: AvalonChatMembersInput,
    success: AvalonChatWorkingResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatStopAll, {
    payload: AvalonChatStopAllInput,
    success: AvalonChatStopAllResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatTyping, {
    payload: AvalonChatTypingInput,
    success: AvalonChatTypingResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatSubscribe, {
    payload: AvalonChatSubscribeInput,
    success: AvalonChatStreamEvent,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
    stream: true,
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatHistory, {
    payload: AvalonChatHistoryInput,
    success: AvalonChatHistoryResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatPins, {
    payload: AvalonChatPinsInput,
    success: AvalonChatPinsResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatPin, {
    payload: AvalonChatPinInput,
    success: AvalonChatPinsResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatUnpin, {
    payload: AvalonChatUnpinInput,
    success: AvalonChatPinsResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.chatPinnedIn, {
    payload: AvalonChatPinnedInInput,
    success: AvalonChatPinnedInResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.messagesSend, {
    payload: AvalonMessagesSendInput,
    success: AvalonMessage,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.messagesEdit, {
    payload: AvalonMessagesEditInput,
    success: AvalonMessage,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.messagesDelete, {
    payload: AvalonMessagesDeleteInput,
    success: AvalonMessage,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.messagesRetry, {
    payload: AvalonMessagesRetryInput,
    success: Schema.Struct({}),
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.messagesMarkRead, {
    payload: AvalonMessagesMarkReadInput,
    success: AvalonMessagesMarkReadResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.widgetsAct, {
    payload: AvalonWidgetsActInput,
    success: AvalonMessage,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.taskCardCancel, {
    payload: AvalonTaskCardCancelInput,
    success: Schema.Struct({}),
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.taskCardSteer, {
    payload: AvalonTaskCardSteerInput,
    success: Schema.Struct({}),
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_CHAT_WS_METHODS.messagesReact, {
    payload: AvalonMessagesReactInput,
    success: AvalonReaction,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
] as const;

// Chat is what a member's `kin:chat`-only session may use; membership is checked per chat.
export const AVALON_CHAT_RPC_SCOPES = {
  [AVALON_CHAT_WS_METHODS.orgsList]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.chatsSubscribe]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.chatsCreateDirect]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.chatsWithPerson]: AuthAvalonChatScope,
  // Only quiets the caller's own pushes, like marking a chat read.
  [AVALON_CHAT_WS_METHODS.chatsMute]: AuthAvalonChatScope,
  // Only orders the caller's own list, like a mute.
  [AVALON_CHAT_WS_METHODS.chatsPin]: AuthAvalonChatScope,
  // Only moves the caller's own read mark back, as marking a chat read moves it on.
  [AVALON_CHAT_WS_METHODS.chatsMarkUnread]: AuthAvalonChatScope,
  // A teammate clears their own direct chat with a lead, so chat access reaches the method; the
  // chat service decides per chat, and refuses a group to anyone but the owner.
  [AVALON_CHAT_WS_METHODS.chatsClear]: AuthAvalonChatScope,
  // Names of the people and leads in a chat the caller is in.
  [AVALON_CHAT_WS_METHODS.chatMembers]: AuthAvalonChatScope,
  // What a chat the caller is in handed to other agents; membership is checked per chat.
  [AVALON_CHAT_WS_METHODS.chatWorking]: AuthAvalonChatScope,
  // Stops running turns and queued events in a chat the caller is in.
  [AVALON_CHAT_WS_METHODS.chatStopAll]: AuthAvalonChatScope,
  // Ephemeral typing indicator in a chat the caller is in.
  [AVALON_CHAT_WS_METHODS.chatTyping]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.chatSubscribe]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.chatHistory]: AuthAvalonChatScope,
  // Membership and visibility are checked per chat.
  [AVALON_CHAT_WS_METHODS.chatPins]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.chatPin]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.chatUnpin]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.chatPinnedIn]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.messagesSend]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.messagesEdit]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.messagesDelete]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.messagesRetry]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.messagesMarkRead]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.asksGet]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.taskCardCancel]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.taskCardSteer]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.widgetsAct]: AuthAvalonChatScope,
  [AVALON_CHAT_WS_METHODS.messagesReact]: AuthAvalonChatScope,
} as const satisfies Record<
  (typeof AVALON_CHAT_WS_METHODS)[keyof typeof AVALON_CHAT_WS_METHODS],
  AuthEnvironmentScope
>;

const AvalonGroupError = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
/** Owner only: making a group and changing who is in it, who leads it and what it is called. */
export const AvalonGroupRpcs = [
  Rpc.make("avalon.groups.create", {
    payload: AvalonChatsCreateGroupInput,
    success: AvalonChat,
    error: AvalonGroupError,
  }),
  Rpc.make("avalon.groups.addMember", {
    payload: AvalonGroupAddMemberInput,
    success: AvalonChatMember,
    error: AvalonGroupError,
  }),
  Rpc.make("avalon.groups.removeMember", {
    payload: AvalonGroupRemoveMemberInput,
    success: AvalonGroupDone,
    error: AvalonGroupError,
  }),
  Rpc.make("avalon.groups.setLead", {
    payload: AvalonGroupSetLeadInput,
    success: AvalonChat,
    error: AvalonGroupError,
  }),
  Rpc.make("avalon.groups.rename", {
    payload: AvalonGroupRenameInput,
    success: AvalonChat,
    error: AvalonGroupError,
  }),
  Rpc.make("avalon.groups.delete", {
    payload: AvalonGroupDeleteInput,
    success: AvalonGroupDone,
    error: AvalonGroupError,
  }),
  Rpc.make("avalon.groups.setCompany", {
    payload: AvalonGroupSetCompanyInput,
    success: AvalonGroupSetCompanyResult,
    error: AvalonGroupError,
  }),
] as const;

export const avalonMessageLink = ({
  orgId,
  chatId,
  messageId,
}: {
  orgId: AvalonOrgId;
  chatId: AvalonChatId;
  messageId: AvalonMessageId;
}) => `${STORED_ID.chatLink}${orgId}/${chatId}/${messageId}`;
