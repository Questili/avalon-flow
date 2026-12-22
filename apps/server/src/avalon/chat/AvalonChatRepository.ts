import { computerNotice } from "../host/computerNotices.ts";
import { cutLine, cutText, oneLine } from "../text.ts";
import { STORED_UPDATE_PREFIX } from "../reply/turnVoice.ts";
import { McpInvocationContext, type McpThreadCaller } from "../../mcp/McpInvocationContext.ts";
import { wakeupOfActiveRun } from "./wakeupRuns.ts";
import {
  AVALON_MONEY_SECTION,
  AVALON_MESSAGE_FIGURES_MAX,
  AVALON_MESSAGE_PAGES_MAX,
  AVALON_FIGURE_SCHEME,
  AVALON_MESSAGE_UI_MAX,
  AvalonEmbed,
  AvalonMessageEmbed,
  AvalonUiProgram,
  isAvalonUiRef,
  AvalonWakeupId,
  AvalonOrg,
  AvalonOrgId,
  AvalonPerson,
  AvalonPersonId,
  AvalonAgent,
  AvalonAttachment,
  AvalonAgentId,
  AvalonChat,
  AvalonChatId,
  AvalonChatMember,
  AvalonChatTaskRef,
  AvalonChatTaskState,
  AvalonMemberId,
  AvalonMessage,
  AvalonMessageOrigin,
  AvalonMessageRelay,
  AvalonMessageWhen,
  AvalonMessageWithdrawn,
  AvalonToolLapsed,
  AvalonMessageFileRef,
  AvalonMessageRef,
  type AvalonMessageRefInput,
  AVALON_MESSAGE_REFS_CAP,
  AvalonMessageId,
  AvalonWidget,
  AvalonWidgetId,
  AvalonWaitingAsk,
  AvalonWaitingItem,
  AvalonWaitingId,
  AvalonChatError,
  AvalonChatHistoryInput,
  type AvalonChatHistoryResult,
  avalonAsPage,
  avalonInvoiceChatRecordId,
  ThreadId,
  IsoDateTime,
  NonNegativeInt,
  TrimmedNonEmptyString,
  avalonPageWithLines,
  STORED_ID,
} from "@t3tools/contracts";
import { liveScopes } from "../access/liveScopes.ts";
import { avalonMessageBlocks } from "@t3tools/shared/avalonDocBlocks";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { isOrgOwner } from "../lead/orgState.ts";
import { personVisibleTaskRecords, sightOf, visibleInvoiceIds } from "./memberAccess.ts";
import { viewportRefs, viewportSubject } from "./privateDocs.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { sectionsOf } from "../work/docBody.ts";
import { sensitiveNow } from "../work/recordRows.ts";
import { viewVersionVisible } from "../work/teamView.ts";
import { encodeNames, linkAccessStamp, nameKeys, nameThreads, withLinks } from "./messageLinks.ts";
import {
  type OutsideMediaComposer,
  recheckMessageOutsideMedia,
  recordMessageOutsideMedia,
} from "../media/messageMedia.ts";
import { PRIVATE_HELD_WRITE, reachesOthers } from "../connections/privateReach.ts";
import { dismissedSystemLineSql, messageForViewer } from "./messageView.ts";
import { typedSql } from "./keySent.ts";
import { syncAskOperations } from "../operations/Operations.ts";
import { CARD_POINTERS, CLEARED_ASK_REASON, MESSAGE_POINTERS } from "./clearedRefs.ts";
import { heldFiles, keepFileAccess } from "./keptFiles.ts";
import {
  chatShared,
  personReads,
  readableBy,
  readableFrom,
  recordJoin,
  taskViewerFloor,
  visibleToPeople,
} from "./sharing.ts";
import { accessSql, isOwnerLevelSql, ownerLevelSql } from "../people/AvalonAccess.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as SqlSchema from "effect/sql/SqlSchema";
import {
  PersistenceDecodeError,
  PersistenceSqlError,
  toPersistenceSqlError,
} from "../../persistence/Errors.ts";

const AvalonAgentThread = Schema.Struct({
  orgId: AvalonOrgId,
  threadId: ThreadId,
  agentId: AvalonAgentId,
  startedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
});
type AvalonAgentThread = typeof AvalonAgentThread.Type;
const AvalonReadState = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  memberId: AvalonMemberId,
  lastReadSeq: NonNegativeInt,
  answeredSeq: NonNegativeInt,
  updatedAt: IsoDateTime,
});
type AvalonReadState = typeof AvalonReadState.Type;
export type RepositoryError = PersistenceSqlError | PersistenceDecodeError | AvalonChatError;
type Scope = { readonly orgId: AvalonOrgId };
const AttachmentChat = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
});
type AttachmentChat = typeof AttachmentChat.Type;
const ChatFile = Schema.Struct({
  attachmentId: Schema.String,
  messageId: AvalonMessageId,
  mimeType: Schema.NullOr(Schema.String),
});
type ChatFile = typeof ChatFile.Type;
type ChatScope = Scope & { readonly chatId: AvalonChatId };
type MemberScope = ChatScope & { readonly memberId: AvalonMemberId };
/**
 * Who a write's words are for. Invariant: `owner` words never land where anyone else reads; this
 * write's transaction checks the chat, and a join moves or closes the owner's things in its own
 * (`onPersonJoined`, `settleCards`), so no commit order puts them above a new member's floor.
 */
export type WriteAudience = "owner" | "chat";
const PRIVATE_WRITE_REFUSED =
  "Avalon Flow withheld this: someone besides the owner reads that chat.";
export const isPrivateWriteRefused = (error: unknown) =>
  isAvalonChatError(error) && error.message === PRIVATE_WRITE_REFUSED;
type Audience = { readonly audience: WriteAudience };
type InsertMessage = Omit<AvalonMessage, "seq" | "authorRole" | "clientMessageId" | "refs"> & {
  readonly audience: WriteAudience;
  /** Resolved here, in the write's transaction, against this org's docs. */
  readonly refs?: ReadonlyArray<AvalonMessageRefInput> | undefined;
  readonly caller?: McpThreadCaller | undefined;
  // The reply bridge posts for a wake-up it resolved itself; its running row is the authority.
  readonly wakeupId?: AvalonWakeupId | undefined;
  readonly placeReplyFigures?: true | "named" | undefined;
  readonly recordWakeup?: true | undefined;
  /** Pictures Avalon drew for this agent: each doc version is read here, in the write's transaction. */
  readonly pictureRefs?: ReadonlyArray<PictureDoc> | undefined;
  // Only Avalon itself (worker task cards, a failed send's mail again) posts outside a wake-up.
  readonly serverPosted?: true | "mail_rule";
  /** Who wrote a notice's words (`OutsideMediaComposer`), when Avalon posts them for an agent. */
  readonly composedIn?: OutsideMediaComposer | undefined;
  /** Shown in the chat, but never pushed and never counted as unread or on the badge. */
  readonly silent?: true;
  readonly clientMessageId: {
    readonly kind: "send" | "act" | "task-card";
    readonly id: typeof TrimmedNonEmptyString.Type;
  } | null;
};
/** The stored form of a message's client id: one column holds every kind's. */
export const storedClientId = (kind: "send" | "act" | "task-card", id: string) => `${kind}:${id}`;

const isAvalonChatError = Schema.is(AvalonChatError);
const isDecodeError = Schema.is(PersistenceDecodeError);
const isSqlError = Schema.is(PersistenceSqlError);
const encodeMentions = Schema.encodeEffect(Schema.fromJsonString(AvalonMessage.fields.mentions));
const encodeWidgetState = Schema.encodeEffect(Schema.fromJsonString(AvalonWidget.fields.state));
const encodeAwaiting = Schema.encodeEffect(Schema.fromJsonString(AvalonWidget.fields.awaiting));
const decodeChatTitle = Schema.decodeEffect(AvalonChat.fields.title);
const decodeWidgetText = Schema.decodeEffect(
  Schema.Struct({ type: AvalonWidget.fields.type, feed: AvalonWidget.fields.feed }),
);
const decodeWidgetFeed = Schema.decodeEffect(AvalonWidget.fields.feed);
const decodeBody = Schema.decodeEffect(AvalonMessage.fields.body);
const CONTINUATION_SUFFIX = /~b(?:[2-9]|[1-9][0-9]+)$/;

export const replyGroupKey = (key: string | null) =>
  key !== null && new RegExp(String.raw`^(?:send:)?(?:reply:|${STORED_ID.send})`).test(key)
    ? key.replace(CONTINUATION_SUFFIX, "")
    : null;

export const isContinuation = (sql: SqlClient.SqlClient, alias: "m" | "reply") => {
  const key = sql(`${alias}.client_message_id`);
  return sql`COALESCE((
    (${key} GLOB 'send:reply:*' OR ${key} GLOB ${`send:${STORED_ID.send}*`})
    AND (${key} GLOB '*~b[2-9]' OR ${key} GLOB '*~b[1-9][0-9]*')
  ), 0)`;
};

export const replyGroupKeySql = (sql: SqlClient.SqlClient, alias: "m" | "reply") => {
  const key = sql(`${alias}.client_message_id`);
  return sql`CASE WHEN ${sql(`${alias}.silent`)} = 1 AND ${isContinuation(sql, alias)}
    THEN substr(${key}, 1, length(rtrim(${key}, '0123456789')) - 2)
    ELSE ${key} END`;
};

const decodeHistory = Schema.decodeEffect(AvalonChatHistoryInput);
const decodeSeq = Schema.decodeEffect(NonNegativeInt);
// A task's steps as Work stores them (`steps_json`): in order, each its words and whether ticked.
const decodeTaskSteps = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ title: Schema.String, done: Schema.Boolean })),
  ),
);
const decodeResume = Schema.decodeEffect(
  Schema.Struct({
    afterSeq: NonNegativeInt,
    limit: Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(200)),
  }),
);

function toRepositoryError(operation: string) {
  return (cause: unknown): RepositoryError =>
    Schema.isSchemaError(cause)
      ? PersistenceDecodeError.fromSchemaError(operation, cause)
      : isAvalonChatError(cause) || isDecodeError(cause) || isSqlError(cause)
        ? cause
        : toPersistenceSqlError(operation)(cause);
}
export class AvalonIdentityBootstrapError extends Schema.TaggedError<AvalonIdentityBootstrapError>()(
  "AvalonIdentityBootstrapError",
  { message: Schema.String },
) {}
const isBootstrapError = Schema.is(AvalonIdentityBootstrapError);
const defaultOrgId = Schema.decodeSync(AvalonOrgId)(STORED_ID.defaultOrg);
const defaultOwnerId = Schema.decodeSync(AvalonPersonId)(STORED_ID.defaultOwner);
const OrgRow = AvalonOrg;
const orgColumns = `org_id AS "orgId", name AS "name", created_at AS "createdAt"`;
const PersonRow = AvalonPerson;
const personColumns = `person_id AS "personId", org_id AS "orgId", handle AS "handle", display_name AS "displayName", github_login AS "githubLogin", ${accessSql("avalon_people")} AS access`;
const AgentIdentityRow = Schema.Struct({
  ...AvalonAgent.fields,
  retiredAt: Schema.NullOr(IsoDateTime),
});
const AgentActivityRow = Schema.Struct({
  ...AgentIdentityRow.fields,
  pausedAt: Schema.NullOr(IsoDateTime),
});
const agentColumns = `agent_id AS "agentId", org_id AS "orgId", display_name AS "displayName", role AS "role", owner_person_id AS "ownerPersonId"`;
const ChatRow = Schema.Struct({
  ...AvalonChat.fields,
  taskRecordId: Schema.NullOr(Schema.String),
  defaultAnswerer: Schema.optionalKey(Schema.NullOr(Schema.Number)).pipe(
    Schema.decodeTo(
      Schema.optionalKey(Schema.Boolean),
      SchemaTransformation.transformOptional<boolean, number | null>({
        decode: (opt) =>
          Option.flatMap(opt, (value) => (value === 0 ? Option.some(false) : Option.none())),
        encode: (opt) => Option.map(opt, (value) => (value ? 1 : 0)),
      }),
    ),
  ),
});
type ChatRow = typeof ChatRow.Type;
const chatColumns = `org_id AS "orgId", chat_id AS "chatId", kind AS "kind", title AS "title", team_id AS "teamId", last_seq AS "lastSeq", last_message_at AS "lastMessageAt", created_at AS "createdAt", archived_at AS "archivedAt", lead_agent_id AS "leadAgentId", task_record_id AS "taskRecordId", CASE WHEN default_answerer = 0 THEN 0 ELSE NULL END AS "defaultAnswerer"`;
const PreviewCandidate = Schema.Struct({
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  seq: AvalonMessage.fields.seq,
  status: AvalonMessage.fields.status,
  systemWidgetId: Schema.NullOr(AvalonWidgetId),
  systemText: Schema.NullOr(Schema.String),
});
const MemberRow = Schema.Struct({
  ...AvalonChatMember.fields,
  principal: Schema.fromJsonString(AvalonChatMember.fields.principal),
  // An unpinned member's row carries no `pinnedAt` at all, as before pins.
  pinnedAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)).pipe(
    Schema.decodeTo(
      Schema.optionalKey(IsoDateTime),
      SchemaTransformation.transformOptional<IsoDateTime, IsoDateTime | null>({
        decode: Option.filter((at) => at !== null),
        encode: (at) => at,
      }),
    ),
  ),
});
const memberColumns = `org_id AS "orgId", chat_id AS "chatId", member_id AS "memberId", role AS "role", joined_at AS "joinedAt", left_at AS "leftAt", muted_until AS "mutedUntil", strftime('%Y-%m-%dT%H:%M:%fZ', pinned_at / 1000.0, 'unixepoch') AS "pinnedAt", CASE principal_kind WHEN 'person' THEN json_object('_tag', 'person', 'personId', person_id)
 ELSE json_object('_tag', principal_kind, 'agentId', agent_id) END AS principal`;
const StoredAttachments = Schema.Array(AvalonAttachment);
const encodeAttachments = Schema.encodeEffect(Schema.fromJsonString(StoredAttachments));
// A message's figures as stored: a doc's kinds and UI references, split apart on the wire.
const StoredEmbeds = Schema.Array(AvalonMessageEmbed).check(
  Schema.isMaxLength(AVALON_MESSAGE_FIGURES_MAX),
);
const encodeEmbeds = Schema.encodeEffect(Schema.fromJsonString(StoredEmbeds));
/**
 * An `avalon_ui` figure as its turn staged it: the program stays on the host, in this row, and only
 * its `AvalonUiRef` is ever placed on a message.
 */
export const StagedUi = Schema.TaggedStruct("ui", { program: AvalonUiProgram });
export type StagedUi = typeof StagedUi.Type;
/** What `avalon_turn_figures.embed_json` holds for a figure other than a picture. Server-only. */
export const StagedFigure = Schema.Union([AvalonEmbed, StagedUi]);
export type StagedFigure = typeof StagedFigure.Type;
const StoredFigure = Schema.Struct({
  id: Schema.String,
  embed: Schema.fromJsonString(StagedFigure),
  attachmentId: Schema.NullOr(Schema.String),
});
/** What a placed figure puts on its message: a UI figure only by reference. */
const placedEmbed = (figure: typeof StoredFigure.Type): AvalonMessageEmbed =>
  figure.embed._tag === "ui"
    ? {
        _tag: "ui",
        v: 1,
        figureId: figure.id,
        title: figure.embed.program.title,
        fallback: figure.embed.program.fallback,
      }
    : figure.embed;
const decodeFigures = Schema.decodeUnknownEffect(Schema.Array(StoredFigure));
/** A picture staged for a reply: its chat image and the doc version it was filed as. */
export const StagedPicture = Schema.Struct({
  attachment: AvalonAttachment,
  doc: Schema.Struct({ key: Schema.String, version: Schema.Number }),
});
export type PictureDoc = typeof StagedPicture.Type.doc;
const decodePictures = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      picture: Schema.fromJsonString(StagedPicture),
      attachmentId: Schema.NullOr(Schema.String),
    }),
  ),
);
type ReplyScope = ChatScope & {
  readonly agentId: AvalonAgentId;
  readonly threadId: ThreadId;
  readonly wakeupId: AvalonWakeupId;
};
const figureToken = new RegExp(`!?\\[([^\\]\\n]*)\\]\\(${AVALON_FIGURE_SCHEME}([^\\s)]*)\\)`, "g");
const figureBlock = (figure: typeof StoredFigure.Type) => {
  const info =
    figure.embed._tag === "visual"
      ? `avalon_visual ${figure.embed.title.replace(/[\s`]+/g, " ").trim()}`
      : figure.embed._tag === "chart"
        ? `avalon_chart ${figure.embed.chart.title.replace(/[\s`]+/g, " ").trim()}`
        : figure.embed._tag === "ui"
          ? `avalon_ui ${figure.embed.program.title.replace(/[\s`]+/g, " ").trim()}`
          : "avalon_visual";
  return `\`\`\`${info}\n${figure.id}\n\`\`\``;
};
const StoredRefs = Schema.Array(AvalonMessageRef);
const encodeRefs = Schema.encodeEffect(Schema.fromJsonString(StoredRefs));
// A mention keeps only each file's id; its name and place are worked out per reader at read time.
const StoredFileRefs = Schema.Array(AvalonMessageFileRef);
const encodeFileRefs = Schema.encodeEffect(Schema.fromJsonString(StoredFileRefs));
const {
  attachments: _attachments,
  refs: _refs,
  fileRefs: _fileRefs,
  files: _files,
  relay: _relay,
  origin: _origin,
  when: _when,
  links: _links,
  embeds: _embeds,
  ui: _ui,
  form: _form,
  turnChanges: _turnChanges,
  withdrawn: _withdrawn,
  afterReading: _afterReading,
  sourceWakeupId: _sourceWakeupId,
  lapsedQuestion: _lapsedQuestion,
  groupManager: _groupManager,
  toolLapsed: _toolLapsed,
  viaCodingAgent: _viaCodingAgent,
  ordinaryTurnAsk: _ordinaryTurnAsk,
  askRef: _askRef,
  ...messageRowFields
} = AvalonMessage.fields;
const encodeRelay = Schema.encodeEffect(Schema.fromJsonString(AvalonMessageRelay));
const encodeOrigin = Schema.encodeEffect(Schema.fromJsonString(AvalonMessageOrigin));
const encodeWhen = Schema.encodeEffect(Schema.fromJsonString(AvalonMessageWhen));
const AskRefJson = Schema.fromJsonString(AvalonMessage.fields.askRef.schema);
const encodeAskRef = Schema.encodeEffect(AskRefJson);
const encodeToolLapsed = Schema.encodeEffect(Schema.fromJsonString(AvalonToolLapsed));
const PREVIEW_BODY_PREFIX_CHARS = 2048;
const MessageRowRaw = Schema.Struct({
  ...messageRowFields,
  storedAskRef: Schema.NullOr(AskRefJson),
  storedRelay: Schema.NullOr(Schema.fromJsonString(AvalonMessageRelay)),
  storedOrigin: Schema.NullOr(Schema.fromJsonString(AvalonMessageOrigin)),
  storedWhen: Schema.NullOr(Schema.fromJsonString(AvalonMessageWhen)),
  storedWithdrawn: Schema.NullOr(Schema.fromJsonString(AvalonMessageWithdrawn)),
  storedAfterReading: Schema.NullOr(Schema.String),
  storedKeySource: Schema.NullOr(Schema.String),
  storedLapsedQuestion: Schema.NullOr(
    Schema.fromJsonString(AvalonMessage.fields.lapsedQuestion.schema),
  ),
  storedGroupManager: Schema.NullOr(
    Schema.fromJsonString(AvalonMessage.fields.groupManager.schema),
  ),
  storedToolLapsed: Schema.NullOr(Schema.fromJsonString(AvalonToolLapsed)),
  storedClientMessageId: Schema.NullOr(Schema.String),
  storedOrdinaryTurnAsk: Schema.Literals([0, 1]),
  storedAttachments: Schema.NullOr(Schema.fromJsonString(StoredAttachments)),
  storedRefs: Schema.NullOr(Schema.fromJsonString(StoredRefs)),
  storedFileRefs: Schema.NullOr(Schema.fromJsonString(StoredFileRefs)),
  storedEmbeds: Schema.NullOr(Schema.fromJsonString(StoredEmbeds)),
  storedForm: Schema.NullOr(Schema.Literal("brief")),
  storedSourceWakeupId: Schema.NullOr(AvalonWakeupId),
  author: Schema.fromJsonString(AvalonMessage.fields.author),
  mentions: Schema.fromJsonString(AvalonMessage.fields.mentions),
});
const CODING_AGENT_SOURCE_PREFIX = "coding-agent:";
const viaCodingAgentOf = (storedKeySource: string | null) => {
  if (storedKeySource === null || !storedKeySource.startsWith(CODING_AGENT_SOURCE_PREFIX))
    return undefined;
  const label = storedKeySource.slice(CODING_AGENT_SOURCE_PREFIX.length).trim().slice(0, 80);
  return label === "" ? undefined : { label };
};
/** Stored figures as a message carries them: a doc's kinds in `embeds`, UI references in `ui`. */
const embedsOnWire = (stored: ReadonlyArray<AvalonMessageEmbed> | null) => {
  if (stored === null) return {};
  const ui = stored.filter(isAvalonUiRef);
  const embeds = stored.filter((embed): embed is AvalonEmbed => !isAvalonUiRef(embed));
  return {
    ...(embeds.length === 0 ? {} : { embeds }),
    ...(ui.length === 0 ? {} : { ui }),
  };
};
const decodeMessageRow = ({
  storedClientMessageId,
  storedAskRef,
  storedOrdinaryTurnAsk,
  storedAttachments,
  storedRefs,
  storedFileRefs,
  storedRelay,
  storedOrigin,
  storedWhen,
  storedWithdrawn,
  storedAfterReading,
  storedKeySource,
  storedLapsedQuestion,
  storedGroupManager,
  storedToolLapsed,
  storedForm,
  storedEmbeds,
  storedSourceWakeupId,
  ...message
}: typeof MessageRowRaw.Type): AvalonMessage => {
  const viaCodingAgent = viaCodingAgentOf(storedKeySource);
  return {
    ...message,
    ...(storedAskRef === null ? {} : { askRef: storedAskRef }),
    ...(storedSourceWakeupId === null ? {} : { sourceWakeupId: storedSourceWakeupId }),
    ...(storedWhen === null ? {} : { when: storedWhen }),
    ...(storedWithdrawn === null ? {} : { withdrawn: storedWithdrawn }),
    ...(storedAfterReading === null ? {} : { afterReading: storedAfterReading }),
    ...(viaCodingAgent === undefined ? {} : { viaCodingAgent }),
    ...(storedLapsedQuestion === null ? {} : { lapsedQuestion: storedLapsedQuestion }),
    ...(storedGroupManager === null ? {} : { groupManager: storedGroupManager }),
    ...(storedToolLapsed === null ? {} : { toolLapsed: storedToolLapsed }),
    ...(storedRelay === null ? {} : { relay: storedRelay }),
    ...(storedOrigin === null ? {} : { origin: storedOrigin }),
    ...embedsOnWire(storedEmbeds),
    ...(storedForm === null ? {} : { form: storedForm }),
    ...(message.author._tag === "agent" &&
    storedSourceWakeupId !== null &&
    storedClientMessageId?.startsWith(STORED_UPDATE_PREFIX)
      ? { progress: true as const }
      : {}),
    ...(storedOrdinaryTurnAsk === 1 ? { ordinaryTurnAsk: true as const } : {}),
    ...(storedAttachments === null ? {} : { attachments: storedAttachments }),
    ...(storedRefs === null ? {} : { refs: storedRefs }),
    ...(storedFileRefs === null ? {} : { fileRefs: storedFileRefs }),
    ...(storedClientMessageId?.startsWith("send:")
      ? { clientMessageId: storedClientMessageId.slice(5) }
      : {}),
  };
};
const MessageRow = MessageRowRaw.pipe(
  Schema.decodeTo(
    Schema.toType(AvalonMessage),
    SchemaTransformation.transform({
      decode: (row) => decodeMessageRow(row),
      encode: ({
        attachments,
        refs,
        fileRefs,
        files: _files,
        relay,
        origin,
        when,
        links: _links,
        turnChanges: _turnChanges,
        withdrawn,
        afterReading,
        viaCodingAgent,
        lapsedQuestion,
        groupManager,
        toolLapsed,
        form,
        embeds,
        ui,
        sourceWakeupId,
        ordinaryTurnAsk: _ask,
        askRef,
        ...message
      }) => ({
        ...message,
        storedAskRef: askRef ?? null,
        storedWhen: when ?? null,
        storedSourceWakeupId: sourceWakeupId ?? null,
        storedWithdrawn: withdrawn === undefined ? null : { why: withdrawn.why, at: withdrawn.at },
        storedAfterReading: afterReading ?? null,
        storedKeySource:
          viaCodingAgent === undefined
            ? null
            : `${CODING_AGENT_SOURCE_PREFIX}${viaCodingAgent.label}`,
        storedLapsedQuestion: lapsedQuestion ?? null,
        storedGroupManager: groupManager ?? null,
        storedToolLapsed: toolLapsed ?? null,
        storedRelay: relay ?? null,
        storedOrigin: origin ?? null,
        storedEmbeds:
          embeds === undefined && ui === undefined ? null : [...(embeds ?? []), ...(ui ?? [])],
        storedForm: form ?? null,
        storedAttachments: attachments ?? null,
        storedRefs: refs ?? null,
        storedFileRefs: fileRefs ?? null,
        storedOrdinaryTurnAsk: 0,
        storedClientMessageId:
          message.clientMessageId === undefined ? null : `send:${message.clientMessageId}`,
      }),
    }),
  ),
);
const PreviewMessageRow = Schema.Struct({
  ...MessageRowRaw.fields,
  bodyLength: Schema.Int,
});
// avalon_ask mints this for its own lane; executable options never wait.
const ordinaryTurnAskSql = `avalon_messages.author_kind = 'agent'
 AND avalon_messages.source_wakeup_id IS NOT NULL AND avalon_messages.kind = 'text'
 AND avalon_messages.intent = 'question' AND avalon_messages.widget_id GLOB 'choice:*'
 AND instr(avalon_messages.client_message_id, 'send:${STORED_ID.ask}' || avalon_messages.source_wakeup_id || ':') = 1
 AND NOT EXISTS (SELECT 1 FROM avalon_widgets w, json_each(w.state_json, '$.options') o
   WHERE w.org_id = avalon_messages.org_id AND w.widget_id = avalon_messages.widget_id
     AND w.type = 'choice' AND json_type(w.state_json, o.fullkey || '.action') = 'object')`;

export const latestOwnTextAtSql = (
  sql: SqlClient.SqlClient,
  scope: {
    readonly orgId: Statement.Fragment;
    readonly chatId: Statement.Fragment;
    readonly personId: Statement.Fragment;
  },
  since: string | Statement.Fragment,
  through: string,
) => sql`SELECT created_at FROM avalon_messages
    WHERE org_id = ${scope.orgId} AND chat_id = ${scope.chatId} AND author_person_id = ${scope.personId}
      AND ${sql.literal(typedSql("avalon_messages"))} AND kind = 'text' AND status = 'posted'
      AND created_at > ${since} AND created_at <= ${through}
    ORDER BY created_at DESC LIMIT 1`;

// A preview reads a prefix of the body and its full length, and no embeds; every other column is
// the same, so a column added to messages reaches previews too.
const messageColumnsWith = (
  body: string,
  embeds: string,
) => `file_refs_json AS "storedFileRefs", ask_ref_json AS "storedAskRef", org_id AS "orgId", chat_id AS "chatId", message_id AS "messageId", seq AS "seq", change_seq AS "changeSeq", client_message_id AS "storedClientMessageId", author_role AS "authorRole", kind AS "kind", ${body}, attachments_json AS "storedAttachments", refs_json AS "storedRefs", form AS "storedForm", ${embeds}, intent AS "intent", mentions_json AS "mentions", reply_to AS "replyTo", widget_id AS "widgetId", floor_run_id AS "floorRunId", status AS "status", sent_by AS "sentBy", created_at AS "createdAt", edited_at AS "editedAt", relay_json AS "storedRelay", origin_json AS "storedOrigin", when_json AS "storedWhen", withdrawn_json AS "storedWithdrawn", (SELECT o.outside_from FROM avalon_event_outside o WHERE o.org_id = avalon_messages.org_id AND o.event_id = 'message-after-reading:' || avalon_messages.message_id) AS "storedAfterReading", (SELECT o.outside_from FROM avalon_event_outside o WHERE o.org_id = avalon_messages.org_id AND o.event_id = 'key-message:' || avalon_messages.message_id) AS "storedKeySource", lapsed_question_json AS "storedLapsedQuestion", group_manager_json AS "storedGroupManager", tool_lapsed_json AS "storedToolLapsed", CASE author_kind WHEN 'human' THEN json_object('_tag', 'human', 'personId', author_person_id, 'memberId', author_member_id)
 WHEN 'agent' THEN json_object('_tag', 'agent', 'agentId', author_agent_id, 'memberId', author_member_id,
 'ownerPersonId', author_owner_person_id, 'threadId', author_thread_id)
 ELSE json_object('_tag', author_kind) END AS author, source_wakeup_id AS "storedSourceWakeupId",
 CASE WHEN ${ordinaryTurnAskSql} THEN 1 ELSE 0 END AS "storedOrdinaryTurnAsk"`;
const messageColumns = messageColumnsWith('body AS "body"', 'embeds_json AS "storedEmbeds"');
const previewMessageColumns = messageColumnsWith(
  `substr(body, 1, ${PREVIEW_BODY_PREFIX_CHARS}) AS "body", length(body) AS "bodyLength"`,
  'NULL AS "storedEmbeds"',
);
const WidgetRow = Schema.Struct({
  ...AvalonWidget.fields,
  state: Schema.fromJsonString(AvalonWidget.fields.state),
  awaiting: Schema.fromJsonString(AvalonWidget.fields.awaiting),
  source: Schema.fromJsonString(AvalonWidget.fields.source),
  feed: Schema.fromJsonString(AvalonWidget.fields.feed),
});
const widgetColumns = `org_id AS "orgId", chat_id AS "chatId", widget_id AS "widgetId", message_id AS "messageId", widget_class AS "widgetClass", type AS "type", revision AS "revision", state_json AS "state", awaiting_json AS "awaiting", pinned_at AS "pinnedAt", closed_at AS "closedAt", updated_at AS "updatedAt", CASE WHEN source_thread_id IS NULL AND source_item_id IS NULL THEN 'null'
 ELSE json_object('threadId', source_thread_id, 'itemId', source_item_id) END AS source,
 CASE WHEN feed_kind IS NULL AND feed_key IS NULL THEN 'null'
 ELSE json_object('kind', feed_kind, 'key', feed_key) END AS feed`;
const WaitingRow = AvalonWaitingItem;
const waitingBaseColumns = `waiting_id AS "waitingId", org_id AS "orgId", person_id AS "personId", chat_id AS "chatId", message_id AS "messageId", widget_id AS "widgetId", reason AS "reason", created_at AS "createdAt", resolved_at AS "resolvedAt", resolution AS "resolution"`;
// A card's question names what is waiting, as its message (a card's body is empty) cannot.
// An agent's open question on the card adds what it does on which day unless answered.
const waitingColumns = `${waitingBaseColumns},
 (SELECT a.ask_id FROM avalon_asks a WHERE a.org_id = avalon_waiting.org_id
    AND a.widget_id = avalon_waiting.widget_id) AS "askId",
 (SELECT CASE WHEN a.recipient = 'owner_level' THEN 'Owners'
    WHEN a.due_woken_at IS NOT NULL THEN 'Due' ELSE 'Waiting' END FROM avalon_asks a
    WHERE a.org_id = avalon_waiting.org_id AND a.widget_id = avalon_waiting.widget_id) AS "status", (SELECT json_extract(g.state_json, '$.question') FROM avalon_widgets g WHERE g.widget_id = avalon_waiting.widget_id) AS "question",
 COALESCE((SELECT json_object('agent', COALESCE(l.name, a.display_name, q.agent_id),
   'default', CASE WHEN q.safe = 1 THEN q.default_label END,
   'by', strftime('%Y-%m-%dT%H:%M:%fZ', q.due_at / 1000.0, 'unixepoch'),
   'revision', g.revision,
   -- A subquery's value loses its JSON subtype, so json() keeps the options an array.
   'options', json((SELECT json_group_array(json_object('optionId', json_extract(o.value, '$.optionId'),
     'label', json_extract(o.value, '$.label'))) FROM json_each(g.state_json, '$.options') o)))
  FROM avalon_questions q JOIN avalon_widgets g ON g.widget_id = avalon_waiting.widget_id
  LEFT JOIN avalon_leads l ON l.org_id = q.org_id AND l.agent_id = q.agent_id
  LEFT JOIN avalon_agents a ON a.org_id = q.org_id AND a.agent_id = q.agent_id
  WHERE q.org_id = avalon_waiting.org_id AND q.state = 'open'
    AND (q.widget_id = avalon_waiting.widget_id OR q.raise_widget_id = avalon_waiting.widget_id)),
 (SELECT json_object('agent', a.agent_name, 'default', NULL,
   'by', strftime('%Y-%m-%dT%H:%M:%fZ', a.due_at / 1000.0, 'unixepoch'),
   'revision', g.revision,
   'options', json((SELECT json_group_array(json_object('optionId', json_extract(o.value, '$.optionId'),
     'label', json_extract(o.value, '$.label'))) FROM json_each(g.state_json, '$.options') o)))
  FROM avalon_asks a JOIN avalon_widgets g ON g.org_id = a.org_id AND g.widget_id = a.widget_id
  WHERE a.org_id = avalon_waiting.org_id AND a.widget_id = avalon_waiting.widget_id
    AND a.ending IS NULL)) AS "ask",
 (SELECT json_object('agentId', author_agent_id, 'wakeupId', source_wakeup_id)
  FROM avalon_messages WHERE org_id = avalon_waiting.org_id AND chat_id = avalon_waiting.chat_id
    AND message_id = avalon_waiting.message_id AND widget_id = avalon_waiting.widget_id
    AND avalon_waiting.reason <> 'approval' AND ${ordinaryTurnAskSql}) AS "ordinaryTurnAsk",
 (SELECT CASE WHEN json_extract(g.state_json, '$.send.action') IN ('email', 'reply') THEN 'mail'
    WHEN EXISTS (SELECT 1 FROM avalon_questions q WHERE q.org_id = g.org_id AND q.draft_json IS NOT NULL
      AND (q.widget_id = g.widget_id OR q.raise_widget_id = g.widget_id)) THEN 'draft' END
  FROM avalon_widgets g WHERE g.org_id = avalon_waiting.org_id AND g.widget_id = avalon_waiting.widget_id) AS "card",
 (SELECT json_object('detail', json_extract(g.state_json, '$.detail'),
    'askedBy', json_extract(g.state_json, '$.askedBy'), 'whileOpen', json_extract(g.state_json, '$.whileOpen'))
  FROM avalon_widgets g WHERE g.org_id = avalon_waiting.org_id AND g.widget_id = avalon_waiting.widget_id
    AND json_extract(g.state_json, '$.send') IS NULL) AS "about"`;
/**
 * `waitingColumns` with what only a reader of the asking message may see: its words, and whom a
 * mail goes to and about what. An owner-level ask's mail opens for every owner-level person.
 */
const waitingColumnsFor = (sql: SqlClient.SqlClient, viewer: Statement.Fragment) => {
  const asking = sql`avalon_messages.org_id = avalon_waiting.org_id
    AND avalon_messages.message_id = avalon_waiting.message_id
    AND avalon_messages.status <> 'deleted' AND ${personReads(sql, viewer)}`;
  return sql`${sql.literal(waitingColumns)},
 (SELECT substr(avalon_messages.body, 1, ${ASKED_BODY_CHARS}) FROM avalon_messages WHERE ${asking}) AS "asked",
 (SELECT json_object('to', json(json_extract(g.state_json, '$.send.to')),
    'subject', json_extract(g.state_json, '$.send.subject'))
  FROM avalon_widgets g WHERE g.org_id = avalon_waiting.org_id AND g.widget_id = avalon_waiting.widget_id
    AND json_extract(g.state_json, '$.send.action') IN ('email', 'reply')
    AND (EXISTS (SELECT 1 FROM avalon_messages WHERE ${asking})
      OR EXISTS (SELECT 1 FROM avalon_asks a WHERE a.org_id = g.org_id AND a.widget_id = g.widget_id
        AND a.recipient = 'owner_level'))) AS "mail"`;
};
const WaitingAskRow = Schema.Struct({
  ...AvalonWaitingItem.fields,
  askId: Schema.optional(Schema.NullOr(AvalonWaitingItem.fields.askId.schema)),
  status: Schema.optional(Schema.NullOr(AvalonWaitingItem.fields.status.schema)),
  ordinaryTurnAsk: Schema.NullOr(
    Schema.fromJsonString(AvalonWaitingItem.fields.ordinaryTurnAsk.schema),
  ),
  ask: Schema.optional(Schema.NullOr(Schema.fromJsonString(AvalonWaitingAsk))),
  card: Schema.optional(Schema.NullOr(AvalonWaitingItem.fields.card)),
  about: Schema.optional(
    Schema.NullOr(
      Schema.fromJsonString(
        Schema.Struct({
          detail: Schema.NullOr(Schema.String),
          askedBy: Schema.NullOr(Schema.String),
          whileOpen: Schema.NullOr(Schema.String),
        }),
      ),
    ),
  ),
  asked: Schema.NullOr(Schema.String),
  mail: Schema.NullOr(
    Schema.fromJsonString(
      Schema.Struct({ to: Schema.Array(Schema.String), subject: Schema.String }),
    ),
  ),
  waitsForName: Schema.optional(Schema.NullOr(Schema.String)),
});
/** The most options a waiting ask carries that apps from before this release decode. */
const OLD_APP_ASK_OPTIONS = 8;
const EXCERPT_LINES = 3;
const EXCERPT_CHARS = 300;
const ASKED_BODY_CHARS = 2_000;
const firstLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/^[\s#>*-]+/, "").trim())
    .filter((line) => line !== "")
    .slice(0, EXCERPT_LINES);
/** First lines cut to what a row holds; undefined when there are none. */
const rowText = (lines: ReadonlyArray<string>) =>
  lines.length === 0 ? undefined : cutText(lines.join("\n"), EXCERPT_CHARS, { trimEnd: true });
/** A card's first lines of what it asks about, past the asker's and while-open lines. */
const excerptOf = (about: {
  detail: string | null;
  askedBy: string | null;
  whileOpen: string | null;
}) => {
  let text = about.detail ?? "";
  for (const lead of [about.askedBy, about.whileOpen])
    if (lead !== null && text.startsWith(lead)) text = text.slice(lead.length);
  return rowText(firstLines(text));
};
const mailLines = (mail: { to: ReadonlyArray<string>; subject: string }) =>
  rowText([
    ...(mail.to.length === 0 ? [] : [`To ${cutLine(mail.to.join(", "), EXCERPT_CHARS / 2)}`]),
    ...(mail.subject.trim() === "" ? [] : [oneLine(mail.subject)]),
  ]);
const withoutNoQuestion = ({
  question,
  ask,
  ordinaryTurnAsk,
  card,
  about,
  asked,
  mail,
  waitsForName,
  askId,
  status,
  ...item
}: typeof WaitingAskRow.Type): AvalonWaitingItem => {
  const excerpt = mail !== null ? mailLines(mail) : about == null ? undefined : excerptOf(about);
  const words = question ?? (asked === null ? undefined : rowText(firstLines(asked)));
  return {
    ...item,
    ...(words === undefined ? {} : { question: words }),
    // Apps from before options were unbounded read at most 8 here, and a list event that fails
    // to decode costs them the whole chat list: past 8 the summary is left out, the card has them.
    ...(ask == null || ask.options.length > OLD_APP_ASK_OPTIONS ? {} : { ask }),
    ...(ordinaryTurnAsk === null ? {} : { ordinaryTurnAsk }),
    ...(card == null ? {} : { card }),
    ...(excerpt === undefined ? {} : { excerpt }),
    ...(askId == null ? {} : { askId }),
    ...(status == null ? {} : { status }),
    ...(waitsForName == null ? {} : { waitsFor: { personId: item.personId, name: waitsForName } }),
  };
};
const AgentThreadRow = AvalonAgentThread;
const ActiveAgentThreadRow = Schema.Struct({
  ...AvalonAgentThread.fields,
  role: AvalonAgent.fields.role,
});
const agentThreadColumns = `org_id AS "orgId", thread_id AS "threadId", agent_id AS "agentId", started_at AS "startedAt", ended_at AS "endedAt"`;
const ReadStateRow = AvalonReadState;
const readStateColumns = `org_id AS "orgId", chat_id AS "chatId", member_id AS "memberId", last_read_seq AS "lastReadSeq", answered_seq AS "answeredSeq", updated_at AS "updatedAt"`;

export const activeMemberStatement = (
  sql: SqlClient.SqlClient,
  input: ChatScope & { readonly principal: AvalonChatMember["principal"] },
) =>
  input.principal._tag === "person"
    ? sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND person_id = ${input.principal.personId} AND left_at IS NULL`
    : sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND agent_id = ${input.principal.agentId} AND left_at IS NULL`;

export class AvalonChatRepository extends Context.Service<
  AvalonChatRepository,
  {
    readonly getOrg: (input: Scope) => Effect.Effect<Option.Option<AvalonOrg>, RepositoryError>;
    readonly getPerson: (
      input: Scope & { readonly personId: AvalonPersonId },
    ) => Effect.Effect<Option.Option<AvalonPerson>, RepositoryError>;
    readonly getAgent: (
      input: Scope & { readonly agentId: AvalonAgentId },
    ) => Effect.Effect<Option.Option<typeof AgentActivityRow.Type>, RepositoryError>;
    readonly getChat: (
      input: Scope & { readonly chatId: AvalonChatId },
    ) => Effect.Effect<Option.Option<AvalonChat>, RepositoryError>;
    readonly getChatByTask: (
      input: Scope & { readonly taskRecordId: string },
    ) => Effect.Effect<Option.Option<AvalonChat>, RepositoryError>;
    readonly getMember: (
      input: Scope & { readonly memberId: AvalonMemberId },
    ) => Effect.Effect<Option.Option<AvalonChatMember>, RepositoryError>;
    readonly getMessage: (
      input: Scope & { readonly messageId: AvalonMessageId },
    ) => Effect.Effect<Option.Option<AvalonMessage>, RepositoryError>;
    readonly markLapsedQuestion: (
      input: ChatScope & {
        readonly messageId: AvalonMessageId;
        readonly personId: AvalonPersonId;
        readonly agentId: AvalonAgentId;
        readonly lapse: NonNullable<AvalonMessage["lapsedQuestion"]>;
      },
    ) => Effect.Effect<Option.Option<AvalonMessage>, RepositoryError>;
    /** The chat whose message carries a stored file, unless that message was deleted. */
    readonly attachmentChat: (
      attachmentId: string,
    ) => Effect.Effect<Option.Option<AttachmentChat>, RepositoryError>;
    /** Files on undeleted messages of one chat, with the type each was sent as. */
    readonly chatFiles: (
      input: ChatScope,
    ) => Effect.Effect<ReadonlyArray<ChatFile>, RepositoryError>;
    /** Records a file a card of this message draws, so reading it follows the message. */
    readonly attachCardFile: (
      input: ChatScope & { readonly messageId: AvalonMessageId; readonly attachmentId: string },
    ) => Effect.Effect<void, RepositoryError>;
    readonly openTaskCards: (
      input: Scope,
    ) => Effect.Effect<ReadonlyArray<AvalonWidget>, RepositoryError>;
    readonly getWidget: (
      input: Scope & { readonly widgetId: AvalonWidgetId },
    ) => Effect.Effect<Option.Option<AvalonWidget>, RepositoryError>;
    readonly getWaiting: (
      input: Scope & { readonly waitingId: AvalonWaitingId },
    ) => Effect.Effect<Option.Option<AvalonWaitingItem>, RepositoryError>;
    readonly getAgentThread: (
      input: Scope & { readonly threadId: ThreadId },
    ) => Effect.Effect<Option.Option<AvalonAgentThread>, RepositoryError>;
    readonly bootstrapIdentity: (input: {
      readonly orgName: string;
      readonly ownerHandle: string;
      readonly ownerDisplayName: string;
      readonly createdAt: IsoDateTime;
      /** The company profile a company created by this call starts with; none when absent. */
      readonly companyProfileJson?: string | undefined;
    }) => Effect.Effect<AvalonPerson, RepositoryError | AvalonIdentityBootstrapError>;
    readonly hasRunningWakeup: (
      input: Scope & {
        readonly agentId: AvalonAgentId;
        readonly threadId: ThreadId;
        readonly caller: McpThreadCaller;
      },
    ) => Effect.Effect<boolean, RepositoryError>;
    /** The running wake-up that owns the caller's active run: the turn a tool call belongs to. */
    readonly runningWakeupOf: (
      input: Scope & {
        readonly agentId: AvalonAgentId;
        readonly threadId: ThreadId;
        readonly caller: McpThreadCaller;
      },
    ) => Effect.Effect<Option.Option<AvalonWakeupId>, RepositoryError>;
    /** Whether this exact wake-up is still running for the agent's thread. */
    readonly wakeupRunning: (
      input: Scope & {
        readonly agentId: AvalonAgentId;
        readonly threadId: ThreadId;
        readonly wakeupId: AvalonWakeupId;
      },
    ) => Effect.Effect<boolean, RepositoryError>;
    readonly findAgentThread: (
      threadId: ThreadId,
    ) => Effect.Effect<Option.Option<AvalonAgentThread>, RepositoryError>;
    readonly listActiveAgentThreads: () => Effect.Effect<
      ReadonlyArray<typeof ActiveAgentThreadRow.Type>,
      RepositoryError
    >;
    readonly listAllOrgs: () => Effect.Effect<ReadonlyArray<AvalonOrg>, RepositoryError>;
    readonly listPeople: (
      input: Scope & { readonly personIds?: ReadonlyArray<AvalonPersonId> },
    ) => Effect.Effect<ReadonlyArray<AvalonPerson>, RepositoryError>;
    readonly listAgents: (
      input: Scope,
    ) => Effect.Effect<
      ReadonlyArray<AvalonAgent & { readonly retiredAt: IsoDateTime | null }>,
      RepositoryError
    >;
    readonly listChats: (
      input: Scope & { readonly chatIds?: ReadonlyArray<AvalonChatId> },
    ) => Effect.Effect<ReadonlyArray<AvalonChat>, RepositoryError>;
    readonly listMembers: (
      input: ChatScope,
    ) => Effect.Effect<ReadonlyArray<AvalonChatMember>, RepositoryError>;
    readonly listMembersInChats: (
      input: Scope & { readonly chatIds: ReadonlyArray<AvalonChatId> },
    ) => Effect.Effect<ReadonlyArray<AvalonChatMember>, RepositoryError>;
    readonly listWidgetsById: (
      input: Scope & { readonly widgetIds: ReadonlyArray<AvalonWidgetId> },
    ) => Effect.Effect<ReadonlyArray<AvalonWidget>, RepositoryError>;
    readonly previewCandidates: (
      input: Scope & {
        readonly personId: AvalonPersonId;
        readonly chatIds: ReadonlyArray<AvalonChatId>;
        readonly limit: number;
      },
    ) => Effect.Effect<ReadonlyArray<typeof PreviewCandidate.Type>, RepositoryError>;
    readonly previewMessages: (
      input: Scope & {
        readonly personId: AvalonPersonId;
        readonly messageIds: ReadonlyArray<AvalonMessageId>;
        readonly preview?: {
          readonly fullMessageIds?: ReadonlySet<AvalonMessageId>;
          readonly bodyLengths?: Map<AvalonMessageId, number>;
        };
      },
    ) => Effect.Effect<ReadonlyArray<AvalonMessage>, RepositoryError>;
    readonly peopleActivity: (
      input: Scope & { readonly chatIds: ReadonlyArray<AvalonChatId> },
    ) => Effect.Effect<
      ReadonlyArray<{ chatId: AvalonChatId; at: AvalonChat["lastMessageAt"] }>,
      RepositoryError
    >;
    readonly listMembersByPerson: (
      input: Scope & { readonly personId: AvalonPersonId },
    ) => Effect.Effect<ReadonlyArray<AvalonChatMember>, RepositoryError>;
    readonly listMembersByAgent: (
      input: Scope & { readonly agentId: AvalonAgentId },
    ) => Effect.Effect<ReadonlyArray<AvalonChatMember>, RepositoryError>;
    readonly activeMember: (
      input: ChatScope & { readonly principal: AvalonChatMember["principal"] },
    ) => Effect.Effect<Option.Option<AvalonChatMember>, RepositoryError>;
    readonly waitingForWidget: (
      input: Scope & { readonly widgetId: AvalonWidgetId },
    ) => Effect.Effect<ReadonlyArray<AvalonWaitingItem>, RepositoryError>;
    readonly approvalAtMessage: (
      input: ChatScope & { readonly messageId: AvalonMessageId },
    ) => Effect.Effect<boolean, RepositoryError>;
    readonly resume: (
      input: ChatScope & {
        readonly memberId: AvalonMemberId;
        readonly afterSeq: number;
        readonly afterChangeSeq?: number | undefined;
        readonly includeAccessStamp?: boolean;
      },
    ) => Effect.Effect<
      {
        readonly reset: boolean;
        readonly accessStamp?: string;
        /** The reset is a clear made after the caller's cursor: nothing it holds survives. */
        readonly cleared?: boolean;
        /** The chat's `last_seq` at its last clear; 0 when it never was. */
        readonly clearedSeq: number;
        readonly lastSeq: number;
        readonly lastChangeSeq: number;
        readonly messages: ReadonlyArray<AvalonMessage>;
        readonly widgets: ReadonlyArray<AvalonWidget>;
      },
      RepositoryError
    >;
    readonly listOpenWaiting: (
      input: Scope & { readonly personId: AvalonPersonId },
    ) => Effect.Effect<ReadonlyArray<AvalonWaitingItem>, RepositoryError>;
    readonly listOpenWaitingRelayedBy: (
      input: Scope & { readonly personId: AvalonPersonId },
    ) => Effect.Effect<ReadonlyArray<AvalonWaitingItem>, RepositoryError>;
    /** What waits on the owner that this viewer may see (`ownersWaiting`). */
    readonly listOwnersOpenWaiting: (
      input: Scope & { readonly personId: AvalonPersonId },
    ) => Effect.Effect<ReadonlyArray<AvalonWaitingItem>, RepositoryError>;
    /** One row of `listOwnersOpenWaiting`, by the same rule: none once she may not see it. */
    readonly getOwnersOpenWaiting: (
      input: Scope & { readonly personId: AvalonPersonId; readonly waitingId: AvalonWaitingId },
    ) => Effect.Effect<Option.Option<AvalonWaitingItem>, RepositoryError>;
    /** Whether `ownersWaiting` gives this viewer any row at all: a live co-owner or handover holder. */
    readonly seesOwnersWaiting: (
      input: Scope & { readonly personId: AvalonPersonId },
    ) => Effect.Effect<boolean, RepositoryError>;
    readonly insertOrg: (input: AvalonOrg) => Effect.Effect<void, RepositoryError>;
    readonly insertPerson: (
      input: AvalonPerson & { readonly createdAt: IsoDateTime },
    ) => Effect.Effect<void, RepositoryError>;
    readonly insertAgent: (
      input: AvalonAgent & { readonly createdAt: IsoDateTime },
    ) => Effect.Effect<void, RepositoryError>;
    readonly addMember: (
      input: AvalonChatMember & {
        readonly preserveHistory?: true;
        readonly showEarlier?: boolean | undefined;
        readonly showEarlierBy?: AvalonMemberId | undefined;
      },
    ) => Effect.Effect<AvalonChatMember, RepositoryError>;
    /** Sets an active member's mute; `null` unmutes. None when the member isn't active. */
    readonly setMute: (
      input: MemberScope & { readonly mutedUntil: IsoDateTime | null },
    ) => Effect.Effect<Option.Option<AvalonChatMember>, RepositoryError>;
    /** Pins an active member's chat at `pinnedAt` (epoch ms); `null` unpins. None when not active. */
    readonly setPin: (
      input: MemberScope & { readonly pinnedAt: number | null },
    ) => Effect.Effect<Option.Option<AvalonChatMember>, RepositoryError>;
    /** A person's role in a chat they are in; never to or from the chat's owner. */
    readonly setRole: (
      input: MemberScope & { readonly role: "member" | "guest" },
    ) => Effect.Effect<Option.Option<AvalonChatMember>, RepositoryError>;
    readonly leaveChat: (
      input: MemberScope & { readonly leftAt: IsoDateTime },
    ) => Effect.Effect<ReadonlyArray<AvalonWaitingItem>, RepositoryError>;
    readonly addApprovalWaiting: (
      input: AvalonWaitingItem & { readonly reason: "approval"; readonly widgetId: AvalonWidgetId },
    ) => Effect.Effect<boolean, RepositoryError>;
    readonly addWaiting: (input: AvalonWaitingItem) => Effect.Effect<boolean, RepositoryError>;
    readonly registerAgentThread: (
      input: AvalonAgentThread & { readonly chatId?: string | undefined },
    ) => Effect.Effect<AvalonAgentThread, RepositoryError>;
    readonly createChat: (
      input: Omit<AvalonChat, "lastSeq" | "task"> & {
        readonly directKey: typeof TrimmedNonEmptyString.Type | null;
        readonly taskRecordId?: string | null;
      },
    ) => Effect.Effect<AvalonChat, RepositoryError>;
    /** Changes a group's name, lead or archived time; fields left out stay as they are. */
    readonly updateChat: (
      input: ChatScope & {
        readonly title?: AvalonChat["title"];
        readonly leadAgentId?: AvalonAgentId | null;
        readonly defaultAnswerer?: boolean;
        readonly archivedAt?: IsoDateTime;
      },
    ) => Effect.Effect<AvalonChat, RepositoryError>;
    readonly findClientMessage: (
      input: MemberScope & {
        readonly kind: "send" | "act" | "task-card";
        readonly clientId: string;
      },
    ) => Effect.Effect<Option.Option<AvalonMessage>, RepositoryError>;
    readonly insertMessage: (input: InsertMessage) => Effect.Effect<AvalonMessage, RepositoryError>;
    /**
     * A wake-up's one reply grows by its next segment: the same lead thread's posted text, while
     * that wake-up runs. The new body keeps the old one as its start.
     */
    readonly replyCard: (
      input: ReplyScope,
    ) => Effect.Effect<AvalonMessageId | null, RepositoryError>;
    readonly extendAgentReply: (
      input: ChatScope & {
        readonly messageId: AvalonMessageId;
        readonly agentId: AvalonAgentId;
        readonly threadId: ThreadId;
        readonly wakeupId: AvalonWakeupId;
        readonly audience: WriteAudience;
        readonly body: string;
        /** The body ends with the page as stored: Avalon's own section goes before it, unshaped. */
        /** The body is the page as stored with these lines in its Money section (`avalonPageWithLines`). */
        readonly money?: ReadonlyArray<string>;
        /** Refused once anything but Avalon's own lines follows it in its chat. */
        readonly onlyIfLast?: true;
      },
    ) => Effect.Effect<AvalonMessage, RepositoryError>;
    readonly history: (
      input: Scope &
        AvalonChatHistoryInput & {
          readonly viewerMemberId?: AvalonMemberId;
          readonly viewerPerson?: {
            readonly personId: AvalonPersonId;
            readonly memberId?: AvalonMemberId | undefined;
          };
          readonly receipts?: false;
          readonly messageIds?: ReadonlyArray<AvalonMessageId>;
          /** A shared turn's read: nothing below the chat's history floor (`historyFloor`). */
          readonly fromHistoryFloor?: boolean;
        },
    ) => Effect.Effect<AvalonChatHistoryResult, RepositoryError>;
    readonly messagesAfter: (
      input: ChatScope & {
        readonly afterSeq: typeof NonNegativeInt.Type;
        readonly beforeSeq?: number;
        /** The newest `limit` in range rather than the oldest, still returned oldest first. */
        readonly latest?: boolean;
        readonly limit: number;
        readonly viewerMemberId?: AvalonMemberId;
        /** A shared turn's read: nothing below the chat's history floor (`historyFloor`). */
        readonly fromHistoryFloor?: boolean;
      },
    ) => Effect.Effect<ReadonlyArray<AvalonMessage>, RepositoryError>;
    readonly insertWidget: (
      input: Omit<AvalonWidget, "revision"> & Audience,
    ) => Effect.Effect<void, RepositoryError>;
    readonly updateWidget: (
      input: Omit<AvalonWidget, "revision" | "type" | "widgetClass" | "chatId" | "messageId"> &
        Audience & {
          readonly expectedRevision: typeof NonNegativeInt.Type;
        },
    ) => Effect.Effect<AvalonWidget, RepositoryError>;
    readonly getReadState: (
      input: MemberScope,
    ) => Effect.Effect<Option.Option<AvalonReadState>, RepositoryError>;
    /** Seen up to `seq`; with `answered`, answered up to there too. Neither mark moves back. */
    readonly markRead: (
      input: MemberScope & {
        readonly seq: typeof NonNegativeInt.Type;
        readonly updatedAt: IsoDateTime;
        readonly answered?: boolean;
      },
    ) => Effect.Effect<void, RepositoryError>;
    /**
     * Moves the member's read mark back to just before the last message that would count as
     * unread for them; the new mark, or undefined when there is none or it is there already.
     */
    readonly markUnread: (
      input: MemberScope & { readonly updatedAt: IsoDateTime },
    ) => Effect.Effect<number | undefined, RepositoryError>;
    readonly unreadCount: (input: MemberScope) => Effect.Effect<number, RepositoryError>;
    /** A task's live reference, as its chat carries it. */
    readonly taskRef: (
      input: Scope & { readonly recordId: string },
    ) => Effect.Effect<Option.Option<AvalonChatTaskRef>, RepositoryError>;
    /** `unreadCount` of each chat the person is in, by chat id. */
    readonly unreadCounts: (
      input: Scope & { readonly personId: AvalonPersonId },
    ) => Effect.Effect<ReadonlyMap<AvalonChatId, number>, RepositoryError>;
    /** The app badge: `unreadCount` summed over the chats the Chats list shows the person. */
    readonly unreadTotal: (
      input: Scope & { readonly personId: AvalonPersonId },
    ) => Effect.Effect<number, RepositoryError>;
    readonly resolveWaiting: (
      input: Scope & {
        readonly waitingId: AvalonWaitingId;
        readonly resolvedAt: IsoDateTime;
        readonly resolution: typeof TrimmedNonEmptyString.Type;
      },
    ) => Effect.Effect<boolean, RepositoryError>;
    readonly endAgentThread: (
      input: Scope & { readonly threadId: ThreadId; readonly endedAt: IsoDateTime },
    ) => Effect.Effect<boolean, RepositoryError>;
    /** How many of the chat's files a doc of its org uses: a clear leaves these. */
    readonly docKeptFiles: (input: ChatScope) => Effect.Effect<number, RepositoryError>;
    /**
     * Deletes everything said in a chat; the chat, members, read positions and `last_seq` stay.
     * Turns answering it abort, sends and proposals waiting on its cards are cancelled, and rows
     * elsewhere stop naming its messages and cards. Returns its files for the caller to delete
     * after the commit, each unless a row that stays names it (`keptFiles.ts`).
     */
    readonly clearChat: (
      input: ChatScope & { readonly clearedAt: IsoDateTime; readonly clearedAtMs: number },
    ) => Effect.Effect<
      {
        readonly lastSeq: number;
        readonly lastChangeSeq: number;
        readonly attachmentIds: ReadonlyArray<string>;
        /** The chat's files that stay because a doc uses them. */
        readonly keptFiles: number;
        /** The open items it closed. */
        readonly waiting: ReadonlyArray<AvalonWaitingItem>;
        readonly taskCards: ReadonlyArray<AvalonWidget>;
        readonly abortedWakeupIds: ReadonlyArray<AvalonWakeupId>;
        /** Leads whose queued events were dropped. */
        readonly agentIds: ReadonlyArray<AvalonAgentId>;
        readonly removedPins: boolean;
        /** Sends waiting on a Confirm here went stale. */
        readonly staleSends: boolean;
      },
      RepositoryError
    >;
  }
>()("t3/avalon/chat/AvalonChatRepository") {}

// Record validation shares the enclosing repository operation span.
const requireRecord = Effect.fnUntraced(function* <A, E, R>(
  effect: Effect.Effect<Option.Option<A>, E, R>,
) {
  const record = yield* effect;
  return Option.isSome(record)
    ? record.value
    : yield* new AvalonChatError({ reason: "not_found", message: "Avalon Flow record not found." });
});
const sameRef = (a: AvalonMessageRefInput, b: AvalonMessageRefInput | undefined): boolean => {
  if (b === undefined || a._tag !== b._tag) return false;
  if (a._tag === "doc" && b._tag === "doc")
    return a.key === b.key && a.version === b.version && a.section === b.section;
  if (a._tag === "record" && b._tag === "record") return a.key === b.key;
  if (a._tag === "space" && b._tag === "space")
    return a.space === b.space && (a.page ?? null) === (b.page ?? null);
  return false;
};
const sameRefs = (
  stored: ReadonlyArray<AvalonMessageRefInput>,
  asked: ReadonlyArray<AvalonMessageRefInput>,
) => stored.length === asked.length && stored.every((ref, index) => sameRef(ref, asked[index]));
const refRefused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

const make = Effect.gen(function* () {
  const columns = messageColumns;
  const sql = yield* SqlClient.SqlClient;
  const scopes = liveScopes(sql);
  const idsIn = (ids: ReadonlyArray<string>) =>
    sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  const historyStatus = (owner: Statement.Fragment, memberId: string | Statement.Fragment | null) =>
    sql`(${owner} OR status NOT IN ('suggested', 'dismissed') OR author_member_id = ${memberId})`;
  // Others' suggested and dismissed lines are for someone owner level now, whatever their role.
  const memberOwnerLevel = (orgId: string, chatId: string, memberId: string | null) =>
    sql`EXISTS (SELECT 1 FROM avalon_chat_members os WHERE os.org_id = ${orgId}
      AND os.chat_id = ${chatId} AND os.member_id = ${memberId} AND os.principal_kind = 'person'
      AND ${sql.literal(ownerLevelSql("os.org_id", "os.person_id"))})`;
  const linked = (...args: Parameters<typeof withLinks>) =>
    withLinks(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  // People read an agent's helper threads and entries by their names, never a link or a key.
  const named_ = (orgId: AvalonOrgId, chatId: AvalonChatId, body: string) =>
    nameThreads(orgId, chatId, body).pipe(
      Effect.flatMap((worded) => nameKeys(orgId, chatId, worded)),
      Effect.map((named) => ({
        body: named.body,
        json: named.names.length === 0 ? null : encodeNames(named.names),
      })),
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  const keepNames = (orgId: AvalonOrgId, messageId: string, json: string | null) =>
    json === null
      ? sql`DELETE FROM avalon_message_names WHERE org_id = ${orgId} AND message_id = ${messageId}`
      : sql`INSERT INTO avalon_message_names (org_id, message_id, names_json)
          VALUES (${orgId}, ${messageId}, ${json})
          ON CONFLICT (org_id, message_id) DO UPDATE SET names_json = excluded.names_json`;
  // A doc of the org shows the file, by `kin-file:` or as a generated version; docs are archived,
  // never deleted, so any doc row keeps it.
  const docUses = (orgId: AvalonOrgId) =>
    sql`(attachment_id IN (SELECT attachment_id FROM avalon_doc_files WHERE org_id = ${orgId})
      OR attachment_id IN (SELECT file_attachment_id FROM avalon_doc_versions
        WHERE org_id = ${orgId} AND file_attachment_id IS NOT NULL))`;
  /**
   * The subjects a message points at, checked in the write's transaction: a person's own
   * message, docs of this org at a version they have that everyone in the chat reads (any doc for
   * the org owner), and nothing sensitive where others read.
   */
  const resolveRefs = Effect.fnUntraced(function* (
    input: Scope & { readonly chatId: AvalonChatId },
    author: InsertMessage["author"],
    refs: ReadonlyArray<AvalonMessageRefInput>,
  ) {
    if (refs.length === 0) return [];
    if (author._tag !== "human" || (yield* CodingAgentCall) !== undefined)
      return yield* refRefused("Only a person can add a reference.");
    const owner = yield* isOrgOwner(input.orgId, author.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const readers = yield* sql<{ personId: AvalonPersonId }>`SELECT person_id AS "personId"
      FROM avalon_chat_members WHERE org_id = ${input.orgId}
      AND chat_id = ${input.chatId} AND principal_kind = 'person' AND left_at IS NULL
      ORDER BY person_id`;
    const others = readers.filter((reader) => reader.personId !== author.personId);
    const resolved: Array<AvalonMessageRef> = [];
    const view = yield* viewportRefs(
      input.orgId,
      { chatId: input.chatId, author: author.personId },
      refs,
    ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    for (const ref of refs) {
      if (ref._tag !== "doc") {
        const subject = viewportSubject(view, ref);
        if (subject === undefined)
          return yield* new AvalonChatError({
            reason: "not_found",
            message: "Avalon Flow reference not found.",
          });
        resolved.push(subject);
        continue;
      }
      const [doc] = yield* sql<{
        recordId: string;
        title: string;
        body: string;
        sensitive: number;
      }>`
        SELECT r.record_id AS "recordId", v.title, v.body, ${sensitiveNow(sql)} AS sensitive
        FROM avalon_records r JOIN avalon_doc_versions v ON v.org_id = r.org_id
          AND v.record_id = r.record_id AND v.version = ${ref.version}
        WHERE r.org_id = ${input.orgId} AND r.key = ${ref.key} AND r.register_id = 'docs'
        ORDER BY r.record_id`;
      // A teammate points only at a doc version everyone in the chat reads; one they can't is none.
      const seen =
        doc !== undefined &&
        (owner ||
          (doc.sensitive === 0 &&
            (yield* viewVersionVisible(
              input.orgId,
              readers.map((reader) => reader.personId),
              doc.recordId,
              ref.version,
            ).pipe(Effect.provideService(SqlClient.SqlClient, sql)))));
      if (doc === undefined || !seen)
        return yield* new AvalonChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      if (doc.sensitive === 1 && others.length > 0)
        return yield* refRefused("That doc is sensitive: point at it in a chat only you read.");
      const section =
        ref.section === null
          ? undefined
          : sectionsOf(doc.body).find((part) => part.id === ref.section);
      if (ref.section !== null && section === undefined)
        return yield* new AvalonChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      resolved.push({
        ...ref,
        title: doc.title,
        sectionTitle: section === undefined ? null : section.title,
      });
    }
    return resolved;
  });
  const orgOne = Effect.fn("AvalonChatRepository.getOrg")(
    function (input: Scope) {
      return SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: OrgRow,
        execute: () =>
          sql`SELECT ${sql.literal(orgColumns)} FROM avalon_orgs WHERE org_id = ${input.orgId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getOrg")),
  );
  const personOne = Effect.fn("AvalonChatRepository.getPerson")(
    function (input: Scope & { readonly personId: AvalonPersonId }) {
      return SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: PersonRow,
        execute: () =>
          sql`SELECT ${sql.literal(personColumns)} FROM avalon_people WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getPerson")),
  );
  const agentOne = Effect.fn("AvalonChatRepository.getAgent")(
    function (input: Scope & { readonly agentId: AvalonAgentId }) {
      return SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: AgentActivityRow,
        execute: () =>
          sql`SELECT ${sql.literal(agentColumns)}, retired_at AS "retiredAt", paused_at AS "pausedAt"
            FROM avalon_agents WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getAgent")),
  );
  /** Each task's live reference, as a task's chat carries it; only its viewers see the chat. */
  const taskRefs = Effect.fn("AvalonChatRepository.taskRefs")(function* (
    orgId: AvalonOrgId,
    taskIds: ReadonlyArray<string>,
  ) {
    const byId = new Map<string, AvalonChatTaskRef>();
    if (taskIds.length === 0) return byId;
    const nowMs = yield* Clock.currentTimeMillis;
    const tasks = yield* sql<{
      recordId: string;
      key: string;
      title: string;
      state: AvalonChatTaskState;
      dueAt: number | null;
      dueAllDay: number;
      closedAt: number | null;
      stepsJson: string | null;
      holderName: string | null;
      holderKind: string | null;
      holderId: string | null;
    }>`SELECT r.record_id AS "recordId", r.key, r.title, r.state,
        r.owner_kind AS "holderKind", r.owner_id AS "holderId",
        r.due_at AS "dueAt", r.due_all_day AS "dueAllDay",
        r.closed_at AS "closedAt", r.steps_json AS "stepsJson",
        CASE r.owner_kind
          WHEN 'person' THEN (SELECT p.display_name FROM avalon_people p
            WHERE p.org_id = r.org_id AND p.person_id = r.owner_id)
          ELSE (SELECT a.display_name FROM avalon_agents a
            WHERE a.org_id = r.org_id AND a.agent_id = r.owner_id)
        END AS "holderName"
      FROM avalon_records r
      WHERE r.org_id = ${orgId} AND r.record_id IN ${idsIn(taskIds)}`.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(toRepositoryError("AvalonChatRepository.taskRefs")),
    );
    for (const row of tasks) {
      const steps =
        row.stepsJson === null ? [] : Option.getOrElse(decodeTaskSteps(row.stepsJson), () => []);
      const next = steps.find((step) => !step.done);
      const closed = row.state === "done" || row.state === "dropped";
      byId.set(row.recordId, {
        key: row.key,
        title: row.title,
        state: row.state,
        dueAt: row.dueAt === null ? null : DateTime.formatIso(DateTime.makeUnsafe(row.dueAt)),
        dueAllDay: row.dueAllDay === 1,
        late: !closed && row.dueAt !== null && row.dueAt < nowMs,
        closedAt:
          row.closedAt === null ? null : DateTime.formatIso(DateTime.makeUnsafe(row.closedAt)),
        ...(steps.length === 0
          ? {}
          : { steps: { done: steps.filter((step) => step.done).length, total: steps.length } }),
        ...(row.holderName === null ? {} : { holderName: row.holderName }),
        ...(row.holderId === null
          ? {}
          : row.holderKind === "person"
            ? { holder: { _tag: "person" as const, personId: AvalonPersonId.make(row.holderId) } }
            : row.holderKind === "agent"
              ? { holder: { _tag: "agent" as const, agentId: AvalonAgentId.make(row.holderId) } }
              : {}),
        ...(next === undefined ? {} : { nextStep: next.title }),
      });
    }
    return byId;
  });

  const hydrateTasks = Effect.fnUntraced(function* (
    orgId: AvalonOrgId,
    rows: ReadonlyArray<ChatRow>,
  ): Effect.fn.Return<ReadonlyArray<AvalonChat>, RepositoryError> {
    const taskIds = [
      ...new Set(rows.flatMap((row) => (row.taskRecordId === null ? [] : [row.taskRecordId]))),
    ];
    if (taskIds.length === 0) {
      return rows.map(({ taskRecordId: _id, ...chat }) => chat);
    }
    const byId = yield* taskRefs(orgId, taskIds);
    return rows.map(({ taskRecordId, ...chat }) => {
      const task = taskRecordId === null ? undefined : byId.get(taskRecordId);
      return task === undefined ? chat : { ...chat, task };
    });
  });

  const chatOne = Effect.fn("AvalonChatRepository.getChat")(
    function* (input: Scope & { readonly chatId: AvalonChatId }) {
      const found = yield* SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: ChatRow,
        execute: () =>
          sql`SELECT ${sql.literal(chatColumns)} FROM avalon_chats WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
      if (Option.isNone(found)) return Option.none<AvalonChat>();
      const [hydrated] = yield* hydrateTasks(input.orgId, [found.value]);
      return Option.some(hydrated!);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getChat")),
  );
  const chatByTask = Effect.fn("AvalonChatRepository.getChatByTask")(
    function* (input: Scope & { readonly taskRecordId: string }) {
      const found = yield* SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: ChatRow,
        execute: () =>
          sql`SELECT ${sql.literal(chatColumns)} FROM avalon_chats WHERE org_id = ${input.orgId} AND task_record_id = ${input.taskRecordId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
      if (Option.isNone(found)) return Option.none<AvalonChat>();
      const [hydrated] = yield* hydrateTasks(input.orgId, [found.value]);
      return Option.some(hydrated!);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getChatByTask")),
  );
  const memberOne = Effect.fn("AvalonChatRepository.getMember")(
    function (input: Scope & { readonly memberId: AvalonMemberId }) {
      return SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: MemberRow,
        execute: () =>
          sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members WHERE org_id = ${input.orgId} AND member_id = ${input.memberId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getMember")),
  );
  const messageOne = Effect.fn("AvalonChatRepository.getMessage")(
    function (input: Scope & { readonly messageId: AvalonMessageId }) {
      return SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: MessageRow,
        execute: () =>
          sql`SELECT ${sql.literal(columns)} FROM avalon_messages WHERE org_id = ${input.orgId} AND message_id = ${input.messageId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getMessage")),
  );
  const attachmentChat = Effect.fn("AvalonChatRepository.attachmentChat")(
    function (attachmentId: string) {
      return SqlSchema.findOneOption({
        Request: Schema.String,
        Result: AttachmentChat,
        execute: (id) =>
          sql`SELECT a.org_id AS "orgId", a.chat_id AS "chatId", a.message_id AS "messageId" FROM avalon_message_attachments a
 JOIN avalon_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id
 WHERE a.attachment_id = ${id} AND m.status <> 'deleted'`,
      })(attachmentId).pipe(NodeSqliteClient.readOnly);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.attachmentChat")),
  );
  const widgetOne = Effect.fn("AvalonChatRepository.getWidget")(
    function (input: Scope & { readonly widgetId: AvalonWidgetId }) {
      return SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: WidgetRow,
        execute: () =>
          sql`SELECT ${sql.literal(widgetColumns)} FROM avalon_widgets WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getWidget")),
  );
  const waitingOne = Effect.fn("AvalonChatRepository.getWaiting")(
    function (input: Scope & { readonly waitingId: AvalonWaitingId }) {
      return SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: WaitingAskRow,
        execute: () =>
          sql`SELECT ${waitingColumnsFor(sql, sql`avalon_waiting.person_id`)} FROM avalon_waiting WHERE org_id = ${input.orgId} AND waiting_id = ${input.waitingId}`,
      })(input).pipe(NodeSqliteClient.readOnly, Effect.map(Option.map(withoutNoQuestion)));
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getWaiting")),
  );
  const ownerLevelViewer = (input: Scope & { readonly personId: AvalonPersonId }) =>
    sql`EXISTS (SELECT 1 FROM avalon_people v WHERE v.org_id = ${input.orgId}
      AND v.person_id = ${input.personId} AND v.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("v"))})`;
  const seesHandovers = (input: Scope & { readonly personId: AvalonPersonId }) =>
    sql`EXISTS (SELECT 1 FROM avalon_handovers h JOIN avalon_people v USING (org_id, person_id)
      WHERE h.org_id = ${input.orgId} AND h.person_id = ${input.personId} AND v.removed_at IS NULL
        AND h.thing IN ('books', 'company', 'people', 'connections'))`;
  /**
   * Each owner-level person sees the others' rows, owner and co-owner alike; a name marks only a
   * row waiting on that one person. A holder sees only an ask addressed to that handover.
   */
  const ownersWaiting = (input: Scope & { readonly personId: AvalonPersonId }) =>
    sql`SELECT ${waitingColumnsFor(sql, sql`${input.personId}`)},
        (SELECT p.display_name FROM avalon_people p WHERE p.org_id = avalon_waiting.org_id
          AND p.person_id = avalon_waiting.person_id
          AND NOT EXISTS (SELECT 1 FROM avalon_asks a WHERE a.org_id = avalon_waiting.org_id
            AND a.widget_id = avalon_waiting.widget_id AND a.recipient = 'owner_level'))
          AS "waitsForName"
      FROM avalon_waiting
      WHERE org_id = ${input.orgId} AND resolved_at IS NULL AND reason <> 'mention'
        AND person_id <> ${input.personId} AND (${ownerLevelViewer(input)} OR EXISTS (
          SELECT 1 FROM avalon_asks a JOIN avalon_handovers h ON h.org_id = a.org_id
            AND h.thing = json_extract(a.request_key, '$[4]')
          JOIN avalon_people v ON v.org_id = h.org_id AND v.person_id = h.person_id
          WHERE a.org_id = avalon_waiting.org_id AND a.widget_id = avalon_waiting.widget_id
            AND a.recipient = 'owner_level' AND v.person_id = ${input.personId} AND v.removed_at IS NULL
            AND (h.thing <> 'connections' OR EXISTS (
              SELECT 1 FROM avalon_connection_asks k
              JOIN avalon_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
              JOIN avalon_connection_tools t ON t.org_id = k.org_id AND t.connection_id = k.connection_id
                AND t.tool_name = k.tool_name AND t.pin_digest = k.pin_digest
              WHERE k.org_id = a.org_id AND k.widget_id = a.widget_id AND c.teammates_allowed = 1
                AND c.removed_at IS NULL AND t.removed_at IS NULL AND t.mode = 'ask'
                AND json_extract(t.owner_marks_json, '$.audience') IS NOT 'owner_only'))))
        AND NOT EXISTS (SELECT 1 FROM avalon_asks a WHERE a.org_id = avalon_waiting.org_id
          AND a.widget_id = avalon_waiting.widget_id AND a.recipient = 'person')
        AND EXISTS (SELECT 1 FROM avalon_people o WHERE o.org_id = avalon_waiting.org_id
          AND o.person_id = avalon_waiting.person_id AND o.removed_at IS NULL
          AND ${sql.literal(isOwnerLevelSql("o"))})
        AND EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = avalon_waiting.org_id
          AND m.chat_id = avalon_waiting.chat_id AND m.person_id = avalon_waiting.person_id
          AND m.left_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM avalon_waiting mine JOIN avalon_chat_members mm
            ON mm.org_id = mine.org_id AND mm.chat_id = mine.chat_id
              AND mm.person_id = mine.person_id AND mm.left_at IS NULL
          WHERE mine.org_id = avalon_waiting.org_id AND mine.person_id = ${input.personId}
            AND mine.resolved_at IS NULL
            AND COALESCE(mine.widget_id, mine.message_id)
              = COALESCE(avalon_waiting.widget_id, avalon_waiting.message_id))`;
  const agentThreadOne = Effect.fn("AvalonChatRepository.getAgentThread")(
    function (input: Scope & { readonly threadId: ThreadId }) {
      return SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: AgentThreadRow,
        execute: () =>
          sql`SELECT ${sql.literal(agentThreadColumns)} FROM avalon_agent_threads WHERE org_id = ${input.orgId} AND thread_id = ${input.threadId}`,
      })(input).pipe(NodeSqliteClient.readOnly);
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.getAgentThread")),
  );
  const runningWakeupOf = Effect.fn("AvalonChatRepository.runningWakeupOf")(
    function* (
      input: Scope & {
        readonly agentId: AvalonAgentId;
        readonly threadId: ThreadId;
        readonly caller: McpThreadCaller;
      },
    ) {
      if (input.caller.subagent === true || input.caller.threadId !== input.threadId)
        return Option.none<AvalonWakeupId>();
      const rows = yield* wakeupOfActiveRun(
        sql,
        input.threadId,
        sql`w.org_id = ${input.orgId} AND w.agent_id = ${input.agentId}`,
      );
      const row = rows[0];
      return row === undefined
        ? Option.none<AvalonWakeupId>()
        : Option.some(AvalonWakeupId.make(row.wakeupId));
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.runningWakeupOf")),
  );
  const hasRunningWakeup = (input: Parameters<typeof runningWakeupOf>[0]) =>
    runningWakeupOf(input).pipe(Effect.map(Option.isSome));
  // A post naming no turn is the turn's whose tool call it runs in, found by the call's own thread:
  // Avalon's own cards borrow other threads. A delegated child's call is no turn's.
  const callingThread = (given?: McpThreadCaller) =>
    Effect.map(Effect.serviceOption(McpInvocationContext), (scope) => {
      const thread = given ?? Option.getOrUndefined(scope)?.thread;
      return thread === undefined || thread.subagent === true ? undefined : thread.threadId;
    });
  const wakeupRunning = Effect.fn("AvalonChatRepository.wakeupRunning")(
    function* (
      input: Scope & { agentId: AvalonAgentId; threadId: ThreadId; wakeupId: AvalonWakeupId },
    ) {
      const rows = yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${input.orgId}
        AND wakeup_id = ${input.wakeupId} AND agent_id = ${input.agentId}
        AND thread_id = ${input.threadId} AND status = 'running' ORDER BY wakeup_id LIMIT 1`;
      return rows.length > 0;
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.wakeupRunning")),
  );
  // A check-in or routine's own turn reads as a brief. The morning and weekly brief's turn has one
  // page ("page"): the first text it stores in its owner's chat; all else it stores is ordinary.
  const briefForm = Effect.fn("AvalonChatRepository.briefForm")(function* (input: {
    orgId: AvalonOrgId;
    chatId: AvalonChatId;
    messageId: AvalonMessageId;
    wakeupId?: AvalonWakeupId | undefined;
    audience: WriteAudience;
    kind: AvalonMessage["kind"];
    author: AvalonMessage["author"];
  }) {
    if (
      input.author._tag !== "agent" ||
      input.kind !== "text" ||
      input.wakeupId === undefined ||
      input.audience === "chat"
    )
      return null;
    const [brief] = yield* sql<{ page: number; lane: number }>`SELECT
        json_extract(e.json, '$.checkIn.scheduleId') IN ('checkin-morning', 'checkin-weekly') AS page,
        EXISTS (SELECT 1 FROM avalon_leads l WHERE l.org_id = e.org_id AND l.agent_id = e.agent_id
          AND l.owner_chat_id = ${input.chatId}) AS lane
      FROM avalon_events e WHERE e.org_id = ${input.orgId} AND e.wakeup_id = ${input.wakeupId}
        AND ((e.tag = 'pulse' AND json_extract(e.json, '$.checkIn') IS NOT NULL)
          OR (e.tag = 'routine' AND json_extract(e.json, '$.routine') IN ('morning_brief', 'evening_summary')))
        AND NOT EXISTS (SELECT 1 FROM avalon_events m WHERE m.org_id = e.org_id
          AND m.wakeup_id = e.wakeup_id AND m.tag = 'chat.message')
      ORDER BY e.event_id LIMIT 1`;
    if (brief === undefined) return null;
    if (brief.page !== 1) return "brief" as const;
    if (brief.lane !== 1) return null;
    const earlier = yield* sql`SELECT 1 FROM avalon_messages m
      WHERE m.org_id = ${input.orgId} AND m.chat_id = ${input.chatId}
        AND m.posting_wakeup_id = ${input.wakeupId}
        AND m.kind = 'text' AND m.body <> '' AND m.status = 'posted'
        AND m.message_id <> ${input.messageId}
      LIMIT 1`;
    if (earlier.length > 0) return null;
    // Beside the turn's own page (`avalon_visual`) the text is its takeaway and keeps no heading.
    const page = yield* sql`SELECT 1 FROM avalon_turn_figures WHERE org_id = ${input.orgId}
      AND wakeup_id = ${input.wakeupId} AND chat_id = ${input.chatId} AND kind = 'visual'
      AND message_id IS NULL LIMIT 1`;
    return page.length > 0 ? ("brief" as const) : ("page" as const);
  });
  /** The stored form and body: the brief's page, or a card's empty message it joins, opens headed. */
  const briefed = (form: "page" | "brief" | null, body: string, prior = "") => ({
    form: form === "page" ? ("brief" as const) : form,
    body: form === "page" && prior === "" ? avalonAsPage(body) : body,
  });
  const replyCard = Effect.fn("AvalonChatRepository.replyCard")(
    function* (input: ReplyScope) {
      const cards = yield* sql<{ id: AvalonMessageId; eligible: number }>`SELECT m.message_id AS id,
          (m.body = '' AND m.status = 'posted' AND m.kind = 'text' AND w.type <> 'approval'
            -- Only the card's own answers may follow it: a quick tap keeps its lead-in above it.
            AND NOT EXISTS (SELECT 1 FROM avalon_messages a WHERE a.org_id = m.org_id
              AND a.chat_id = m.chat_id AND a.seq > m.seq
              AND NOT (a.kind = 'widget_action' AND a.widget_id IS m.widget_id))) AS eligible
        FROM avalon_messages m
        JOIN avalon_widgets w ON w.org_id = m.org_id AND w.widget_id = m.widget_id
        WHERE m.org_id = ${input.orgId} AND m.chat_id = ${input.chatId}
          AND m.author_agent_id = ${input.agentId} AND m.author_thread_id = ${input.threadId}
          -- A card Avalon posted for the turn (avalon_ask) is its own message: no reply joins it.
          AND m.source_wakeup_id = ${input.wakeupId} AND m.message_id NOT LIKE ${`${STORED_ID.serverPost}%`}
        LIMIT 2`;
      if (cards.length === 1 && cards[0]?.eligible === 1) return cards[0].id;
      if (cards.length > 0) yield* Effect.logDebug("Avalon skipped joining a reply to its card");
      return null;
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.replyCard")),
  );
  const placeFigures = Effect.fn("AvalonChatRepository.placeFigures")(function* (
    input: ReplyScope & {
      readonly body: string;
      readonly previous?: AvalonMessage;
      readonly namedOnly?: boolean;
    },
  ) {
    const prior = input.previous?.body ?? "";
    const existing: ReadonlyArray<AvalonMessageEmbed> = [
      ...(input.previous?.embeds ?? []),
      ...(input.previous?.ui ?? []),
    ];
    const figures = yield* decodeFigures(
      yield* sql`SELECT figure_id AS id, embed_json AS embed, attachment_id AS "attachmentId"
      FROM avalon_turn_figures WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}
        AND agent_id = ${input.agentId} AND chat_id = ${input.chatId} AND message_id IS NULL
        AND kind <> 'picture'
      ORDER BY created_at, rowid`,
    );
    const pictures =
      input.namedOnly === true
        ? []
        : yield* decodePictures(
            yield* sql`SELECT figure_id AS id, embed_json AS picture, attachment_id AS "attachmentId"
      FROM avalon_turn_figures WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}
        AND agent_id = ${input.agentId} AND chat_id = ${input.chatId} AND message_id IS NULL
        AND kind = 'picture'
      ORDER BY created_at, rowid`,
          );
    const tail = input.body
      .slice(prior.length)
      .replace(/^([ ]{0,3}(?:`{3,}|~{3,})[ \t]*)(?:avalon|kin)_(?:chart|visual|ui)\b/gm, "$1text");
    const candidates = new Map(figures.map((figure) => [figure.id, figure]));
    let body = prior + tail.replace(figureToken, (_token, title: string) => title);
    const placed = new Map<string, typeof StoredFigure.Type>();
    // What one message holds; the rest stay staged and follow the reply in messages of their own.
    const room = AVALON_MESSAGE_FIGURES_MAX - existing.length;
    const pagesRoom =
      AVALON_MESSAGE_PAGES_MAX - existing.filter((embed) => embed._tag === "visual").length;
    const pages = () => [...placed.values()].filter((one) => one.embed._tag === "visual").length;
    const uiRoom = AVALON_MESSAGE_UI_MAX - existing.filter(isAvalonUiRef).length;
    const uis = () => [...placed.values()].filter((one) => one.embed._tag === "ui").length;
    const accept = (next: string, figure: typeof StoredFigure.Type) => {
      if (
        placed.size >= room ||
        (figure.embed._tag === "visual" && pages() >= pagesRoom) ||
        (figure.embed._tag === "ui" && uis() >= uiRoom) ||
        !avalonMessageBlocks(next).some((block) => block.content === figure.id)
      )
        return false;
      body = next;
      placed.set(figure.id, figure);
      return true;
    };
    let at = prior.length;
    for (const line of tail.split("\n")) {
      const stripped = line.replace(figureToken, (_token, title: string) => title);
      const token = [...line.trim().matchAll(figureToken)][0];
      const figure = token?.[0] === line.trim() ? candidates.get(token?.[2] ?? "") : undefined;
      const block = figure === undefined ? "" : figureBlock(figure);
      const next =
        figure !== undefined &&
        !placed.has(figure.id) &&
        accept(body.slice(0, at) + block + body.slice(at + stripped.length), figure);
      at += (next ? block.length : stripped.length) + 1;
    }
    if (input.namedOnly !== true)
      for (const figure of figures)
        if (!placed.has(figure.id))
          accept(`${body}${body === "" ? "" : "\n\n"}${figureBlock(figure)}`, figure);
    const ordered = avalonMessageBlocks(body).flatMap((block) => {
      const figure = placed.get(block.content);
      return figure === undefined ? [] : [figure];
    });
    return {
      body,
      embeds: [...existing, ...ordered.map(placedEmbed)],
      figures: [...ordered, ...pictures],
      pictures: pictures.map((one) => one.picture),
    };
  });
  /** Each picture's doc version as the reply's chip, titled as stored; one that isn't there is none. */
  const pictureRefsOf = Effect.fn("AvalonChatRepository.pictureRefsOf")(function* (
    orgId: AvalonOrgId,
    docs: ReadonlyArray<PictureDoc>,
  ) {
    const refs: Array<AvalonMessageRef> = [];
    for (const doc of docs) {
      const [row] = yield* sql<{ title: string }>`SELECT v.title FROM avalon_records r
        JOIN avalon_doc_versions v ON v.org_id = r.org_id AND v.record_id = r.record_id
          AND v.version = ${doc.version}
        WHERE r.org_id = ${orgId} AND r.key = ${doc.key} AND r.register_id = 'docs'
        ORDER BY r.record_id`;
      if (row === undefined)
        return yield* new AvalonChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      refs.push({
        _tag: "doc",
        key: doc.key,
        version: doc.version,
        section: null,
        title: row.title,
        sectionTitle: null,
      });
    }
    return refs;
  });
  /** The pictures placed on a message: their images and their docs' versions. */
  const drawnOn = Effect.fn("AvalonChatRepository.drawnOn")(function* (
    orgId: AvalonOrgId,
    messageId: AvalonMessageId,
  ) {
    const rows = yield* decodePictures(
      yield* sql`SELECT figure_id AS id, embed_json AS picture, attachment_id AS "attachmentId"
        FROM avalon_turn_figures WHERE org_id = ${orgId} AND message_id = ${messageId}
          AND kind = 'picture' ORDER BY created_at, rowid`,
    );
    return {
      attachments: new Set(rows.map((row) => row.picture.attachment.id)),
      refs: new Set(rows.map((row) => `${row.picture.doc.key}@${row.picture.doc.version}`)),
    };
  });
  /** A message's chips with these added once each, up to the cap. */
  const withRefs = (
    existing: ReadonlyArray<AvalonMessageRef>,
    added: ReadonlyArray<AvalonMessageRef>,
  ) =>
    [
      ...existing,
      ...added.filter(
        (ref) =>
          !existing.some((one) => {
            if (one._tag !== ref._tag) return false;
            if (one._tag === "doc" && ref._tag === "doc")
              return one.key === ref.key && one.version === ref.version;
            if (one._tag === "record" && ref._tag === "record") return one.key === ref.key;
            if (one._tag === "space" && ref._tag === "space")
              return one.space === ref.space && (one.page ?? null) === (ref.page ?? null);
            return false;
          }),
      ),
    ].slice(0, AVALON_MESSAGE_REFS_CAP);
  const keepFigures = Effect.fn("AvalonChatRepository.keepFigures")(function* (
    input: ChatScope & { readonly messageId: AvalonMessageId },
    figures: ReadonlyArray<{ readonly id: string; readonly attachmentId: string | null }>,
  ) {
    for (const figure of figures) {
      yield* sql`UPDATE avalon_turn_figures SET message_id = ${input.messageId}
        WHERE org_id = ${input.orgId} AND figure_id = ${figure.id} AND message_id IS NULL`;
      if (figure.attachmentId !== null)
        yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
          VALUES (${figure.attachmentId}, ${input.orgId}, ${input.chatId}, ${input.messageId})`;
    }
  });
  // Inside the write's transaction, so a join commits wholly before or after this write.
  const ownerOnly = Effect.fn("AvalonChatRepository.ownerOnly")(function* (
    audience: WriteAudience,
    input: ChatScope,
  ) {
    if (audience === "owner" && (yield* chatShared(sql, input)))
      return yield* new AvalonChatError({ reason: "not_allowed", message: PRIVATE_WRITE_REFUSED });
  });
  const validateWidgetReferences = Effect.fn("AvalonChatRepository.validateWidgetReferences")(
    function* (input: Pick<AvalonWidget, "orgId" | "chatId" | "awaiting" | "source">) {
      for (const personId of input.awaiting) {
        yield* requireRecord(personOne({ orgId: input.orgId, personId }));
        yield* requireRecord(
          SqlSchema.findOneOption({
            Request: Schema.Unknown,
            Result: MemberRow,
            execute: () => sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND person_id = ${personId} AND left_at IS NULL`,
          })(input),
        );
      }
      if (input.source !== null) {
        const thread = yield* requireRecord(
          agentThreadOne({ orgId: input.orgId, threadId: input.source.threadId }),
        );
        yield* requireRecord(
          SqlSchema.findOneOption({
            Request: Schema.Unknown,
            Result: MemberRow,
            execute: () => sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND agent_id = ${thread.agentId}`,
          })(input),
        );
      }
    },
  );
  const addWaiting = Effect.fn("AvalonChatRepository.addWaiting")(
    function* (input: AvalonWaitingItem, approval: boolean) {
      if (input.resolvedAt !== null || input.resolution !== null)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "New waiting items must be open.",
        });
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* requireRecord(chatOne(input));
          yield* requireRecord(personOne(input));
          yield* requireRecord(
            SqlSchema.findOneOption({
              Request: Schema.Unknown,
              Result: MemberRow,
              execute: () => sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND person_id = ${input.personId} AND left_at IS NULL`,
            })(input),
          );
          if (input.messageId !== null) {
            const message = yield* requireRecord(
              messageOne({ orgId: input.orgId, messageId: input.messageId }),
            );
            if (message.chatId !== input.chatId)
              return yield* new AvalonChatError({
                reason: "not_found",
                message: "Avalon Flow record not found.",
              });
          }
          if (input.widgetId !== null) {
            const widget = yield* requireRecord(
              widgetOne({ orgId: input.orgId, widgetId: input.widgetId }),
            );
            if (widget.chatId !== input.chatId)
              return yield* new AvalonChatError({
                reason: "not_found",
                message: "Avalon Flow record not found.",
              });
          }
          const approvalWidgets =
            yield* sql`SELECT widget_id FROM avalon_widgets WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND type = 'approval' AND (widget_id = ${input.widgetId} OR message_id = ${input.messageId} OR message_id IN (SELECT message_id FROM avalon_widgets WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND widget_id = ${input.widgetId})) ORDER BY widget_id`;
          if (
            approval
              ? input.reason !== "approval" ||
                input.widgetId === null ||
                (yield* requireRecord(widgetOne({ orgId: input.orgId, widgetId: input.widgetId })))
                  .type !== "approval"
              : input.reason === "approval" || approvalWidgets.length > 0
          )
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "Chat operation not allowed.",
            });
          const existing = yield* SqlSchema.findOneOption({
            Request: Schema.Unknown,
            Result: WaitingRow,
            execute: () =>
              sql`SELECT ${sql.literal(waitingBaseColumns)} FROM avalon_waiting WHERE waiting_id = ${input.waitingId}`,
          })(input);
          if (Option.isSome(existing)) {
            if (existing.value.orgId !== input.orgId)
              return yield* new AvalonChatError({
                reason: "not_found",
                message: "Avalon Flow record not found.",
              });
            if (
              !(
                [
                  "orgId",
                  "personId",
                  "chatId",
                  "messageId",
                  "widgetId",
                  "reason",
                  "createdAt",
                ] as const
              ).every((key) => existing.value[key] === input[key])
            )
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: "Avalon Flow waiting identity conflict.",
              });
            return true;
          }
          const inserted =
            yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, message_id, widget_id, reason, created_at, resolved_at, resolution) VALUES (${input.waitingId}, ${input.orgId}, ${input.personId}, ${input.chatId}, ${input.messageId}, ${input.widgetId}, ${input.reason}, ${input.createdAt}, ${input.resolvedAt}, ${input.resolution}) ON CONFLICT (widget_id, person_id) WHERE resolved_at IS NULL AND widget_id IS NOT NULL DO NOTHING RETURNING waiting_id`;
          return inserted.length > 0;
        }),
      );
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.addWaiting")),
  );
  // A card with no words of its own, once closed (answered, replaced, run out), is Avalon's status
  // of it, not a message: it leaves the unread count. A card that carries words still counts. Avalon's
  // notice leaves it once what it waited on is resolved (the trouble is over).
  const notStatusLine = sql`NOT ${computerNotice(sql)} AND NOT (avalon_messages.body = '' AND EXISTS (SELECT 1 FROM avalon_widgets w
 WHERE w.org_id = avalon_messages.org_id AND w.message_id = avalon_messages.message_id
 AND w.closed_at IS NOT NULL))
 AND NOT (avalon_messages.author_kind = 'system' AND EXISTS (SELECT 1 FROM avalon_waiting n
 WHERE n.org_id = avalon_messages.org_id AND n.message_id = avalon_messages.message_id
 AND n.widget_id IS NULL AND n.resolved_at IS NOT NULL))`;
  // `unreadCount` for each of a person's chats in one read, each from its own member row's join.
  const unreadByChat = Effect.fn("AvalonChatRepository.unreadByChat")(function* (
    input: Scope & { readonly personId: AvalonPersonId },
    chats: Statement.Fragment,
  ) {
    const rows = yield* sql<{
      chatId: AvalonChatId;
      count: number;
      teamId: string | null;
      taskRecordId: string | null;
    }>`SELECT m.chat_id AS "chatId",
 COUNT(avalon_messages.message_id) AS count, c.team_id AS "teamId", c.task_record_id AS "taskRecordId"
 FROM avalon_chat_members m JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
 LEFT JOIN avalon_messages ON avalon_messages.org_id = m.org_id AND avalon_messages.chat_id = m.chat_id
 AND avalon_messages.status = 'posted' AND avalon_messages.silent = 0 AND ${notStatusLine}
 AND (avalon_messages.author_member_id IS NULL OR avalon_messages.author_member_id != m.member_id)
 AND ${readableFrom(sql, input.orgId, sql`COALESCE(m.joined_seq, 0)`)}
 AND avalon_messages.seq > COALESCE((SELECT r.last_read_seq FROM avalon_read_state r WHERE r.org_id = m.org_id
 AND r.chat_id = m.chat_id AND r.member_id = m.member_id), 0)
 WHERE m.org_id = ${input.orgId} AND m.person_id = ${input.personId} AND m.principal_kind = 'person'
 AND m.left_at IS NULL AND ${chats}
 GROUP BY m.chat_id ORDER BY m.chat_id`;
    const invoices = yield* visibleInvoiceIds(input.orgId, input.personId, rows).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const taskRecordIds = rows.flatMap((row) =>
      row.taskRecordId === null ? [] : [row.taskRecordId],
    );
    const seenTasks =
      taskRecordIds.length === 0
        ? undefined
        : yield* personVisibleTaskRecords(input.orgId, input.personId, taskRecordIds).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
    const visible: Array<{ readonly chatId: AvalonChatId; readonly count: number }> = [];
    for (const row of rows) {
      const invoiceId = avalonInvoiceChatRecordId(row.teamId);
      if (invoiceId !== null && !invoices.has(invoiceId)) continue;
      if (row.taskRecordId !== null && !seenTasks?.has(row.taskRecordId)) continue;
      visible.push({ chatId: row.chatId, count: row.count });
    }
    return visible;
  }, NodeSqliteClient.readOnly);
  const unreadCount = Effect.fn("AvalonChatRepository.unreadCount")(
    function* (input: MemberScope) {
      const [taskAccess] = yield* sql<{
        teamId: string | null;
        taskRecordId: string | null;
        personId: string | null;
      }>`SELECT c.team_id AS "teamId", c.task_record_id AS "taskRecordId", m.person_id AS "personId"
        FROM avalon_chats c
        JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
        WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.chatId}
          AND m.member_id = ${input.memberId} AND m.principal_kind = 'person'
        LIMIT 1`.pipe(NodeSqliteClient.readOnly);
      if (
        taskAccess?.personId != null &&
        (taskAccess.taskRecordId !== null ||
          avalonInvoiceChatRecordId(taskAccess.teamId) !== null) &&
        !(yield* sightOf(
          {
            _tag: "person",
            orgId: input.orgId,
            personId: AvalonPersonId.make(taskAccess.personId),
          },
          taskAccess.teamId,
          taskAccess.taskRecordId,
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql), NodeSqliteClient.readOnly))
      )
        return 0;
      const row = yield* SqlSchema.findOneOption({
        Request: Schema.Unknown,
        Result: Schema.Struct({ count: NonNegativeInt }),
        execute:
          () => sql`SELECT COUNT(*) AS count FROM avalon_messages WHERE org_id = ${input.orgId}
 AND chat_id = ${input.chatId} AND status = 'posted' AND silent = 0 AND ${notStatusLine}
 AND (author_member_id IS NULL OR author_member_id != ${input.memberId})
 AND ${readableBy(sql, input.orgId, input.memberId)}
 AND seq > COALESCE((SELECT last_read_seq FROM avalon_read_state WHERE org_id = ${input.orgId}
 AND chat_id = ${input.chatId} AND member_id = ${input.memberId}), 0)`,
      })(input).pipe(NodeSqliteClient.readOnly);
      return Option.isSome(row) ? row.value.count : 0;
    },
    Effect.mapError(toRepositoryError("AvalonChatRepository.unreadCount")),
  );
  return AvalonChatRepository.of({
    hasRunningWakeup,
    runningWakeupOf,
    wakeupRunning,
    getOrg: orgOne,
    getPerson: personOne,
    getAgent: agentOne,
    getChat: chatOne,
    getChatByTask: chatByTask,
    getMember: memberOne,
    getMessage: messageOne,
    markLapsedQuestion: Effect.fn("AvalonChatRepository.markLapsedQuestion")(
      function* (input) {
        const changed = yield* sql`UPDATE avalon_messages SET
            lapsed_question_json = json_object('question', ${input.lapse.question}, 'at', ${input.lapse.at})
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
            AND message_id = ${input.messageId} AND author_agent_id = ${input.agentId}
            AND status = 'posted'
            AND EXISTS (SELECT 1 FROM avalon_chat_members
              WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
                AND person_id = ${input.personId} AND left_at IS NULL)
          RETURNING message_id`;
        return changed.length === 0 ? Option.none() : yield* messageOne(input);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.markLapsedQuestion")),
    ),
    attachmentChat,
    chatFiles: Effect.fn("AvalonChatRepository.chatFiles")(
      function (input) {
        return SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: ChatFile,
          execute: () => sql`SELECT a.attachment_id AS "attachmentId", a.message_id AS "messageId",
   (SELECT json_extract(j.value, '$.mimeType') FROM json_each(COALESCE(m.attachments_json, '[]')) j
     WHERE json_extract(j.value, '$.id') = a.attachment_id) AS "mimeType"
 FROM avalon_message_attachments a
 JOIN avalon_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id
 WHERE a.org_id = ${input.orgId} AND a.chat_id = ${input.chatId} AND m.status <> 'deleted'
 ORDER BY a.attachment_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.chatFiles")),
    ),
    attachCardFile: Effect.fn("AvalonChatRepository.attachCardFile")(
      function* (input) {
        const message = yield* requireRecord(messageOne(input));
        if (message.chatId !== input.chatId)
          return yield* new AvalonChatError({
            reason: "not_found",
            message: "Avalon Flow record not found.",
          });
        yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
 VALUES (${input.attachmentId}, ${input.orgId}, ${input.chatId}, ${input.messageId})`;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.attachCardFile")),
    ),
    openTaskCards: Effect.fn("AvalonChatRepository.openTaskCards")(
      (input) =>
        SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: WidgetRow,
          execute: () =>
            sql`SELECT ${sql.literal(widgetColumns)} FROM avalon_widgets WHERE org_id = ${input.orgId} AND type = 'task' AND closed_at IS NULL ORDER BY widget_id`,
        })(input),
      Effect.mapError(toRepositoryError("AvalonChatRepository.openTaskCards")),
    ),
    getWidget: widgetOne,
    getWaiting: waitingOne,
    getAgentThread: agentThreadOne,
    bootstrapIdentity: Effect.fn("AvalonChatRepository.bootstrapIdentity")(
      function* (input) {
        const orgId = defaultOrgId;
        const personId = defaultOwnerId;
        const inserted = yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
 SELECT ${orgId}, ${input.orgName}, ${input.createdAt} WHERE NOT EXISTS (SELECT 1 FROM avalon_orgs)
 ON CONFLICT (org_id) DO NOTHING RETURNING org_id`;
        if (inserted.length > 0) {
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, github_login, created_at, access)
 VALUES (${personId}, ${orgId}, ${input.ownerHandle}, ${input.ownerDisplayName}, NULL, ${input.createdAt}, 'owner')
 ON CONFLICT (person_id) DO NOTHING RETURNING person_id`;
          yield* scopes.syncMemberships(orgId);
          if (input.companyProfileJson !== undefined)
            yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
   updated_by_kind, updated_by_id)
 VALUES (${orgId}, ${input.companyProfileJson}, 1, 0, 'person', ${personId})
 ON CONFLICT (org_id) DO NOTHING`;
        }
        // Never infer ownership from a handle or whichever person happens to sort first.
        const org = yield* orgOne({ orgId });
        if (Option.isNone(org))
          return yield* new AvalonIdentityBootstrapError({
            message: `Avalon Flow tables contain an unknown org instead of reserved org \`${STORED_ID.defaultOrg}\`; restore the reserved identity or recreate the tables.`,
          });
        const owner = yield* personOne({ orgId, personId });
        if (Option.isNone(owner))
          return yield* new AvalonIdentityBootstrapError({
            message: `Avalon Flow org \`${STORED_ID.defaultOrg}\` exists without owner person \`${STORED_ID.defaultOwner}\`; restore it or recreate the tables.`,
          });
        if (org.value.name !== input.orgName || owner.value.handle !== input.ownerHandle)
          yield* Effect.logInfo(
            "Avalon identity configuration differs from stored org name or owner handle; keeping stored identity.",
          );
        return owner.value;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError((cause) =>
        isBootstrapError(cause)
          ? cause
          : toRepositoryError("AvalonChatRepository.bootstrapIdentity")(cause),
      ),
    ),
    // Only trusted caller-thread discovery crosses orgs; subsequent identity reads use the stored org.
    findAgentThread: Effect.fn("AvalonChatRepository.findAgentThread")(
      function* (threadId) {
        return yield* SqlSchema.findOneOption({
          Request: Schema.Unknown,
          Result: AgentThreadRow,
          execute: () =>
            sql`SELECT ${sql.literal(agentThreadColumns)} FROM avalon_agent_threads WHERE thread_id = ${threadId}`,
        })(threadId).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.findAgentThread")),
    ),
    listActiveAgentThreads: Effect.fn("AvalonChatRepository.listActiveAgentThreads")(
      function* () {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: ActiveAgentThreadRow,
          execute: () =>
            sql`SELECT t.org_id AS "orgId", t.thread_id AS "threadId", t.agent_id AS "agentId", t.started_at AS "startedAt", t.ended_at AS "endedAt", a.role AS "role"
 FROM avalon_agent_threads t JOIN avalon_agents a ON a.org_id = t.org_id AND a.agent_id = t.agent_id
 WHERE t.ended_at IS NULL AND a.retired_at IS NULL
 ORDER BY t.org_id, t.thread_id`,
        })(undefined).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listActiveAgentThreads")),
    ),
    listAllOrgs: Effect.fn("AvalonChatRepository.listAllOrgs")(
      function* () {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: OrgRow,
          execute: () =>
            sql`SELECT ${sql.literal(orgColumns)} FROM avalon_orgs ORDER BY created_at, org_id`,
        })(undefined).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listAllOrgs")),
    ),
    listPeople: Effect.fn("AvalonChatRepository.listPeople")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: PersonRow,
          execute: () =>
            sql`SELECT ${sql.literal(personColumns)} FROM avalon_people WHERE org_id = ${input.orgId}
              ${input.personIds === undefined ? sql`` : sql`AND person_id IN ${idsIn(input.personIds)}`}
              ORDER BY handle, person_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listPeople")),
    ),
    listAgents: Effect.fn("AvalonChatRepository.listAgents")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: AgentIdentityRow,
          execute: () =>
            sql`SELECT ${sql.literal(agentColumns)}, retired_at AS "retiredAt" FROM avalon_agents WHERE org_id = ${input.orgId} ORDER BY display_name, agent_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listAgents")),
    ),
    listChats: Effect.fn("AvalonChatRepository.listChats")(
      function* (input) {
        const rows = yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: ChatRow,
          execute: () =>
            sql`SELECT ${sql.literal(chatColumns)} FROM avalon_chats WHERE org_id = ${input.orgId}
              ${input.chatIds === undefined ? sql`` : sql`AND chat_id IN ${idsIn(input.chatIds)}`}
              ORDER BY last_message_at DESC, chat_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
        return yield* hydrateTasks(input.orgId, rows);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listChats")),
    ),
    listMembers: Effect.fn("AvalonChatRepository.listMembers")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: MemberRow,
          execute: () =>
            sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} ORDER BY joined_at, member_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listMembers")),
    ),
    listMembersInChats: Effect.fn("AvalonChatRepository.listMembersInChats")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: MemberRow,
          execute: () =>
            sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members
              WHERE org_id = ${input.orgId} AND chat_id IN ${idsIn(input.chatIds)}
              ORDER BY chat_id, joined_at, member_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listMembersInChats")),
    ),
    listWidgetsById: Effect.fn("AvalonChatRepository.listWidgetsById")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: WidgetRow,
          execute: () =>
            sql`SELECT ${sql.literal(widgetColumns)} FROM avalon_widgets
              WHERE org_id = ${input.orgId} AND widget_id IN ${idsIn(input.widgetIds)}
              ORDER BY widget_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listWidgetsById")),
    ),
    previewCandidates: Effect.fn("AvalonChatRepository.previewCandidates")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: PreviewCandidate,
          // The correlated LIMIT bounds each chat's history read, even for very long chats.
          execute: () =>
            sql`SELECT chat_id AS "chatId", message_id AS "messageId", seq, status,
              CASE WHEN author_kind = 'system' THEN widget_id END AS "systemWidgetId",
              CASE WHEN author_kind = 'system' AND widget_id IS NULL AND withdrawn_json IS NULL
                THEN body END AS "systemText"
              FROM avalon_messages
              WHERE org_id = ${input.orgId} AND message_id IN (
                SELECT picked.value
                FROM avalon_chat_members reader
                JOIN avalon_chats c ON c.org_id = reader.org_id AND c.chat_id = reader.chat_id
                CROSS JOIN json_each((
                  SELECT json_group_array(message_id) FROM (
                    SELECT message_id FROM avalon_messages
                    WHERE org_id = reader.org_id AND chat_id = reader.chat_id AND seq <= c.last_seq
                      AND ${historyStatus(sql.literal(`(reader.principal_kind = 'person' AND ${ownerLevelSql("reader.org_id", "reader.person_id")})`), sql`reader.member_id`)}
                      AND ${readableFrom(sql, input.orgId, sql`COALESCE(reader.joined_seq, 0)`)}
                      AND NOT ${dismissedSystemLineSql(sql)} AND NOT ${computerNotice(sql)}
                    ORDER BY seq DESC LIMIT ${input.limit}
                  )
                )) picked
                WHERE reader.org_id = ${input.orgId} AND reader.person_id = ${input.personId}
                  AND reader.principal_kind = 'person' AND reader.left_at IS NULL
                  AND reader.chat_id IN ${idsIn(input.chatIds)}
              )
              ORDER BY chat_id, seq DESC`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.previewCandidates")),
    ),
    previewMessages: Effect.fn("AvalonChatRepository.previewMessages")(
      function* (input) {
        const viewer = { _tag: "person" as const, personId: input.personId };
        if (input.preview === undefined) {
          const rows = yield* SqlSchema.findAll({
            Request: Schema.Unknown,
            Result: MessageRow,
            execute: () =>
              sql`SELECT ${sql.literal(columns)} FROM avalon_messages
                WHERE org_id = ${input.orgId} AND message_id IN ${idsIn(input.messageIds)}
                ORDER BY chat_id, seq DESC`,
          })(input).pipe(NodeSqliteClient.readOnly);
          return rows.map((row) => messageForViewer(row, viewer));
        }
        const fullMessageIds = input.preview.fullMessageIds;
        const fullIds: Array<AvalonMessageId> = [];
        const previewIds: Array<AvalonMessageId> = [];
        for (const id of input.messageIds) {
          if (fullMessageIds?.has(id) === true) fullIds.push(id);
          else previewIds.push(id);
        }
        const results: Array<AvalonMessage> = [];
        if (previewIds.length > 0) {
          const rows = yield* SqlSchema.findAll({
            Request: Schema.Unknown,
            Result: PreviewMessageRow,
            execute: () =>
              sql`SELECT ${sql.literal(previewMessageColumns)} FROM avalon_messages
                WHERE org_id = ${input.orgId} AND message_id IN ${idsIn(previewIds)}
                ORDER BY chat_id, seq DESC`,
          })(input).pipe(NodeSqliteClient.readOnly);
          for (const { bodyLength, ...raw } of rows) {
            const message = messageForViewer(decodeMessageRow(raw), viewer);
            input.preview.bodyLengths?.set(message.messageId, bodyLength);
            results.push(message);
          }
        }
        if (fullIds.length > 0) {
          const rows = yield* SqlSchema.findAll({
            Request: Schema.Unknown,
            Result: MessageRow,
            execute: () =>
              sql`SELECT ${sql.literal(columns)} FROM avalon_messages
                WHERE org_id = ${input.orgId} AND message_id IN ${idsIn(fullIds)}
                ORDER BY chat_id, seq DESC`,
          })(input).pipe(NodeSqliteClient.readOnly);
          for (const row of rows) results.push(messageForViewer(row, viewer));
        }
        if (previewIds.length > 0 && fullIds.length > 0) {
          results.sort((a, b) =>
            a.chatId === b.chatId ? b.seq - a.seq : a.chatId < b.chatId ? -1 : 1,
          );
        }
        return results;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.previewMessages")),
    ),
    peopleActivity: Effect.fn("AvalonChatRepository.peopleActivity")(
      function* (input) {
        return yield* sql<{ chatId: AvalonChatId; at: AvalonChat["lastMessageAt"] }>`
          SELECT c.chat_id AS "chatId", (
            SELECT created_at FROM avalon_messages
            WHERE org_id = c.org_id AND chat_id = c.chat_id AND seq < c.last_seq
              AND ${visibleToPeople(sql)} AND NOT ${computerNotice(sql)}
            ORDER BY seq DESC LIMIT 1
          ) AS at
          FROM avalon_chats c JOIN avalon_messages tail
            ON tail.org_id = c.org_id AND tail.chat_id = c.chat_id AND tail.seq = c.last_seq
          WHERE c.org_id = ${input.orgId} AND c.chat_id IN ${idsIn(input.chatIds)}
            AND (NOT ${visibleToPeople(sql, "tail")} OR ${computerNotice(sql, "tail")})
          ORDER BY c.chat_id`.pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.peopleActivity")),
    ),
    listMembersByPerson: Effect.fn("AvalonChatRepository.listMembersByPerson")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: MemberRow,
          execute: () =>
            sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members WHERE org_id = ${input.orgId} AND person_id = ${input.personId} ORDER BY joined_at, member_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listMembersByPerson")),
    ),
    listMembersByAgent: Effect.fn("AvalonChatRepository.listMembersByAgent")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: MemberRow,
          execute: () =>
            sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} ORDER BY joined_at, member_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listMembersByAgent")),
    ),
    activeMember: Effect.fn("AvalonChatRepository.activeMember")(
      function (input) {
        return SqlSchema.findOneOption({
          Request: Schema.Unknown,
          Result: MemberRow,
          execute: () => activeMemberStatement(sql, input),
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.activeMember")),
    ),
    waitingForWidget: Effect.fn("AvalonChatRepository.waitingForWidget")(
      function (input) {
        return SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: WaitingAskRow,
          execute: () =>
            sql`SELECT ${waitingColumnsFor(sql, sql`avalon_waiting.person_id`)} FROM avalon_waiting WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId} AND resolved_at IS NULL ORDER BY created_at, waiting_id`,
        })(input).pipe(
          NodeSqliteClient.readOnly,
          Effect.map((rows) => rows.map(withoutNoQuestion)),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.waitingForWidget")),
    ),
    approvalAtMessage: Effect.fn("AvalonChatRepository.approvalAtMessage")(
      function* (input) {
        const rows =
          yield* sql`SELECT widget_id FROM avalon_widgets WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND message_id = ${input.messageId} AND type = 'approval' ORDER BY widget_id LIMIT 1`;
        return rows.length > 0;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.approvalAtMessage")),
    ),
    resume: Effect.fn("AvalonChatRepository.resume")(
      function* (input) {
        const member = yield* requireRecord(memberOne(input));
        if (member.chatId !== input.chatId || member.leftAt !== null)
          return yield* new AvalonChatError({
            reason: "not_found",
            message: "Avalon Flow record not found.",
          });
        const chat = yield* requireRecord(chatOne(input));
        const counters = yield* sql<{
          change_seq: number;
          cleared_change_seq: number;
          clearedSeq: number;
        }>`SELECT change_seq, cleared_change_seq, cleared_seq AS "clearedSeq" FROM avalon_chats WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        const lastChangeSeq = counters[0]!.change_seq;
        const clearedSeq = counters[0]!.clearedSeq;
        // Deleted rows can't be replayed as changes: a cursor from before the clear starts over.
        if (
          input.afterChangeSeq !== undefined &&
          input.afterChangeSeq < counters[0]!.cleared_change_seq
        )
          return {
            reset: true,
            cleared: true,
            clearedSeq,
            lastSeq: chat.lastSeq,
            lastChangeSeq,
            messages: [],
            widgets: [],
          };
        // Without a change cursor, replay only new messages; change_seq runs ahead of seq.
        const afterChangeSeq = input.afterChangeSeq ?? lastChangeSeq;
        const visible = historyStatus(
          memberOwnerLevel(member.orgId, member.chatId, member.memberId),
          member.memberId,
        );
        const tombstone = member.principal._tag === "person" ? dismissedSystemLineSql(sql) : sql`0`;
        const readable = readableBy(sql, input.orgId, member.memberId);
        const messages = yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: MessageRow,
          execute: () =>
            sql`SELECT ${sql.literal(columns)} FROM avalon_messages
              WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND message_id IN (
                SELECT message_id FROM (SELECT message_id FROM avalon_messages
                  WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND seq > ${input.afterSeq} AND ${visible} AND ${readable} AND NOT ${tombstone}
                  ORDER BY seq LIMIT 201)
                UNION
                SELECT message_id FROM (SELECT message_id FROM avalon_messages
                  WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND change_seq > ${afterChangeSeq} AND (${visible} OR ${tombstone}) AND ${readable}
                  ORDER BY change_seq, seq LIMIT 201)
              ) ORDER BY seq LIMIT 201`,
        })(input);
        if (messages.length > 200)
          return {
            reset: true,
            clearedSeq,
            lastSeq: chat.lastSeq,
            lastChangeSeq,
            messages: [],
            widgets: [],
          };
        const widgets =
          messages.length === 0
            ? []
            : yield* SqlSchema.findAll({
                Request: Schema.Unknown,
                Result: WidgetRow,
                execute: () =>
                  sql`SELECT ${sql.literal(widgetColumns)} FROM avalon_widgets WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND (message_id IN ${sql.in(messages.map((m) => m.messageId))} OR widget_id IN ${sql.in(messages.flatMap((m) => (m.widgetId === null ? [] : [m.widgetId])))}) ORDER BY message_id, widget_id`,
              })(input);
        const accessStamp =
          input.includeAccessStamp === true && member.principal._tag === "person"
            ? yield* linkAccessStamp(input.orgId, member.principal.personId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              )
            : undefined;
        return {
          reset: false,
          ...(accessStamp === undefined ? {} : { accessStamp }),
          messages: yield* linked(
            input.orgId,
            member.principal,
            messages.map((m) => messageForViewer(m, member.principal)),
          ),
          widgets,
          clearedSeq,
          lastSeq: chat.lastSeq,
          lastChangeSeq,
        };
      },
      (effect) => sql.withTransaction(effect).pipe(NodeSqliteClient.readOnly),
      Effect.mapError(toRepositoryError("AvalonChatRepository.resume")),
    ),
    listOpenWaiting: Effect.fn("AvalonChatRepository.listOpenWaiting")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: WaitingAskRow,
          execute: () =>
            sql`SELECT ${waitingColumnsFor(sql, sql`avalon_waiting.person_id`)} FROM avalon_waiting WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND resolved_at IS NULL ORDER BY created_at, waiting_id`,
        })(input).pipe(
          NodeSqliteClient.readOnly,
          Effect.map((rows) => rows.map(withoutNoQuestion)),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listOpenWaiting")),
    ),
    listOpenWaitingRelayedBy: Effect.fn("AvalonChatRepository.listOpenWaitingRelayedBy")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: WaitingRow,
          execute: () =>
            sql`SELECT ${sql.literal(waitingBaseColumns)} FROM avalon_waiting
              WHERE org_id = ${input.orgId} AND person_id <> ${input.personId}
                AND reason = 'question' AND widget_id IS NULL AND resolved_at IS NULL
                AND EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = avalon_waiting.org_id
                  AND m.message_id = avalon_waiting.message_id AND m.chat_id = avalon_waiting.chat_id
                  AND json_extract(m.relay_json, '$.kind') = 'sent_by'
                  AND json_extract(m.relay_json, '$.personId') = ${input.personId})
              ORDER BY created_at, waiting_id`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listOpenWaitingRelayedBy")),
    ),
    listOwnersOpenWaiting: Effect.fn("AvalonChatRepository.listOwnersOpenWaiting")(
      function* (input) {
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: WaitingAskRow,
          execute: () => sql`${ownersWaiting(input)} ORDER BY created_at, waiting_id`,
        })(input).pipe(
          NodeSqliteClient.readOnly,
          Effect.map((rows) => rows.map(withoutNoQuestion)),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.listOwnersOpenWaiting")),
    ),
    getOwnersOpenWaiting: Effect.fn("AvalonChatRepository.getOwnersOpenWaiting")(
      function* (input) {
        return yield* SqlSchema.findOneOption({
          Request: Schema.Unknown,
          Result: WaitingAskRow,
          execute: () => sql`${ownersWaiting(input)} AND waiting_id = ${input.waitingId}`,
        })(input).pipe(NodeSqliteClient.readOnly, Effect.map(Option.map(withoutNoQuestion)));
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.getOwnersOpenWaiting")),
    ),
    seesOwnersWaiting: Effect.fn("AvalonChatRepository.seesOwnersWaiting")(
      function* (input) {
        const [row] = yield* sql<{
          sees: number;
        }>`SELECT (${ownerLevelViewer(input)} OR ${seesHandovers(input)}) AS sees`.pipe(
          NodeSqliteClient.readOnly,
        );
        return row?.sees === 1;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.seesOwnersWaiting")),
    ),
    insertOrg: Effect.fn("AvalonChatRepository.insertOrg")(
      function* (input) {
        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${input.orgId}, ${input.name}, ${input.createdAt})`;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.insertOrg")),
    ),
    insertPerson: Effect.fn("AvalonChatRepository.insertPerson")(
      function* (input) {
        // Their scopes with them: nobody is on the team for a moment with no scope to read by.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, github_login, created_at) VALUES (${input.personId}, ${input.orgId}, ${input.handle}, ${input.displayName}, ${input.githubLogin}, ${input.createdAt})`;
            yield* scopes.syncMemberships(input.orgId);
          }),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.insertPerson")),
    ),
    insertAgent: Effect.fn("AvalonChatRepository.insertAgent")(
      function* (input) {
        yield* requireRecord(personOne({ orgId: input.orgId, personId: input.ownerPersonId }));
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at) VALUES (${input.agentId}, ${input.orgId}, ${input.displayName}, ${input.role}, ${input.ownerPersonId}, ${input.createdAt})`;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(toRepositoryError("AvalonChatRepository.insertAgent")),
    ),
    addMember: Effect.fn("AvalonChatRepository.addMember")(
      function* (input) {
        if (input.leftAt !== null)
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: "New Avalon Flow members must be active.",
          });
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* requireRecord(chatOne(input));
            if (input.principal._tag === "person") {
              yield* requireRecord(
                personOne({ orgId: input.orgId, personId: input.principal.personId }),
              );
            } else {
              yield* requireRecord(
                agentOne({ orgId: input.orgId, agentId: input.principal.agentId }),
              );
            }
            if (input.principal._tag === "agent" && input.role !== "member")
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: "Chat operation not allowed.",
              });
            // Global ids must detect hidden cross-org collisions without exposing their rows.
            const existing = yield* SqlSchema.findAll({
              Request: Schema.Unknown,
              Result: MemberRow,
              execute: () => sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members
 WHERE member_id = ${input.memberId} OR (chat_id = ${input.chatId} AND (person_id = ${input.principal._tag === "person" ? input.principal.personId : null} OR agent_id = ${input.principal._tag === "agent" ? input.principal.agentId : null}))`,
            })(input);
            if (existing.some((member) => member.orgId !== input.orgId))
              return yield* new AvalonChatError({
                reason: "not_found",
                message: "Avalon Flow record not found.",
              });
            if (input.role === "owner") {
              if (input.principal._tag !== "person")
                return yield* new AvalonChatError({
                  reason: "not_allowed",
                  message: "Chat operation not allowed.",
                });
              const owners =
                yield* sql`SELECT member_id FROM avalon_chat_members WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND role = 'owner' AND member_id <> ${input.memberId} ORDER BY member_id LIMIT 1`;
              if (owners.length > 0)
                return yield* new AvalonChatError({
                  reason: "not_allowed",
                  message: "Chat operation not allowed.",
                });
            }
            for (const member of existing) {
              if (
                member.chatId !== input.chatId ||
                member.memberId !== input.memberId ||
                member.principal._tag !== input.principal._tag ||
                (member.principal._tag === "person" &&
                  input.principal._tag === "person" &&
                  member.principal.personId !== input.principal.personId) ||
                (member.principal._tag === "agent" &&
                  input.principal._tag === "agent" &&
                  member.principal.agentId !== input.principal.agentId)
              )
                return yield* new AvalonChatError({
                  reason: "not_allowed",
                  message: "Avalon Flow member identity conflict.",
                });
              if (member.leftAt === null) {
                if (
                  member.role !== input.role ||
                  member.joinedAt !== input.joinedAt ||
                  member.mutedUntil !== input.mutedUntil
                )
                  return yield* new AvalonChatError({
                    reason: "not_allowed",
                    message: "Avalon Flow member identity conflict.",
                  });
                return member;
              }
              yield* sql`UPDATE avalon_chat_members SET left_at = NULL, joined_at = ${input.joinedAt}, role = ${input.role}
 WHERE org_id = ${input.orgId} AND member_id = ${input.memberId}`;
              yield* recordJoin(sql, input);
              return yield* requireRecord(memberOne(input));
            }
            // One person's chat with an agent is theirs alone, and no longer once a second joins.
            const scopeBefore =
              input.principal._tag === "person"
                ? yield* scopes.chatFactScope(input.orgId, input.chatId)
                : undefined;
            yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, member_id, role, joined_at, left_at, muted_until, principal_kind, person_id, agent_id) VALUES (${input.orgId}, ${input.chatId}, ${input.memberId}, ${input.role}, ${input.joinedAt}, ${input.leftAt}, ${input.mutedUntil}, ${input.principal._tag}, ${input.principal._tag === "person" ? input.principal.personId : null}, ${input.principal._tag === "agent" ? input.principal.agentId : null}) ON CONFLICT DO NOTHING RETURNING member_id`;
            if (input.principal._tag === "person")
              yield* scopes.followChatFacts(input.orgId, input.chatId, scopeBefore);
            yield* recordJoin(sql, input);
            return yield* requireRecord(memberOne(input));
          }),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.addMember")),
    ),
    setMute: Effect.fn("AvalonChatRepository.setMute")(
      function* (input) {
        const changed = yield* sql`UPDATE avalon_chat_members SET muted_until = ${input.mutedUntil}
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND member_id = ${input.memberId} AND left_at IS NULL RETURNING member_id`;
        return changed.length === 0 ? Option.none() : yield* memberOne(input);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.setMute")),
    ),
    setPin: Effect.fn("AvalonChatRepository.setPin")(
      function* (input) {
        const changed = yield* sql`UPDATE avalon_chat_members SET pinned_at = ${input.pinnedAt}
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND member_id = ${input.memberId} AND left_at IS NULL RETURNING member_id`;
        return changed.length === 0 ? Option.none() : yield* memberOne(input);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.setPin")),
    ),
    setRole: Effect.fn("AvalonChatRepository.setRole")(
      function* (input) {
        const changed = yield* sql`UPDATE avalon_chat_members SET role = ${input.role}
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND member_id = ${input.memberId}
 AND principal_kind = 'person' AND role <> 'owner' AND left_at IS NULL RETURNING member_id`;
        return changed.length === 0 ? Option.none() : yield* memberOne(input);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.setRole")),
    ),
    leaveChat: Effect.fn("AvalonChatRepository.leaveChat")(
      function* (input) {
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const changed = yield* sql`UPDATE avalon_chat_members SET left_at = ${input.leftAt}
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND member_id = ${input.memberId} AND left_at IS NULL RETURNING member_id`;
            if (changed.length === 0) return [];
            const member = yield* requireRecord(memberOne(input));
            if (member.principal._tag !== "person") return [];
            const personId = member.principal.personId;
            return yield* SqlSchema.findAll({
              Request: Schema.Unknown,
              Result: WaitingRow,
              execute:
                () => sql`UPDATE avalon_waiting SET resolved_at = ${input.leftAt}, resolution = 'cancelled'
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND person_id = ${personId} AND resolved_at IS NULL RETURNING ${sql.literal(waitingBaseColumns)}`,
            })(input).pipe(
              Effect.map((rows) => rows.toSorted((a, b) => a.waitingId.localeCompare(b.waitingId))),
            );
          }),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.leaveChat")),
    ),
    addWaiting: Effect.fn("AvalonChatRepository.addWaiting")((input) => addWaiting(input, false)),
    addApprovalWaiting: Effect.fn("AvalonChatRepository.addApprovalWaiting")((input) =>
      addWaiting(input, true),
    ),
    registerAgentThread: Effect.fn("AvalonChatRepository.registerAgentThread")(
      function* (input) {
        if (input.endedAt !== null)
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: "New Avalon Flow agent threads must be active.",
          });
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const agent = yield* requireRecord(
              agentOne({ orgId: input.orgId, agentId: input.agentId }),
            );
            if (agent.retiredAt !== null)
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: "Retired Avalon Flow agents cannot register threads.",
              });
            const existing = yield* SqlSchema.findOneOption({
              Request: Schema.Unknown,
              Result: AgentThreadRow,
              execute: () =>
                sql`SELECT ${sql.literal(agentThreadColumns)} FROM avalon_agent_threads WHERE thread_id = ${input.threadId}`,
            })(input);
            if (Option.isSome(existing)) {
              if (existing.value.orgId !== input.orgId)
                return yield* new AvalonChatError({
                  reason: "not_found",
                  message: "Avalon Flow record not found.",
                });
              if (
                existing.value.agentId !== input.agentId ||
                existing.value.endedAt !== null ||
                input.endedAt !== existing.value.endedAt
              )
                return yield* new AvalonChatError({
                  reason: "not_allowed",
                  message: "Avalon Flow agent thread identity conflict.",
                });
              return existing.value;
            }
            yield* sql`INSERT INTO avalon_agent_threads (org_id, thread_id, agent_id, started_at, ended_at, chat_id) VALUES (${input.orgId}, ${input.threadId}, ${input.agentId}, ${input.startedAt}, ${input.endedAt}, ${input.chatId ?? null})
 ON CONFLICT (thread_id) DO NOTHING RETURNING thread_id`;
            return yield* requireRecord(agentThreadOne(input));
          }),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.registerAgentThread")),
    ),
    createChat: Effect.fn("AvalonChatRepository.createChat")(
      function* (input) {
        yield* decodeChatTitle(input.title);
        if ((input.kind === "direct") !== (input.directKey !== null))
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: "Avalon Flow chat kind and direct key must agree.",
          });
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* requireRecord(orgOne(input));
            yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, team_id, direct_key, last_seq, last_message_at, created_at, archived_at, lead_agent_id, default_answerer, task_record_id)
 VALUES (${input.chatId}, ${input.orgId}, ${input.kind}, ${input.title}, ${input.teamId}, ${input.directKey}, 0, ${input.lastMessageAt}, ${input.createdAt}, ${input.archivedAt}, ${input.leadAgentId ?? null}, ${input.defaultAnswerer === false ? 0 : 1}, ${input.taskRecordId ?? null})
 ON CONFLICT DO NOTHING`;
            const found = yield* requireRecord(
              SqlSchema.findOneOption({
                Request: Schema.Unknown,
                Result: ChatRow,
                execute:
                  () => sql`SELECT ${sql.literal(chatColumns)} FROM avalon_chats WHERE org_id = ${input.orgId}
 AND ${
   input.kind === "direct"
     ? sql`kind = 'direct' AND direct_key = ${input.directKey}`
     : input.taskRecordId != null
       ? sql`task_record_id = ${input.taskRecordId}`
       : sql`chat_id = ${input.chatId} AND kind = ${input.kind}`
 }`,
              })(input),
            );
            // Named as it is made: one nobody is in yet is the owners' until its people say more.
            yield* scopes.followChatFacts(input.orgId, found.chatId);
            const [hydrated] = yield* hydrateTasks(input.orgId, [found]);
            return hydrated!;
          }),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.createChat")),
    ),
    updateChat: Effect.fn("AvalonChatRepository.updateChat")(
      function* (input) {
        if (input.title !== undefined) yield* decodeChatTitle(input.title);
        yield* sql`UPDATE avalon_chats SET
            title = ${input.title === undefined ? sql`title` : input.title},
            lead_agent_id = ${input.leadAgentId === undefined ? sql`lead_agent_id` : input.leadAgentId},
            default_answerer = ${input.defaultAnswerer === undefined ? sql`default_answerer` : input.defaultAnswerer ? 1 : 0},
            archived_at = ${input.archivedAt === undefined ? sql`archived_at` : input.archivedAt}
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        return yield* requireRecord(chatOne(input));
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.updateChat")),
    ),
    findClientMessage: Effect.fn("AvalonChatRepository.findClientMessage")(
      function (input) {
        return SqlSchema.findOneOption({
          Request: Schema.Unknown,
          Result: MessageRow,
          execute: () => sql`SELECT ${sql.literal(columns)} FROM avalon_messages
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND author_member_id = ${input.memberId}
 AND client_message_id = ${`${input.kind}:${input.clientId}`}`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.findClientMessage")),
    ),
    replyCard,
    extendAgentReply: Effect.fn("AvalonChatRepository.extendAgentReply")(
      function* (input) {
        yield* decodeBody(input.body);
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const message = yield* requireRecord(messageOne(input));
            if (
              message.chatId !== input.chatId ||
              message.author._tag !== "agent" ||
              message.author.agentId !== input.agentId ||
              message.author.threadId !== input.threadId ||
              message.status !== "posted" ||
              message.kind !== "text" ||
              (input.money !== undefined
                ? message.form !== "brief" ||
                  input.body !==
                    avalonPageWithLines(message.body, AVALON_MONEY_SECTION, input.money)
                : !input.body.startsWith(message.body)) ||
              (message.widgetId !== null &&
                message.body === "" &&
                (yield* replyCard(input)) !== input.messageId) ||
              (message.widgetId !== null &&
                message.body !== "" &&
                (yield* sql`SELECT 1 FROM avalon_messages
                WHERE org_id = ${input.orgId} AND message_id = ${input.messageId} AND source_wakeup_id = ${input.wakeupId}`)
                  .length === 0) ||
              (input.onlyIfLast === true &&
                (yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${input.orgId}
                  AND chat_id = ${input.chatId} AND seq > ${message.seq} AND author_kind <> 'system'
                  LIMIT 1`).length > 0)
            )
              return yield* new AvalonChatError({
                reason: "not_found",
                message: "Avalon Flow record not found.",
              });
            if (!(yield* wakeupRunning(input)))
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: "Avalon Flow wake-up is not running.",
              });
            yield* ownerOnly(input.audience, input);
            if (input.money !== undefined) {
              yield* sql`UPDATE avalon_messages SET body = ${input.body}
                WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND message_id = ${input.messageId}`;
              yield* recordMessageOutsideMedia({
                orgId: input.orgId,
                messageId: input.messageId,
                authorKind: "agent",
                authorAgentId: input.agentId,
                postingWakeupId: input.wakeupId,
                clientMessageId: null,
                body: input.body,
                replace: true,
              }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
              return yield* requireRecord(messageOne(input));
            }
            const kept =
              message.form === "brief" && message.body !== ""
                ? message.form
                : yield* briefForm({ ...input, kind: message.kind, author: message.author });
            const shaped = briefed(kept, input.body, message.body);
            const placed = yield* placeFigures({ ...input, body: shaped.body, previous: message });
            const named = yield* named_(input.orgId, input.chatId, placed.body);
            yield* sql`UPDATE avalon_messages SET body = ${named.body}, form = ${shaped.form},
              embeds_json = ${placed.embeds.length === 0 ? null : yield* encodeEmbeds(placed.embeds)}
              WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND message_id = ${input.messageId}`;
            if (placed.pictures.length > 0) {
              const attachments = [
                ...(message.attachments ?? []),
                ...placed.pictures.map((picture) => picture.attachment),
              ];
              const refs = withRefs(
                message.refs ?? [],
                yield* pictureRefsOf(
                  input.orgId,
                  placed.pictures.map((picture) => picture.doc),
                ),
              );
              yield* sql`UPDATE avalon_messages SET attachments_json = ${yield* encodeAttachments(attachments)},
                refs_json = ${refs.length === 0 ? null : yield* encodeRefs(refs)}
                WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND message_id = ${input.messageId}`;
            }
            yield* keepFigures(input, placed.figures);
            yield* keepNames(input.orgId, input.messageId, named.json);
            yield* recordMessageOutsideMedia({
              orgId: input.orgId,
              messageId: input.messageId,
              authorKind: "agent",
              authorAgentId: input.agentId,
              postingWakeupId: input.wakeupId,
              clientMessageId: null,
              body: named.body,
              replace: true,
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
            return yield* requireRecord(messageOne(input));
          }),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.extendAgentReply")),
    ),
    insertMessage: Effect.fn("AvalonChatRepository.insertMessage")(
      function* (input) {
        yield* decodeBody(input.body);
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const author = input.author;
            const attachments = input.attachments ?? [];
            const memberId = author._tag === "system" ? null : author.memberId;
            const clientId =
              input.clientMessageId === null
                ? null
                : storedClientId(input.clientMessageId.kind, input.clientMessageId.id);
            const member =
              author._tag === "system"
                ? null
                : yield* requireRecord(
                    memberOne({ orgId: input.orgId, memberId: author.memberId }),
                  );
            if (member !== null) {
              if (
                member.chatId !== input.chatId ||
                (author._tag === "human" &&
                  (member.principal._tag !== "person" ||
                    member.principal.personId !== author.personId)) ||
                (author._tag === "agent" &&
                  (member.principal._tag !== "agent" ||
                    member.principal.agentId !== author.agentId))
              )
                return yield* new AvalonChatError({
                  reason: "not_found",
                  message: "Avalon Flow record not found.",
                });
            }
            if (memberId !== null && clientId !== null) {
              const existing = yield* SqlSchema.findOneOption({
                Request: Schema.Unknown,
                Result: MessageRow,
                execute:
                  () => sql`SELECT ${sql.literal(columns)} FROM avalon_messages WHERE org_id = ${input.orgId}
 AND chat_id = ${input.chatId} AND author_member_id = ${memberId} AND client_message_id = ${clientId}`,
              })(input);
              if (Option.isSome(existing)) {
                // Pictures placed on a reply since are Avalon's, not the retry's to repeat.
                const drawn = yield* drawnOn(input.orgId, existing.value.messageId);
                const sent = (existing.value.attachments ?? []).filter(
                  (attachment) => !drawn.attachments.has(attachment.id),
                );
                const pointed = (existing.value.refs ?? []).filter(
                  (ref) => ref._tag !== "doc" || !drawn.refs.has(`${ref.key}@${ref.version}`),
                );
                if (
                  author._tag === "agent" &&
                  (existing.value.author._tag !== "agent" ||
                    existing.value.author.threadId !== author.threadId ||
                    existing.value.author.ownerPersonId !== author.ownerPersonId)
                )
                  return yield* new AvalonChatError({
                    reason: "not_allowed",
                    message: "Avalon Flow message author identity conflict.",
                  });
                if (
                  // The brief's page is stored with the headings Avalon gave it (`briefed`).
                  (existing.value.body !== input.body &&
                    existing.value.body !== avalonAsPage(input.body)) ||
                  existing.value.intent !== input.intent ||
                  existing.value.replyTo !== input.replyTo ||
                  existing.value.widgetId !== input.widgetId ||
                  existing.value.kind !== input.kind ||
                  sent.length !== attachments.length ||
                  !attachments.every((attachment, index) => attachment.id === sent[index]?.id) ||
                  existing.value.mentions.length !== input.mentions.length ||
                  !existing.value.mentions.every((id, index) => id === input.mentions[index]) ||
                  !sameRefs(pointed, input.refs ?? [])
                )
                  return yield* new AvalonChatError({
                    reason: "not_allowed",
                    message: "Avalon Flow message retry conflict.",
                  });
                return existing.value;
              }
            }
            if (member !== null && member.leftAt !== null)
              return yield* new AvalonChatError({
                reason: "not_found",
                message: "Avalon Flow record not found.",
              });
            const agent =
              author._tag === "agent"
                ? yield* requireRecord(agentOne({ orgId: input.orgId, agentId: author.agentId }))
                : null;
            if (author._tag === "agent" && agent !== null) {
              if (agent.ownerPersonId !== author.ownerPersonId || agent.retiredAt !== null)
                return yield* new AvalonChatError({
                  reason: "not_found",
                  message: "Avalon Flow record not found.",
                });
              // Avalon may post a mail rule proposal before its destination lead has run a turn.
              if (input.serverPosted !== "mail_rule") {
                const thread = yield* requireRecord(
                  agentThreadOne({ orgId: input.orgId, threadId: author.threadId }),
                );
                if (thread.agentId !== agent.agentId || thread.endedAt !== null)
                  return yield* new AvalonChatError({
                    reason: "not_found",
                    message: "Avalon Flow record not found.",
                  });
              }
            }
            if (
              author._tag === "agent" &&
              input.serverPosted === undefined &&
              !(input.wakeupId !== undefined
                ? yield* wakeupRunning({
                    orgId: input.orgId,
                    agentId: author.agentId,
                    threadId: author.threadId,
                    wakeupId: input.wakeupId,
                  })
                : input.caller !== undefined &&
                  (yield* hasRunningWakeup({
                    ...input,
                    agentId: author.agentId,
                    threadId: author.threadId,
                    caller: input.caller,
                  })))
            )
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: "Avalon Flow wake-up is not running.",
              });
            if (input.replyTo !== null) {
              const reply = yield* requireRecord(
                messageOne({ orgId: input.orgId, messageId: input.replyTo }),
              );
              if (reply.chatId !== input.chatId)
                return yield* new AvalonChatError({
                  reason: "not_found",
                  message: "Avalon Flow record not found.",
                });
            }
            if (input.widgetId !== null) {
              const widget = yield* requireRecord(
                widgetOne({ orgId: input.orgId, widgetId: input.widgetId }),
              );
              if (widget.chatId !== input.chatId)
                return yield* new AvalonChatError({
                  reason: "not_found",
                  message: "Avalon Flow record not found.",
                });
            }
            if (input.sentBy !== null) {
              yield* requireRecord(personOne({ orgId: input.orgId, personId: input.sentBy }));
              yield* requireRecord(
                SqlSchema.findOneOption({
                  Request: Schema.Unknown,
                  Result: MemberRow,
                  execute: () => sql`SELECT ${sql.literal(memberColumns)} FROM avalon_chat_members
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND person_id = ${input.sentBy}
 AND principal_kind = 'person' AND role = 'owner' AND left_at IS NULL`,
                })(input),
              );
            }
            for (const mention of input.mentions) {
              const mentioned = yield* requireRecord(
                memberOne({ orgId: input.orgId, memberId: mention }),
              );
              if (mentioned.chatId !== input.chatId || mentioned.leftAt !== null)
                return yield* new AvalonChatError({
                  reason: "not_found",
                  message: "Avalon Flow record not found.",
                });
            }
            yield* ownerOnly(input.audience, input);
            const asked = yield* resolveRefs(input, author, input.refs ?? []);
            const mentions = yield* encodeMentions(input.mentions);
            const allocated = yield* SqlSchema.findOneOption({
              Request: Schema.Unknown,
              Result: Schema.Struct({ last_seq: NonNegativeInt }),
              execute:
                () => sql`UPDATE avalon_chats SET last_seq = last_seq + 1, last_message_at = ${input.createdAt}
 WHERE chat_id = ${input.chatId} AND org_id = ${input.orgId} RETURNING last_seq`,
            })(input);
            const seq = (yield* requireRecord(Effect.succeed(allocated))).last_seq;
            const { form, body } =
              author._tag === "system" && input.form === "brief"
                ? { form: "brief" as const, body: input.body }
                : briefed(yield* briefForm(input), input.body);
            const placed =
              author._tag === "agent" &&
              input.kind === "text" &&
              input.wakeupId !== undefined &&
              input.placeReplyFigures !== undefined &&
              body !== "" &&
              input.widgetId === null
                ? yield* placeFigures({
                    ...input,
                    body,
                    namedOnly: input.placeReplyFigures === "named",
                    agentId: author.agentId,
                    threadId: author.threadId,
                    wakeupId: input.wakeupId,
                  })
                : { body, embeds: input.embeds ?? [], figures: [], pictures: [] };
            // A picture rides on the reply as an image of its own, with its doc's chip.
            const drawn = author._tag === "agent" ? (input.pictureRefs ?? []) : [];
            const stored = [
              ...attachments,
              ...placed.pictures.map((picture) => picture.attachment),
            ];
            const attachmentsJson = stored.length === 0 ? null : yield* encodeAttachments(stored);
            const refs = withRefs(
              asked,
              yield* pictureRefsOf(input.orgId, [
                ...drawn,
                ...placed.pictures.map((picture) => picture.doc),
              ]),
            );
            // People read an entry by its name, not Avalon's key for it.
            const named =
              author._tag === "agent" && input.kind === "text"
                ? yield* named_(input.orgId, input.chatId, placed.body)
                : { body: placed.body, json: null };
            const sourceWakeupId =
              author._tag === "system" && input.kind === "system"
                ? (input.sourceWakeupId ?? null)
                : author._tag === "agent" &&
                    (input.body === "" ||
                      input.placeReplyFigures !== undefined ||
                      input.recordWakeup === true)
                  ? (input.wakeupId ?? null)
                  : null;
            // The turn that posted it: the one named (this agent's, whether or not it still runs,
            // as K277 recorded old messages), else the running one whose tool call this write runs in.
            const posted =
              input.wakeupId ??
              (input.serverPosted === undefined ? undefined : input.sourceWakeupId);
            const called = yield* callingThread(input.caller);
            const postingWakeupId =
              author._tag === "agent"
                ? posted !== undefined
                  ? ((yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
                      FROM avalon_wakeups WHERE org_id = ${input.orgId} AND agent_id = ${author.agentId}
                        AND wakeup_id = ${posted}`)[0]?.wakeupId ?? null)
                  : called === undefined
                    ? null
                    : ((yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
                        FROM avalon_wakeups WHERE org_id = ${input.orgId} AND agent_id = ${author.agentId}
                          AND thread_id = ${called} AND status = 'running'
                        ORDER BY started_at DESC, wakeup_id LIMIT 1`)[0]?.wakeupId ?? null)
                : author._tag === "system" && input.askRef !== undefined && called !== undefined
                  ? ((yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
                      FROM avalon_wakeups WHERE org_id = ${input.orgId}
                        AND thread_id = ${called} AND status = 'running'
                      ORDER BY started_at DESC, wakeup_id LIMIT 1`)[0]?.wakeupId ?? null)
                  : null;
            // The last word on a turn that read someone's own mailbox: its words reach nobody else
            // here; what it passes on waits on that person's card (`relayCard.ts`, `privateShare.ts`).
            // A server post, as a held relay sent on that card's tap, is theirs, not the turn's.
            const turnWords =
              input.serverPosted === undefined
                ? (postingWakeupId ?? input.composedIn?.wakeupId ?? null)
                : null;
            if (
              author._tag === "agent" &&
              turnWords !== null &&
              (yield* reachesOthers({ orgId: input.orgId, wakeupId: turnWords }, input.chatId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              ))
            )
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: PRIVATE_HELD_WRITE,
              });
            const inserted =
              yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id, author_agent_id,
 author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body, attachments_json, refs_json, intent, mentions_json, reply_to,
 widget_id, floor_run_id, status, sent_by, client_message_id, created_at, edited_at, silent, form, relay_json, origin_json, when_json, embeds_json, source_wakeup_id, posting_wakeup_id, ask_ref_json, file_refs_json, tool_lapsed_json)
 VALUES (${input.messageId}, ${input.orgId}, ${input.chatId}, ${seq}, ${author._tag},
 ${member?.principal._tag === "person" ? member.principal.personId : null}, ${member?.principal._tag === "agent" ? member.principal.agentId : null},
 ${agent?.ownerPersonId ?? null}, ${author._tag === "agent" ? author.threadId : null},
 ${memberId}, ${member?.role ?? "member"}, ${input.kind}, ${named.body}, ${attachmentsJson}, ${refs.length === 0 ? null : yield* encodeRefs(refs)}, ${input.intent}, ${mentions}, ${input.replyTo},
 ${input.widgetId}, ${input.floorRunId}, ${input.status}, ${input.sentBy}, ${clientId}, ${input.createdAt}, ${input.editedAt},
 ${input.silent === true ? 1 : 0}, ${form},
 ${input.relay === undefined ? null : yield* encodeRelay(input.relay)},
 ${input.origin === undefined ? null : yield* encodeOrigin(input.origin)},
 ${input.when === undefined ? null : yield* encodeWhen(input.when)},
 ${placed.embeds.length === 0 ? null : yield* encodeEmbeds(placed.embeds)}, ${sourceWakeupId}, ${postingWakeupId},
 ${input.askRef === undefined ? null : yield* encodeAskRef(input.askRef)},
 ${input.fileRefs === undefined || input.fileRefs.length === 0 ? null : yield* encodeFileRefs(input.fileRefs.map(({ id }) => ({ id })))},
 ${input.toolLapsed === undefined ? null : yield* encodeToolLapsed(input.toolLapsed)})
 ON CONFLICT DO NOTHING RETURNING message_id`;
            if (inserted.length === 0)
              return yield* new AvalonChatError({
                reason: "not_found",
                message: "Avalon Flow record not found.",
              });
            yield* keepNames(input.orgId, input.messageId, named.json);
            yield* keepFigures(input, placed.figures);
            const turnOf = postingWakeupId ?? (author._tag === "agent" ? (posted ?? null) : null);
            yield* recordMessageOutsideMedia({
              orgId: input.orgId,
              messageId: input.messageId,
              authorKind: author._tag,
              authorAgentId: author._tag === "agent" ? author.agentId : null,
              postingWakeupId: turnOf,
              clientMessageId: clientId,
              serverPosted: input.serverPosted !== undefined,
              relayed: input.relay !== undefined,
              // A relay an agent sends itself in its turn is that turn's words.
              composedIn:
                input.composedIn ??
                (author._tag === "agent" && input.serverPosted === undefined && turnOf !== null
                  ? { agentId: author.agentId, wakeupId: turnOf }
                  : undefined),
              body: named.body,
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
            // Which chat owns each file: what reading one by id is checked against.
            for (const attachment of attachments)
              yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
 VALUES (${attachment.id}, ${input.orgId}, ${input.chatId}, ${input.messageId})`;
            return yield* requireRecord(messageOne(input));
          }),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.insertMessage")),
    ),
    history: Effect.fn("AvalonChatRepository.history")(
      function* (input) {
        return yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const request = yield* decodeHistory(input);
              const viewer =
                input.viewerMemberId === undefined
                  ? null
                  : yield* requireRecord(
                      memberOne({ orgId: input.orgId, memberId: input.viewerMemberId }),
                    );
              if (viewer !== null && (viewer.chatId !== input.chatId || viewer.leftAt !== null))
                return yield* new AvalonChatError({
                  reason: "not_found",
                  message: "Avalon Flow record not found.",
                });
              const resolvedViewer =
                viewer !== null
                  ? {
                      principal: viewer.principal,
                      isOwner: memberOwnerLevel(input.orgId, input.chatId, viewer.memberId),
                      memberId: viewer.memberId,
                      readability: readableBy(
                        sql,
                        input.orgId,
                        viewer.memberId,
                        input.fromHistoryFloor === true ? input.chatId : undefined,
                      ),
                    }
                  : input.viewerPerson !== undefined
                    ? {
                        principal: {
                          _tag: "person" as const,
                          personId: input.viewerPerson.personId,
                        },
                        isOwner: sql`EXISTS (SELECT 1 FROM avalon_people ol
                          WHERE ol.org_id = ${input.orgId}
                            AND ol.person_id = ${input.viewerPerson.personId}
                            AND ${sql.literal(isOwnerLevelSql("ol"))})`,
                        memberId: input.viewerPerson.memberId ?? null,
                        readability:
                          input.viewerPerson.memberId !== undefined
                            ? readableBy(sql, input.orgId, input.viewerPerson.memberId)
                            : readableFrom(
                                sql,
                                input.orgId,
                                taskViewerFloor(
                                  sql,
                                  input.orgId,
                                  input.chatId,
                                  input.viewerPerson.personId,
                                ),
                                sql`1`,
                              ),
                      }
                    : {
                        principal: undefined,
                        isOwner: sql`1`,
                        memberId: null,
                        readability: sql`1 = 1`,
                      };
              const rows = yield* SqlSchema.findAll({
                Request: Schema.Unknown,
                Result: MessageRow,
                execute:
                  () => sql`SELECT ${sql.literal(columns)} FROM avalon_messages WHERE org_id = ${input.orgId}
 AND chat_id = ${input.chatId} AND seq < ${request.beforeSeq}
 ${input.messageIds === undefined ? sql`` : sql`AND message_id IN ${sql.in(input.messageIds)}`}
 AND ${historyStatus(resolvedViewer.isOwner, resolvedViewer.memberId)}
 AND ${resolvedViewer.readability}
 AND NOT ${resolvedViewer.principal?._tag === "person" ? dismissedSystemLineSql(sql) : sql`0`}
 ORDER BY seq DESC LIMIT ${request.limit + 1}`,
              })(input);
              const shaped = rows
                .slice(0, request.limit)
                .reverse()
                .map((m) => messageForViewer(m, resolvedViewer.principal));
              const messages = yield* linked(input.orgId, resolvedViewer.principal, shaped, {
                receipts: input.receipts !== false,
              });
              const widgets =
                messages.length === 0
                  ? []
                  : yield* SqlSchema.findAll({
                      Request: Schema.Unknown,
                      Result: WidgetRow,
                      execute:
                        () => sql`SELECT ${sql.literal(widgetColumns)} FROM avalon_widgets WHERE org_id = ${input.orgId}
 AND chat_id = ${input.chatId} AND (message_id IN ${sql.in(messages.map((message) => message.messageId))} OR widget_id IN ${sql.in(messages.flatMap((message) => (message.widgetId === null ? [] : [message.widgetId])))}) ORDER BY message_id, widget_id`,
                    })(input);
              return { messages, widgets, hasMore: rows.length > request.limit };
            }),
          )
          .pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.history")),
    ),
    messagesAfter: Effect.fn("AvalonChatRepository.messagesAfter")(
      function* (input) {
        const request = yield* decodeResume(input);
        const viewer =
          input.viewerMemberId === undefined
            ? undefined
            : yield* requireRecord(
                memberOne({ orgId: input.orgId, memberId: input.viewerMemberId }),
              );
        return yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: MessageRow,
          execute:
            () => sql`SELECT ${sql.literal(columns)} FROM avalon_messages WHERE org_id = ${input.orgId}
 AND chat_id = ${input.chatId} AND seq > ${request.afterSeq}${input.beforeSeq === undefined ? sql`` : sql` AND seq < ${input.beforeSeq}`}
 AND (${input.viewerMemberId ?? null} IS NULL OR status NOT IN ('suggested', 'dismissed') OR author_member_id = ${input.viewerMemberId ?? null} OR ${memberOwnerLevel(input.orgId, input.chatId, input.viewerMemberId ?? null)})
 AND ${readableBy(sql, input.orgId, input.viewerMemberId, input.fromHistoryFloor === true ? input.chatId : undefined)} ORDER BY seq ${input.latest === true ? sql`DESC` : sql`ASC`} LIMIT ${request.limit}`,
        })(input).pipe(
          NodeSqliteClient.readOnly,
          Effect.flatMap((messages) =>
            linked(
              input.orgId,
              viewer?.principal,
              (input.latest === true ? messages.toReversed() : messages).map((m) =>
                messageForViewer(m, viewer?.principal),
              ),
            ),
          ),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.messagesAfter")),
    ),
    insertWidget: Effect.fn("AvalonChatRepository.insertWidget")(
      function* (input) {
        yield* decodeWidgetText(input);
        yield* requireRecord(chatOne(input));
        yield* ownerOnly(input.audience, input);
        const message = yield* requireRecord(messageOne(input));
        if (message.chatId !== input.chatId)
          return yield* new AvalonChatError({
            reason: "not_found",
            message: "Avalon Flow record not found.",
          });
        yield* validateWidgetReferences(input);
        const state = yield* encodeWidgetState(input.state);
        const awaiting = yield* encodeAwaiting(input.awaiting);
        const inserted =
          yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type, revision, state_json,
 source_thread_id, source_item_id, feed_kind, feed_key, awaiting_json, pinned_at, closed_at, updated_at)
 VALUES (${input.widgetId}, ${input.orgId}, ${input.chatId}, ${input.messageId}, ${input.widgetClass}, ${input.type},
 1, ${state}, ${input.source?.threadId ?? null}, ${input.source?.itemId ?? null},
 ${input.feed?.kind ?? null}, ${input.feed?.key ?? null}, ${awaiting}, ${input.pinnedAt}, ${input.closedAt}, ${input.updatedAt})
 ON CONFLICT DO NOTHING RETURNING widget_id`;
        if (inserted.length === 0)
          return yield* new AvalonChatError({
            reason: "not_found",
            message: "Avalon Flow record not found.",
          });
        yield* sql`UPDATE avalon_messages SET widget_id = ${input.widgetId}
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND message_id = ${input.messageId} AND widget_id IS NULL`;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(toRepositoryError("AvalonChatRepository.insertWidget")),
    ),
    updateWidget: Effect.fn("AvalonChatRepository.updateWidget")(
      function* (input) {
        yield* decodeWidgetFeed(input.feed);
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const widget = yield* requireRecord(widgetOne(input));
            yield* ownerOnly(input.audience, widget);
            yield* validateWidgetReferences({ ...input, chatId: widget.chatId });
            const state = yield* encodeWidgetState(input.state);
            const awaiting = yield* encodeAwaiting(input.awaiting);
            const updated = yield* SqlSchema.findOneOption({
              Request: Schema.Unknown,
              Result: WidgetRow,
              execute:
                () => sql`UPDATE avalon_widgets SET revision = revision + 1, state_json = ${state}, awaiting_json = ${awaiting},
 source_thread_id = ${input.source?.threadId ?? null},
 source_item_id = ${input.source?.itemId ?? null}, feed_kind = ${input.feed?.kind ?? null}, feed_key = ${input.feed?.key ?? null},
 pinned_at = ${input.pinnedAt}, closed_at = ${input.closedAt}, updated_at = ${input.updatedAt}
 WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId} AND revision = ${input.expectedRevision}
 RETURNING ${sql.literal(widgetColumns)}`,
            })(input);
            if (Option.isNone(updated))
              return yield* new AvalonChatError({
                reason: "widget_changed",
                message: REFUSAL_WORDS.cardChanged,
              });
            // A new draft marks the card's message to check again (K283); check it now, so what
            // still shows keeps loading without waiting for a read of the message.
            if (updated.value.type === "choice")
              yield* recheckMessageOutsideMedia(input.orgId, updated.value.messageId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              );
            return updated.value;
          }),
        );
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.updateWidget")),
    ),
    getReadState: Effect.fn("AvalonChatRepository.getReadState")(
      function* (input) {
        return yield* SqlSchema.findOneOption({
          Request: Schema.Unknown,
          Result: ReadStateRow,
          execute:
            () => sql`SELECT ${sql.literal(readStateColumns)} FROM avalon_read_state WHERE org_id = ${input.orgId}
 AND chat_id = ${input.chatId} AND member_id = ${input.memberId}`,
        })(input).pipe(NodeSqliteClient.readOnly);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.getReadState")),
    ),
    markRead: Effect.fn("AvalonChatRepository.markRead")(
      function* (input) {
        const seq = yield* decodeSeq(input.seq);
        const member = yield* requireRecord(memberOne(input));
        if (member.chatId !== input.chatId)
          return yield* new AvalonChatError({
            reason: "not_found",
            message: "Avalon Flow record not found.",
          });
        const capped = sql`MIN(${seq}, (SELECT last_seq FROM avalon_chats WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}))`;
        yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, answered_seq, updated_at)
 VALUES (${input.orgId}, ${input.chatId}, ${input.memberId}, ${capped}, ${input.answered === true ? capped : 0}, ${input.updatedAt})
 ON CONFLICT (chat_id, member_id) DO UPDATE SET
   last_read_seq = MAX(avalon_read_state.last_read_seq, excluded.last_read_seq),
   answered_seq = MAX(avalon_read_state.answered_seq, excluded.answered_seq),
   updated_at = excluded.updated_at
 WHERE avalon_read_state.org_id = excluded.org_id AND (excluded.last_read_seq > avalon_read_state.last_read_seq
   OR excluded.answered_seq > avalon_read_state.answered_seq)`;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(toRepositoryError("AvalonChatRepository.markRead")),
    ),
    markUnread: Effect.fn("AvalonChatRepository.markUnread")(
      function* (input) {
        const [last] = yield* sql<{ seq: number | null }>`SELECT MAX(avalon_messages.seq) AS seq
 FROM avalon_chat_members m JOIN avalon_messages ON avalon_messages.org_id = m.org_id AND avalon_messages.chat_id = m.chat_id
 AND avalon_messages.status = 'posted' AND avalon_messages.silent = 0 AND ${notStatusLine}
 AND (avalon_messages.author_member_id IS NULL OR avalon_messages.author_member_id != m.member_id)
 AND ${readableFrom(sql, input.orgId, sql`COALESCE(m.joined_seq, 0)`)}
 WHERE m.org_id = ${input.orgId} AND m.chat_id = ${input.chatId} AND m.member_id = ${input.memberId}
 AND m.left_at IS NULL`;
        if (last?.seq == null) return undefined;
        const seq = last.seq - 1;
        const moved = yield* sql`UPDATE avalon_read_state SET last_read_seq = ${seq},
 updated_at = ${input.updatedAt}
 WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND member_id = ${input.memberId}
 AND last_read_seq > ${seq} RETURNING member_id`;
        return moved.length === 0 ? undefined : seq;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.markUnread")),
    ),
    unreadCount,
    taskRef: Effect.fn("AvalonChatRepository.taskRef")(function* (input) {
      return Option.fromUndefinedOr(
        (yield* taskRefs(input.orgId, [input.recordId])).get(input.recordId),
      );
    }),
    unreadCounts: Effect.fn("AvalonChatRepository.unreadCounts")(
      function* (input) {
        const rows = yield* unreadByChat(input, sql`1 = 1`);
        return new Map(rows.map((row) => [row.chatId, row.count]));
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.unreadCounts")),
    ),
    unreadTotal: Effect.fn("AvalonChatRepository.unreadTotal")(
      function* (input) {
        const rows = yield* unreadByChat(input, sql`c.archived_at IS NULL`);
        return rows.reduce((total, row) => total + row.count, 0);
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.unreadTotal")),
    ),
    resolveWaiting: Effect.fn("AvalonChatRepository.resolveWaiting")(
      function* (input) {
        const changed =
          yield* sql`UPDATE avalon_waiting SET resolved_at = ${input.resolvedAt}, resolution = ${input.resolution}
 WHERE org_id = ${input.orgId} AND waiting_id = ${input.waitingId} AND resolved_at IS NULL RETURNING waiting_id`;
        return changed.length > 0;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.resolveWaiting")),
    ),
    endAgentThread: Effect.fn("AvalonChatRepository.endAgentThread")(
      function* (input) {
        const changed = yield* sql`UPDATE avalon_agent_threads SET ended_at = ${input.endedAt}
 WHERE org_id = ${input.orgId} AND thread_id = ${input.threadId} AND ended_at IS NULL RETURNING thread_id`;
        return changed.length > 0;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.endAgentThread")),
    ),
    docKeptFiles: Effect.fn("AvalonChatRepository.docKeptFiles")(
      function* (input) {
        const [row] = yield* sql<{ count: number }>`SELECT COUNT(DISTINCT attachment_id) AS count
          FROM avalon_message_attachments
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
            AND ${docUses(input.orgId)}`;
        return row?.count ?? 0;
      },
      Effect.mapError(toRepositoryError("AvalonChatRepository.docKeptFiles")),
    ),
    clearChat: Effect.fn("AvalonChatRepository.clearChat")(
      function* (input) {
        yield* requireRecord(chatOne(input));
        const said = sql`SELECT message_id FROM avalon_messages
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        const about = sql`tag IN ('chat.message', 'widget.action', 'chat.reaction')
          AND json_extract(json, '$.messageId') IN (${said})`;
        const attachments = yield* sql<{ id: string; doc: number }>`
          SELECT DISTINCT attachment_id AS id, ${docUses(input.orgId)} AS doc
          FROM avalon_message_attachments
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
          ORDER BY attachment_id`;
        const unplaced = yield* sql<{
          id: string;
        }>`SELECT attachment_id AS id FROM avalon_turn_figures
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
            AND message_id IS NULL AND attachment_id IS NOT NULL`;
        // A file a business row holds stays, with its name and who could open it.
        const held = yield* heldFiles(input.orgId, [
          ...attachments.map((row) => row.id),
          ...unplaced.map((row) => row.id),
        ]).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        const keeps = (id: string, doc = 0) => doc === 1 || held.has(id);
        const taskCards = yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: WidgetRow,
          execute: () => sql`SELECT ${sql.literal(widgetColumns)} FROM avalon_widgets
            WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND type = 'task'
            ORDER BY widget_id`,
        })(input);
        // A turn answering a deleted message has nothing left to answer: it stops like one
        // aborted for its audience, and no later wake-up is given the message again.
        const aborted = yield* sql<{ wakeupId: string }>`
          UPDATE avalon_wakeups SET aborted_at = ${input.clearedAtMs}
          WHERE org_id = ${input.orgId} AND status = 'running' AND aborted_at IS NULL
            AND settled_at IS NULL
            AND wakeup_id IN (SELECT wakeup_id FROM avalon_events
              WHERE org_id = ${input.orgId} AND state = 'claimed' AND ${about})
          RETURNING wakeup_id AS "wakeupId"`;
        const dropped = yield* sql<{ agentId: string }>`
          UPDATE avalon_events SET state = 'expired'
          WHERE org_id = ${input.orgId} AND state IN ('queued', 'claimed') AND ${about}
          RETURNING agent_id AS "agentId"`;
        const open = yield* sql<{ id: string }>`SELECT waiting_id AS id FROM avalon_waiting
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND resolved_at IS NULL
          ORDER BY waiting_id`;
        // Waiting rows stay as history of what was asked, without the message or card they named.
        yield* sql`UPDATE avalon_waiting SET message_id = NULL, widget_id = NULL,
            resolved_at = COALESCE(resolved_at, ${input.clearedAt}),
            resolution = COALESCE(resolution, 'cancelled')
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        const waiting =
          open.length === 0
            ? []
            : yield* SqlSchema.findAll({
                Request: Schema.Unknown,
                Result: WaitingRow,
                execute: () => sql`SELECT ${sql.literal(waitingBaseColumns)} FROM avalon_waiting
                  WHERE org_id = ${input.orgId} AND waiting_id IN ${sql.in(open.map((row) => row.id))}
                  ORDER BY waiting_id`,
              })(input);
        yield* sql`DELETE FROM avalon_floor_grants WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`DELETE FROM avalon_floor_notices WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`DELETE FROM avalon_floor_runs WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`DELETE FROM avalon_ping_deliveries WHERE org_id = ${input.orgId} AND message_id IN (${said})`;
        yield* sql`DELETE FROM avalon_handoffs WHERE org_id = ${input.orgId} AND message_id IN (${said})`;
        yield* sql`DELETE FROM avalon_reactions WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* keepFileAccess({
          orgId: input.orgId,
          chatId: input.chatId,
          ids: attachments.flatMap((row) => (keeps(row.id, row.doc) ? [row.id] : [])),
          keptAtMs: input.clearedAtMs,
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        yield* sql`DELETE FROM avalon_message_attachments WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        // A removed card runs nothing: its sealed plans go, and the questions it asks close.
        const cards = sql`SELECT widget_id FROM avalon_widgets
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`UPDATE avalon_questions SET state = 'withdrawn', closed_at = ${input.clearedAtMs}
          WHERE org_id = ${input.orgId} AND state = 'open'
            AND (widget_id IN (${cards}) OR raise_widget_id IN (${cards}))`;
        // A send waiting on its Confirm here can no longer be confirmed: it goes stale, as an
        // ask replaced by a newer card does, and its held operation is refused with it.
        const stale = yield* sql<{ askId: string }>`UPDATE avalon_connection_asks
          SET state = 'stale', reason = ${CLEARED_ASK_REASON}, decided_at = ${input.clearedAtMs}
          WHERE org_id = ${input.orgId} AND state = 'open'
            AND (chat_id = ${input.chatId} OR widget_id IN (${cards}))
          RETURNING ask_id AS "askId"`;
        yield* syncAskOperations(
          sql,
          input.orgId,
          stale.map((row) => row.askId),
          "refused",
          CLEARED_ASK_REASON,
          input.clearedAtMs,
        );
        // A proposal still waiting on a card here was never decided: it goes with its card.
        // Decided ones stay as the record of what was decided, without the card.
        yield* sql`DELETE FROM avalon_receipt_proposals
          WHERE org_id = ${input.orgId} AND state = 'open' AND widget_id IN (${cards})`;
        yield* sql`DELETE FROM avalon_profile_changes WHERE org_id = ${input.orgId}
          AND applied_at IS NULL AND declined_at IS NULL AND widget_id IN (${cards})`;
        yield* sql`DELETE FROM avalon_list_proposals
          WHERE org_id = ${input.orgId} AND defined_at IS NULL AND widget_id IN (${cards})`;
        yield* sql`DELETE FROM avalon_pr_review_posts
          WHERE org_id = ${input.orgId} AND state = 'open' AND widget_id IN (${cards})`;
        yield* sql`DELETE FROM avalon_lead_deliveries
          WHERE org_id = ${input.orgId} AND widget_id IN (${cards})`;
        for (const { table, column } of CARD_POINTERS)
          yield* sql`UPDATE ${sql(table)} SET ${sql(column)} = NULL
            WHERE org_id = ${input.orgId} AND ${sql(column)} IN (${cards})`;
        for (const { table, column } of MESSAGE_POINTERS)
          yield* sql`UPDATE ${sql(table)} SET ${sql(column)} = NULL
            WHERE org_id = ${input.orgId} AND ${sql(column)} IN (${said})`;
        yield* sql`DELETE FROM avalon_message_names WHERE org_id = ${input.orgId} AND message_id IN (${said})`;
        yield* sql`DELETE FROM avalon_message_outside_media
          WHERE org_id = ${input.orgId} AND message_id IN (${said})`;
        yield* sql`DELETE FROM avalon_amount_notices WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`DELETE FROM avalon_reaction_wakes WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`DELETE FROM avalon_card_plans WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`DELETE FROM avalon_widgets WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`DELETE FROM avalon_turn_figures WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        yield* sql`DELETE FROM avalon_messages WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
        const pins = yield* sql`DELETE FROM avalon_chat_pins
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} RETURNING pin_id`;
        // `last_seq` keeps counting: members' read and join positions are seqs of this chat.
        const [counters] = yield* sql<{ lastSeq: number; lastChangeSeq: number }>`
          UPDATE avalon_chats SET last_message_at = NULL, change_seq = change_seq + 1,
            cleared_change_seq = change_seq + 1, cleared_seq = last_seq
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
          RETURNING last_seq AS "lastSeq", change_seq AS "lastChangeSeq"`;
        return {
          lastSeq: counters!.lastSeq,
          lastChangeSeq: counters!.lastChangeSeq,
          attachmentIds: [
            ...attachments.flatMap((row) => (keeps(row.id, row.doc) ? [] : [row.id])),
            ...unplaced.flatMap((row) => (keeps(row.id) ? [] : [row.id])),
          ],
          keptFiles: attachments.filter((row) => row.doc === 1).length,
          waiting,
          taskCards,
          abortedWakeupIds: aborted.map((row) => AvalonWakeupId.make(row.wakeupId)),
          agentIds: [...new Set(dropped.map((row) => AvalonAgentId.make(row.agentId)))],
          removedPins: pins.length > 0,
          staleSends: stale.length > 0,
        };
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(toRepositoryError("AvalonChatRepository.clearChat")),
    ),
  });
});
export const layer = Layer.effect(AvalonChatRepository, make);
