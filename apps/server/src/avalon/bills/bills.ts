import { sha256Hex } from "../shortHash.ts";

import {
  AVALON_BILL_BATCH_CARD,
  AVALON_BILLS_PER_TURN,
  AvalonBillBatchCard,
  AvalonBillBox,
  AvalonBillRead,
  avalonBillTaxFits,
  AvalonBillSaid,
  AvalonBillSaidBy,
  type AvalonBillRow,
  type AvalonBillsAddAnywayInput,
  AvalonBillsAddAnywayResult,
  AvalonBillsAddResult,
  type AvalonBillsDismissInput,
  AvalonBillsKeepReadChanged,
  type AvalonBillsKeepEnteredInput,
  AvalonBillsKeepEnteredResult,
  type AvalonBillsKeepReadInput,
  AvalonBillsKeepReadResult,
  type AvalonBillsListInput,
  type AvalonBillsReadAgainInput,
  type AvalonBillState,
} from "@t3tools/contracts/avalonBills";
import {
  AvalonAgentId,
  type AvalonAttachment,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  avalonWrittenWith,
  avalonFigure,
  formatAvalonMoney,
  isAvalonCurrency,
  parseAvalonMoney,
} from "@t3tools/contracts/avalonCurrency";
import type { AvalonEvent } from "@t3tools/contracts/avalonLead";
import { AvalonSignedMoney } from "@t3tools/contracts/avalonMoney";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@t3tools/shared/imageDimensions";
import { BILL_PHOTO_MAX_PIXELS } from "@t3tools/shared/avalonBillPhotoSize";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { capText, oneLine } from "../text.ts";
import type { PendingUploadOwner } from "../../assets/AttachmentUpload.ts";
import { resolveAttachmentPath } from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import type { DuplicateBillPlan } from "../widgets/cardPlans.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { typedSql } from "../chat/keySent.ts";
import { markOutside, outsideSource, type OutsideReadItem } from "../lead/OutsideContent.ts";
import { billsOnly } from "../lead/billsOnly.ts";
import { hashedEventId } from "../lead/eventIds.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { shownAsPicture } from "../lead/turn/content.ts";
import { PDF_PAGE_IMAGES } from "../lead/turn/pdfPageImages.ts";
import { ownerLevel, ownerLevelSql } from "../people/AvalonAccess.ts";
import { needsPersonSql } from "./openBatches.ts";
import { directChatWith } from "../triggers/deferralOrigin.ts";
import { personNamed } from "../people/personNamed.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import type { Who } from "../spaceEngine/types.ts";
import { cutBillPage } from "./billCutter.ts";
import { isPdf, mimeOf } from "../files/declaredType.ts";
import { billPhotoForModel } from "./billPhotoForModel.ts";
import {
  BILL_GRID,
  MAX_BILL_BOXES,
  paddedBillBox,
  refuseBillPage,
  validBillBox,
  type BillBox,
} from "./billCutterProtocol.ts";
import { countryFirst, homeCurrency, textLocale } from "../work/companyProfile.ts";
import { billReader } from "./billReader.ts";
import { currencyDigits, dayIn, farAbove } from "../work/money.ts";
import { fold } from "../work/nameMatch.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { matchingStatementBills, STATEMENT_WINDOW } from "../spaceEngine/feeds/ownCharges.ts";
import { makeSubscriptionOf } from "../spaceEngine/feeds/subscriptionOf.ts";
import { addDays } from "../dayText.ts";
import { TapHandover } from "../work/tapHandover.ts";
import { payloadHashOf } from "../operations/ActionGateway.ts";
import * as Operations from "../operations/Operations.ts";
import { ownerZone, workFailure } from "../work/recordRows.ts";
import { notAVendor } from "../work/vendorName.ts";
import { iso } from "../dayText.ts";
import { DAY_MS } from "../durations.ts";
import {
  billCategories,
  canAddToKind,
  canVoidBillRecord,
  checkBillCurrency,
  createBillRecord,
  findBillTarget,
  largestInBillTarget,
  NO_BILL_SPACE,
  NO_ROOM_FOR_BILL_PAYER,
  pausedMessage,
  payBillRecord,
  readSpaceRecords,
  recordsWithBills,
  requireBillPerson,
  requireBillTarget,
  billsNear,
  voidBillRecord,
  type BillRecordBrief,
  type BillTarget,
} from "./spaceTarget.ts";

/**
 * Bills in bulk. Avalon keeps one row per file's bytes from the moment it is added; the reading
 * agent reads each once in quiet turns Avalon queues (`bills.read`), and everything after a read is
 * this file's: the duplicate check, one suggested expense per bill read cleanly, the card.
 */

/** Avalon queues a bill on its own at most this often; the owner's Read again is beside it. */
const AUTO_READS = 2;
const UNCLEAR_CURRENCY = "Couldn't read: currency.";
const PAYER_WORDS_REQUIRED = "The message must say who paid or who is to be repaid.";
const COULD_NOT_READ = "Avalon Flow could not read this one";
const LEGACY_UNSHOWN_PHOTO = "Avalon can't read this kind of photo: add it as a JPEG or PNG.";
/** A clean read whose amount or date is the owner's to check: reading it again reads the same. */
const CHECK_IT = {
  farAbove: "The amount is far above your other bills: check it.",
  ahead: "The date is after today: check it.",
  old: "The date is more than ten years back: check it.",
} as const;
const BILL_CHANGED = "This bill changed since you saw it: look at it again.";
const CHECK_PAYMENT = "Choose whether this bill has been paid in Fix and keep.";
const READ_CLEAN: ReadonlyMap<string, "amount" | "date"> = new Map([
  [CHECK_IT.farAbove, "amount"],
  [CHECK_IT.ahead, "date"],
  [CHECK_IT.old, "date"],
]);
const checkOf = (problem: string | null, onlyCurrency: boolean) => {
  if (problem === CHECK_PAYMENT) return { readClean: true };
  const check = READ_CLEAN.get(problem ?? "");
  if (check !== undefined) return { readClean: true, check };
  return onlyCurrency ? { readClean: true } : {};
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notFound = new AvalonChatError({ reason: "not_found", message: "No such bill." });
const retryConflict = new AvalonChatError({
  reason: "not_allowed",
  message: "This request was already made with something else.",
});

const sha256 = (bytes: Uint8Array | string) => sha256Hex(bytes);
const billWidgetId = (batchId: string) => AvalonWidgetId.make(`bills:${batchId}`);
const batchIdFor = (key: string) => `b-${sha256(key).slice(0, 24)}`;

const isText = (file: Pick<ChatAttachment, "mimeType">) => mimeOf(file) === "text/plain";
/** A bill is a photo or a PDF; anything else is refused on its own. */
const isBillFile = (file: Pick<ChatAttachment, "type" | "mimeType" | "name">) =>
  file.type === "image" || mimeOf(file).startsWith("image/") || isPdf(file);
const NOT_A_BILL = "Only photos and PDFs are read as bills.";
/** A file's name as an add answers it: a chat file's may be longer than the answer carries. */
const answerName = (name: string) => capText(name, 200);

/**
 * `bill_read`'s figures are plain numbers, a dot for decimals, with no more decimals than the
 * currency has: "1.200" in euros reads two ways, so it is not read.
 */
const PLAIN_NUMBER = /^-?\d+(?:\.(\d+))?$/u;
const plainNumber = (figure: string | undefined, currency: string | undefined) => {
  const found = figure === undefined ? null : PLAIN_NUMBER.exec(figure.trim());
  if (found === null) return undefined;
  if (
    currency !== undefined &&
    isAvalonCurrency(currency) &&
    (found[1]?.length ?? 0) > currencyDigits(currency)
  )
    return undefined;
  return found[0];
};

const ReadJson = Schema.fromJsonString(
  Schema.Struct({
    vendor: Schema.optional(Schema.String),
    date: Schema.optional(Schema.String),
    amount: Schema.optional(Schema.String),
    currency: Schema.optional(Schema.String),
    currencyMark: AvalonBillRead.fields.currencyMark,
    paymentStatus: AvalonBillRead.fields.paymentStatus,
    currencyAssumed: Schema.optional(Schema.Literal(true)),
    tax: Schema.optional(Schema.String),
    category: Schema.optional(Schema.String),
    number: Schema.optional(Schema.String),
    enteredBy: Schema.optional(Schema.String),
    refused: Schema.optional(Schema.String),
  }),
);
const encodeRead = Schema.encodeEffect(ReadJson);
const decodeRead = Schema.decodeUnknownOption(ReadJson);
const storedReadOf = (json: string | null): typeof ReadJson.Type =>
  Option.getOrElse(decodeRead(json ?? "{}"), () => ({}));
const SaidJson = Schema.fromJsonString(
  Schema.Struct({ values: AvalonBillSaid, by: AvalonBillSaidBy }),
);
const decodeSaid = Schema.decodeUnknownOption(SaidJson);
const encodeSaid = Schema.encodeEffect(SaidJson);
const saidOf = (row: Row) => Option.getOrUndefined(decodeSaid(row.saidJson));
const printedOf = (row: Row): AvalonBillRead => {
  const {
    refused: _refused,
    enteredBy: _enteredBy,
    ...printed
  } = Option.getOrUndefined(decodeRead(row.readJson)) ?? {};
  return printed;
};
/** Held only for its currency mark, every other figure read: reading it again reads the same. */
const onlyCurrencyUnclear = (row: Row) => {
  if (row.problem !== UNCLEAR_CURRENCY) return false;
  const read = printedOf(row);
  return (
    read.vendor !== undefined &&
    !notAVendor(read.vendor) &&
    read.date !== undefined &&
    plainNumber(read.amount, undefined) !== undefined &&
    (read.tax === undefined || plainNumber(read.tax, undefined) !== undefined)
  );
};
// Reads saved before payment status existed are not proof of payment in either direction.
const needsPayment = (row: Row) =>
  row.recordId === null &&
  (row.state === "read" || row.state === "duplicate") &&
  !saidOf(row)?.values.paidBy &&
  !printedOf(row).paymentStatus;
const needsCheck = (row: Row) =>
  needsPayment(row) || READ_CLEAN.has(row.problem ?? "") || onlyCurrencyUnclear(row);
// A cut source is terminal, with a list of pages cut instead of a bill_read object.
const CutPages = Schema.fromJsonString(Schema.Array(Schema.Int));
const decodeCutPages = Schema.decodeUnknownOption(CutPages);
const encodeCutPages = Schema.encodeEffect(CutPages);
const BoxJson = Schema.fromJsonString(AvalonBillBox);
const encodeBox = Schema.encodeEffect(BoxJson);
const decodeBox = Schema.decodeUnknownOption(BoxJson);
const decodeBoxes = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(AvalonBillBox)));
const storedBoxes = (json: string | null) => Option.getOrUndefined(decodeBoxes(json)) ?? [];
const NOT_CUT = "json_type(read_json) IS NOT 'array'";
const SourceSlot = Schema.Struct({ id: Schema.String, photo: Schema.Boolean });
type SourceSlot = typeof SourceSlot.Type;
// Keep the original file order even when a cut inserts rows or a duplicate leaves no row.
const StoredCard = Schema.Struct({
  ...AvalonBillBatchCard.fields,
  sourceSlots: Schema.optional(Schema.Array(SourceSlot)),
});
type StoredCard = typeof StoredCard.Type;
const CardJson = Schema.decodeUnknownOption(StoredCard);
const sameCard = Schema.toEquivalence(StoredCard);
const Stored = Schema.fromJsonString(Schema.Unknown);
const decodeStored = Schema.decodeEffect(Stored);
const encodeStored = Schema.encodeEffect(Stored);
const decodeAdded = Schema.decodeUnknownEffect(AvalonBillsAddResult);
const decodeChatAdded = Schema.decodeUnknownEffect(
  Schema.Struct({
    ...AvalonBillsAddResult.fields,
    handoverPaidBy: Schema.optional(Schema.String),
    paidByRefusal: Schema.optional(Schema.String),
  }),
);
const decodeKept = Schema.decodeUnknownEffect(AvalonBillsKeepReadResult);
const decodeAnyway = Schema.decodeUnknownEffect(AvalonBillsAddAnywayResult);
const decodeEntered = Schema.decodeUnknownEffect(AvalonBillsKeepEnteredResult);

type Row = {
  readonly sha256: string;
  readonly attachmentId: string;
  readonly previewId: string | null;
  readonly chatId: string;
  readonly messageId: string;
  readonly name: string;
  readonly fileType: "image" | "file";
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly batchId: string;
  readonly position: number;
  readonly agentId: string;
  readonly cardChatId: string;
  readonly widgetId: string;
  readonly addedBy: string;
  readonly addedAt: number;
  readonly state: "waiting" | "reading" | "read" | "duplicate" | "unreadable";
  readonly eventId: string | null;
  readonly reads: number;
  readonly readJson: string | null;
  readonly saidJson: string | null;
  readonly problem: string | null;
  readonly duplicateOf: string | null;
  readonly recordId: string | null;
  readonly dismissedAt: number | null;
  readonly parentSha256: string | null;
  readonly cutPage: number | null;
  readonly cutBoxJson: string | null;
  readonly cut: number;
  readonly mailFrom: string | null;
  readonly mailAt: number | null;
  readonly mailUnconfirmed: number;
};
// A crop keeps its source's provenance through the two supported cuts.
const mailColumn = (column: "mail_from" | "mail_at") =>
  `COALESCE(b.${column}, (SELECT COALESCE(parent.${column}, original.${column})
    FROM avalon_bill_reads parent LEFT JOIN avalon_bill_reads original
      ON original.org_id = parent.org_id AND original.sha256 = parent.parent_sha256
    WHERE parent.org_id = b.org_id AND parent.sha256 = b.parent_sha256))`;
const COLUMNS = `sha256, attachment_id AS "attachmentId", preview_id AS "previewId",
  chat_id AS "chatId",
  message_id AS "messageId", name, file_type AS "fileType", mime_type AS "mimeType",
  size_bytes AS "sizeBytes",
  batch_id AS "batchId", position, agent_id AS "agentId", card_chat_id AS "cardChatId",
  widget_id AS "widgetId", added_by_person_id AS "addedBy", added_at AS "addedAt",
  CASE WHEN record_id IS NOT NULL AND state IN ('duplicate', 'unreadable') THEN 'read' ELSE state END AS state,
  event_id AS "eventId", reads, read_json AS "readJson", said_json AS "saidJson",
  CASE WHEN record_id IS NULL THEN problem END AS problem, duplicate_of AS "duplicateOf",
  record_id AS "recordId", dismissed_at AS "dismissedAt", parent_sha256 AS "parentSha256",
  cut_page AS "cutPage", cut_box_json AS "cutBoxJson", json_type(read_json) IS 'array' AS cut,
  ${mailColumn("mail_from")} AS "mailFrom", ${mailColumn("mail_at")} AS "mailAt",
  EXISTS (SELECT 1 FROM avalon_bill_mail m WHERE m.org_id = b.org_id AND m.batch_id = b.batch_id
    AND m.address = ${mailColumn("mail_from")} AND m.received_at = ${mailColumn("mail_at")}
    AND m.reason = 'unconfirmed') AS "mailUnconfirmed"`;

const batchRows = Effect.fn("AvalonBills.batchRows")(function* (
  orgId: AvalonOrgId,
  batchId: string,
  { includeCut = false } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
    WHERE org_id = ${orgId} AND batch_id = ${batchId}
      AND ${includeCut ? sql.literal("1") : sql.literal(NOT_CUT)}
    ORDER BY position, sha256`;
});
const billRow = Effect.fn("AvalonBills.billRow")(function* (orgId: AvalonOrgId, hash: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
    WHERE org_id = ${orgId} AND sha256 = ${hash}`;
  return row;
});

/** A retried write's first answer, or nothing; the same id asking for something else is refused. */
const storedAnswer = Effect.fn("AvalonBills.storedAnswer")(function* (
  orgId: AvalonOrgId,
  personId: string,
  kind: string,
  requestId: string,
  inputHash: string,
  legacyHash?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ inputHash: string; json: string }>`SELECT input_hash AS "inputHash",
      result_json AS json FROM avalon_bill_requests
    WHERE org_id = ${orgId} AND person_id = ${personId} AND kind = ${kind}
      AND request_id = ${requestId}`;
  if (row === undefined) return undefined;
  if (row.inputHash !== inputHash && row.inputHash !== legacyHash) return yield* retryConflict;
  return yield* decodeStored(row.json);
});
const keepAnswer = Effect.fn("AvalonBills.keepAnswer")(function* (
  orgId: AvalonOrgId,
  personId: string,
  kind: string,
  requestId: string,
  inputHash: string,
  result: unknown,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_bill_requests (org_id, person_id, kind, request_id, input_hash,
      result_json, created_at)
    VALUES (${orgId}, ${personId}, ${kind}, ${requestId}, ${inputHash},
      ${yield* encodeStored(result)}, ${yield* Clock.currentTimeMillis})
    ON CONFLICT DO NOTHING`;
});

const fileBytes = Effect.fn("AvalonBills.fileBytes")(function* (attachment: ChatAttachment) {
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = resolveAttachmentPath({ attachmentsDir, attachment });
  if (path === null) return yield* invalid(`${capText(attachment.name, 80)} couldn't be read.`);
  return yield* fs
    .readFile(path)
    .pipe(Effect.mapError(() => invalid(`${capText(attachment.name, 80)} couldn't be read.`)));
});

/** Where a batch's card goes: the adder's own direct chat with the reading agent. */
const cardChat = Effect.fn("AvalonBills.cardChat")(function* (
  orgId: AvalonOrgId,
  personId: string,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* directChatWith(sql, orgId, personId, agentId);
});

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const countText = (count: number) => counted(count, "bill");
const sourceText = (slots: ReadonlyArray<SourceSlot>) =>
  counted(slots.length, slots.every((file) => file.photo) ? "photo" : "file");
/** The card's words, the whole truth for a client that draws no card. */
const legacyCardText = (card: Omit<AvalonBillBatchCard, "text">) => {
  const count = countText(card.total) + (card.from === "mail" ? " from mail" : "");
  if (card.status === "reading") return `Reading ${count}: ${card.done} done.`;
  const parts = [
    card.counts.read > 0 ? `${card.counts.read} read` : undefined,
    card.counts.duplicate > 0
      ? `${card.counts.duplicate} ${card.counts.duplicate === 1 ? "looks like a duplicate" : "look like duplicates"}`
      : undefined,
    card.counts.unreadable > (card.counts.check ?? 0)
      ? `${card.counts.unreadable - (card.counts.check ?? 0)} couldn't be read`
      : undefined,
    (card.counts.check ?? 0) > 0
      ? `${card.counts.check} ${card.counts.check === 1 ? "needs" : "need"} a check`
      : undefined,
    card.counts.already > 0
      ? `${card.counts.already} ${card.counts.already === 1 ? "was" : "were"} already added`
      : undefined,
    (card.refused ?? 0) > 0
      ? `${card.refused} ${card.refused === 1 ? "isn't a photo or PDF" : "aren't photos or PDFs"}`
      : undefined,
  ].filter((part) => part !== undefined);
  return `${count}: ${parts.length === 0 ? "none to read" : parts.join(", ")}.`;
};

const cardText = (
  card: Omit<AvalonBillBatchCard, "text">,
  slots: ReadonlyArray<SourceSlot>,
  kept: number,
  needs: number,
  clean: number,
) => {
  if (card.from === "mail" || card.pausedUntil !== undefined) return legacyCardText(card);
  if (card.status === "reading") {
    const read = clean + kept;
    return `Reading ${sourceText(slots)}${read === 0 ? "" : `: ${countText(read)} read so far`}.`;
  }
  const needsYou = needs === 1 ? "needs you" : "need you";
  if (kept > 0) {
    const left = [
      clean > 0 ? `${clean} ready to keep` : undefined,
      needs > 0 ? `${needs} still ${needsYou}` : undefined,
    ].filter((part) => part !== undefined);
    return `${kept} kept.${left.length === 0 ? "" : ` ${left.join(", ")}.`}`;
  }
  if (clean + needs === 0) return "No bills to keep.";
  return `${countText(clean + needs)} from ${sourceText(slots)}: ${needs === 0 ? "all read cleanly" : `${clean} read cleanly, ${needs} ${needsYou}`}.`;
};

/**
 * Posts the batch's card, Avalon's own, for the adder alone, silent while Avalon reads; the bills' files
 * ride on it when they were added from Money, so every rule for a chat's files holds for them.
 */
const postCard = Effect.fn("AvalonBills.postCard")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly batchId: string;
  readonly card: StoredCard;
  readonly attachments: ReadonlyArray<AvalonAttachment>;
}) {
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;
  const widgetId = billWidgetId(input.batchId);
  const at = iso(yield* Clock.currentTimeMillis);
  const audience = (yield* ownerLevel(input.orgId, input.card.addedBy))
    ? ("owner" as const)
    : ("chat" as const);
  const message = yield* repo.insertMessage({
    orgId: input.orgId,
    chatId: input.chatId,
    audience,
    messageId: AvalonMessageId.make(`bills:${input.batchId}`),
    author: { _tag: "system" },
    kind: "system",
    body: input.card.text,
    ...(input.attachments.length === 0 ? {} : { attachments: input.attachments }),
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
    silent: true,
  });
  const widget = {
    orgId: input.orgId,
    chatId: input.chatId,
    messageId: message.messageId,
    widgetId,
    widgetClass: "native" as const,
    type: AVALON_BILL_BATCH_CARD,
    state: input.card,
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: at,
  };
  yield* repo.insertWidget({ ...widget, audience });
  yield* sql.afterCommit(
    hub.publish({ type: "message.posted", orgId: input.orgId, message: { ...message, widgetId } }),
  );
  yield* sql.afterCommit(
    hub.publish({ type: "widget.updated", orgId: input.orgId, widget: { ...widget, revision: 1 } }),
  );
  return { chatId: input.chatId, widgetId };
});

const waitingRows = Effect.fn("AvalonBills.waitingRows")(function* (
  orgId: AvalonOrgId,
  batchId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  // New crops wait for the turn that cut them; a read again need not wait on its old event.
  return yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
    WHERE org_id = ${orgId} AND batch_id = ${batchId} AND state = 'waiting'
      AND (b.reads > 0 OR NOT EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = b.org_id
        AND e.event_id = b.event_id AND e.state IN ('queued', 'claimed')))
    ORDER BY position, sha256`;
});

type RowAttachment = Pick<Row, "attachmentId" | "fileType" | "name" | "mimeType" | "sizeBytes">;

const rowAttachment = (row: RowAttachment): ChatAttachment => ({
  id: row.attachmentId,
  type: row.fileType,
  name: row.name,
  mimeType: row.mimeType,
  sizeBytes: row.sizeBytes,
});

const photoNeedsPreparation = (file: ChatAttachment) => !isPdf(file) && shownAsPicture(file);

const preparePhotos = Effect.fn("AvalonBills.preparePhotos")(function* (
  files: Iterable<ChatAttachment>,
) {
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const prepared = new Map<string, ChatAttachment | undefined>();
  for (const file of files) {
    if (photoNeedsPreparation(file) && !prepared.has(file.id))
      prepared.set(file.id, yield* billPhotoForModel(attachmentsDir, file));
  }
  return prepared;
});

const indexPreview = Effect.fn("AvalonBills.indexPreview")(function* (
  orgId: AvalonOrgId,
  row: RowAttachment & Pick<Row, "sha256">,
  photo: ChatAttachment | undefined,
) {
  if (photo === undefined || photo.id === row.attachmentId) return false;
  const sql = yield* SqlClient.SqlClient;
  const changed = yield* sql`UPDATE avalon_bill_reads SET preview_id = ${photo.id}
    WHERE org_id = ${orgId} AND sha256 = ${row.sha256}
      AND attachment_id = ${row.attachmentId} AND preview_id IS NOT ${photo.id}
    RETURNING sha256`;
  return changed.length > 0 && photo.sizeBytes < row.sizeBytes;
});

/** Bills and statements share the existing owner-level Money refresh revision. */
const touchBills = Effect.fn("AvalonBills.touchBills")(function* (orgId: AvalonOrgId) {
  yield* (yield* AvalonRefreshObserver).touch(orgId, "moneyStatements");
});

export class AvalonBillPreviews extends Context.Service<
  AvalonBillPreviews,
  {
    readonly start: (orgId: AvalonOrgId, batchId: string) => Effect.Effect<void>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/avalon/bills/bills/AvalonBillPreviews") {}

export const previewLayer = Layer.effect(
  AvalonBillPreviews,
  Effect.gen(function* () {
    const work = yield* FiberSet.make<void, never>();
    const services = yield* Effect.context<
      SqlClient.SqlClient | ServerConfig.ServerConfig | FileSystem.FileSystem
    >();
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    const copyBatch = Effect.fn("AvalonBills.copyBatch")(function* (
      orgId: AvalonOrgId,
      batchId: string,
    ) {
      let shown = false;
      for (const row of yield* batchRows(orgId, batchId)) {
        const file = rowAttachment(row);
        if (!photoNeedsPreparation(file) || row.previewId !== null) continue;
        const indexed = yield* billPhotoForModel(attachmentsDir, file).pipe(
          Effect.flatMap((photo) => indexPreview(orgId, row, photo)),
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not save a bill preview", { cause }).pipe(
              Effect.as(false),
            ),
          ),
        );
        shown ||= indexed;
      }
      // One refresh a batch: a copy takes longer than a refresh settles, so one a copy would
      // reload Money's screens once a photo.
      if (shown) yield* touchBills(orgId);
    });
    return AvalonBillPreviews.of({
      start: Effect.fn("AvalonBillPreviews.start")((orgId, batchId) =>
        copyBatch(orgId, batchId).pipe(
          Effect.provide(services),
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not prepare a batch's previews", { cause }),
          ),
          FiberSet.run(work, { startImmediately: false }),
          Effect.asVoid,
        ),
      ),
      drain: FiberSet.awaitEmpty(work),
    });
  }),
);

const billGroups = (
  rows: ReadonlyArray<Row>,
  photos: ReadonlyMap<string, ChatAttachment | undefined> | undefined,
) => {
  const groups: Array<Array<Row>> = [];
  let bytes = 0;
  for (const row of rows) {
    const last = groups.at(-1);
    const shown = photos?.get(row.attachmentId)?.sizeBytes ?? 0;
    if (
      last === undefined ||
      last.length >= AVALON_BILLS_PER_TURN ||
      bytes + shown > PDF_PAGE_IMAGES.bytesPerTurn
    ) {
      groups.push([row]);
      bytes = shown;
    } else {
      last.push(row);
      bytes += shown;
    }
  }
  return groups;
};

/** Queues a batch's waiting bills to its reader, a few a quiet turn, below anyone's message. */
const queueWaiting = Effect.fn("AvalonBills.queueWaiting")(function* (
  orgId: AvalonOrgId,
  batchId: string,
  prepared: ReadonlyMap<string, ChatAttachment | undefined> | undefined,
  recut?: {
    readonly hash: string;
    readonly note: string;
    readonly whole?: true;
    readonly keptBoxes: ReadonlyArray<BillBox>;
    readonly dismissedBoxes: ReadonlyArray<BillBox>;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* AvalonEventQueue;
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* waitingRows(orgId, batchId);
  // A photo no turn can show (a phone's HEIC) is told at once, without spending a turn.
  const unshown = rows.filter(
    (row) =>
      !isPdf(row) &&
      !isText(row) &&
      !shownAsPicture({ type: row.fileType, mimeType: row.mimeType }),
  );
  if (unshown.length > 0)
    yield* sql`UPDATE avalon_bill_reads SET state = 'unreadable', problem = ${REFUSAL_WORDS.unsupportedPhoto},
        read_at = ${now}
      WHERE org_id = ${orgId} AND sha256 IN ${sql.in(unshown.map((row) => row.sha256))}
        AND state = 'waiting'`;
  const failed = rows.filter(
    (row) => prepared?.has(row.attachmentId) && prepared.get(row.attachmentId) === undefined,
  );
  if (failed.length > 0)
    yield* sql`UPDATE avalon_bill_reads SET state = 'unreadable', problem = ${COULD_NOT_READ},
        read_at = ${now}
      WHERE org_id = ${orgId} AND sha256 IN ${sql.in(failed.map((row) => row.sha256))}
        AND state = 'waiting'`;
  const waiting = rows.filter(
    (row) =>
      isPdf(row) ||
      isText(row) ||
      (prepared === undefined
        ? photoNeedsPreparation(rowAttachment(row))
        : prepared.get(row.attachmentId) !== undefined),
  );
  let shown = false;
  for (const row of waiting)
    shown = (yield* indexPreview(orgId, row, prepared?.get(row.attachmentId))) || shown;
  if (shown) yield* touchBills(orgId);
  const priorIds = waiting.flatMap((row) =>
    row.parentSha256 === null && row.eventId !== null ? [row.eventId] : [],
  );
  const prior =
    priorIds.length === 0
      ? []
      : yield* sql<{
          hash: string;
          note: string;
          whole: number;
          kept: string | null;
          dismissed: string | null;
        }>`SELECT json_extract(json, '$.bills[0]') AS hash, json_extract(json, '$.note') AS note,
      json_type(json, '$.whole') IS 'true' AS whole, json_extract(json, '$.keptBoxes') AS kept, json_extract(json, '$.dismissedBoxes') AS dismissed
    FROM avalon_events WHERE org_id = ${orgId} AND event_id IN ${sql.in(priorIds)}
      AND tag = 'bills.read' AND json_type(json, '$.note') IS 'text'
      AND json_array_length(json, '$.bills') = 1`;
  const recuts = new Map(
    prior.map(({ hash, note, whole, kept, dismissed }) => [
      hash,
      {
        note,
        ...(whole === 1 ? { whole: true as const } : {}),
        keptBoxes: storedBoxes(kept),
        dismissedBoxes: storedBoxes(dismissed),
      },
    ]),
  );
  if (recut !== undefined) recuts.set(recut.hash, recut);
  const groups = [
    ...waiting.filter((row) => recuts.has(row.sha256)).map((row) => [row]),
    ...billGroups(
      waiting.filter((row) => !recuts.has(row.sha256)),
      prepared,
    ),
  ];
  for (const group of groups) {
    const first = group[0]!;
    const protection = recuts.get(first.sha256);
    const reads = Math.max(...group.map((row) => row.reads)) + 1;
    const key = `${orgId}:${batchId}:${group.map((row) => row.sha256).join(",")}:${reads}`;
    const eventId = hashedEventId("bills", key);
    const hashes = group.map((row) => row.sha256);
    const send = (agentId: AvalonAgentId) =>
      queue
        .enqueue({
          _tag: "bills.read",
          orgId,
          agentId,
          eventId,
          receivedAt: DateTime.makeUnsafe(now),
          dedupeKey: null,
          provenance: { _tag: "system" },
          chatId: AvalonChatId.make(first.cardChatId),
          batchId,
          bills: hashes,
          ...(protection === undefined
            ? {}
            : {
                note: protection.note,
                ...(protection.whole ? { whole: true } : {}),
                ...(protection.keptBoxes.length === 0 ? {} : { keptBoxes: protection.keptBoxes }),
                ...(protection.dismissedBoxes.length === 0
                  ? {}
                  : { dismissedBoxes: protection.dismissedBoxes }),
              }),
          ...(prepared !== undefined || group.every((row) => isPdf(row) || isText(row))
            ? { photosPrepared: true }
            : {}),
        })
        .pipe(
          Effect.as(true),
          Effect.catchTags({
            AvalonEventQueueRetiredAgent: () => Effect.succeed(false),
            AvalonEventQueueUnknownAgent: () => Effect.succeed(false),
          }),
        );
    let reader = AvalonAgentId.make(first.agentId);
    // A retired reader's bills go to the company's reader now; with none, they can't be read.
    if (!(yield* send(reader))) {
      const next = yield* billReader(orgId);
      if (next === undefined || next.agentId === reader || !(yield* send(next.agentId))) {
        yield* sql`UPDATE avalon_bill_reads SET state = 'unreadable', problem = ${COULD_NOT_READ},
            read_at = ${now}
          WHERE org_id = ${orgId} AND sha256 IN ${sql.in(hashes)} AND state = 'waiting'`;
        continue;
      }
      reader = next.agentId;
    }
    yield* sql`UPDATE avalon_bill_reads SET state = 'reading', event_id = ${eventId},
        reads = reads + 1, agent_id = ${reader}
      WHERE org_id = ${orgId} AND sha256 IN ${sql.in(hashes)} AND state = 'waiting'`;
  }
  return rows.length;
});

/** The bill's effective figures (paper read overlaid with what a person said). */
const effectiveRead = (row: Row, home: string) => {
  const printed = storedReadOf(row.readJson);
  const said = saidOf(row)?.values ?? {};
  const merged = printed.enteredBy === undefined ? { ...printed, ...said } : printed;
  const currency =
    merged.currency ??
    (merged.currencyMark === undefined
      ? home
      : currencyOfMark(merged.currencyMark, home)?.currency);
  const money = printedMoney(merged.amount, currency);
  const tax = printedMoney(merged.tax, currency);
  return {
    vendor: merged.vendor,
    date: merged.date,
    amount: merged.amount,
    currency,
    money,
    tax: tax?.minor === 0 ? undefined : tax,
    taxText: merged.tax,
    category: merged.category,
    number: merged.number,
    paymentStatus: merged.paymentStatus,
    paidBy: said.paidBy,
    enteredBy: printed.enteredBy,
  };
};

const billNumberKey = (v?: string) => v?.trim().toLowerCase() || undefined;
const isUnpaidRead = (s?: AvalonBillRead["paymentStatus"], by?: string) =>
  by === undefined && s === "unpaid";

/** What the person sees a bill as: its Space record's state once kept, else the read's state. */
const shownState = (row: Row, record: BillRecordBrief | undefined): AvalonBillState => {
  if (row.state === "waiting" || row.state === "reading") return "reading";
  if (row.recordId !== null) return record?.voided === true ? "dropped" : "kept";
  return needsPayment(row) ? "unreadable" : row.state;
};

const recordsById = Effect.fn("AvalonBills.recordsById")(function* (
  orgId: AvalonOrgId,
  who: Who,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Map<string, BillRecordBrief>();
  const found = yield* findBillTarget(orgId);
  const target = found._tag === "ready" ? found.target : undefined;
  const result = yield* readSpaceRecords(orgId, who, target, ids);
  const billRefs = [...new Set(ids.filter((id) => id.startsWith("bill:")))];
  if (billRefs.length === 0) return result;
  const hashes = billRefs.map((ref) => ref.slice(5));
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
    WHERE b.org_id = ${orgId} AND b.sha256 IN ${sql.in(hashes)}`;
  const home = yield* homeCurrency(orgId);
  const keptIds = rows.flatMap((row) => (row.recordId === null ? [] : [row.recordId]));
  const keptMap = yield* readSpaceRecords(orgId, who, target, keptIds);
  for (const row of rows) {
    const ref = `bill:${row.sha256}`;
    if (row.recordId !== null) {
      const kept = keptMap.get(row.recordId);
      if (kept !== undefined) {
        result.set(ref, kept);
        continue;
      }
    }
    const eff = effectiveRead(row, home);
    result.set(ref, {
      recordId: ref,
      key: ref,
      rev: row.reads,
      title:
        eff.vendor !== undefined && eff.date !== undefined
          ? titleOf(eff.vendor, eff.date)
          : row.name,
      stage: null,
      voided: row.dismissedAt !== null,
      minor: eff.money?.minor ?? null,
      currency: eff.money?.currency ?? eff.currency ?? null,
      day: eff.date ?? null,
      category: eff.category ?? null,
      vendor: eff.vendor ?? null,
      tax: eff.tax ?? null,
    });
  }
  return result;
});

const keepableRows = (rows: ReadonlyArray<Row>) =>
  new Map(
    rows.flatMap((row) =>
      row.dismissedAt === null &&
      row.state === "read" &&
      row.recordId === null &&
      row.mailUnconfirmed !== 1 &&
      !needsPayment(row)
        ? [[row.sha256, row] as const]
        : [],
    ),
  );

const keepableSummary = (rows: ReadonlyMap<string, Row>) => ({
  count: rows.size,
  revision: sha256(
    JSON.stringify([...rows].map(([bill, row]) => [bill, row.readJson, row.saidJson, row.reads])),
  ).slice(0, 24),
});

/** What one tap on this bill's row must still find; undefined when no one tap may keep it. */
const keepRevisionOf = (row: Row) => {
  const one = keepableRows([row]);
  return one.size === 0 ? undefined : keepableSummary(one).revision;
};

const cardTotals = (
  rows: ReadonlyMap<string, Row>,
  home: string,
  categories: ReadonlyArray<string>,
) => {
  const sums = new Map<string, Map<string, bigint>>();
  for (const row of rows.values()) {
    const eff = effectiveRead(row, home);
    if (eff.money === undefined) continue;
    const { minor, currency } = eff.money;
    const matched =
      eff.category === undefined
        ? undefined
        : categories.find((one) => one.toLowerCase() === eff.category?.toLowerCase());
    const label = matched ?? "No category";
    const byCategory = sums.get(currency) ?? new Map<string, bigint>();
    byCategory.set(label, (byCategory.get(label) ?? 0n) + BigInt(minor));
    sums.set(currency, byCategory);
  }
  return [...sums.keys()].sort().map((currency) => ({
    currency,
    categories: [...sums.get(currency)!]
      .sort(([a, left], [b, right]) =>
        left > right ? -1 : left < right ? 1 : a < b ? -1 : a > b ? 1 : 0,
      )
      .map(([category, minor]) => ({
        category,
        amount: formatAvalonMoney(minor, currency, { bare: true, cents: "always" }),
      })),
  }));
};

const sourceSlot = (file: ChatAttachment): SourceSlot => ({
  id: file.id,
  photo: !isPdf(file) && (file.type === "image" || mimeOf(file).startsWith("image/")),
});

const billNames = (rows: ReadonlyArray<Row>, slots: ReadonlyArray<SourceSlot> | undefined) => {
  const byHash = new Map(rows.map((row) => [row.sha256, row]));
  const sources =
    slots ??
    rows.filter((row) => row.parentSha256 === null).map((row) => sourceSlot(rowAttachment(row)));
  const roots = new Map<string, string>();
  for (const [i, { id, photo }] of sources.entries())
    if (!roots.has(id)) roots.set(id, `${photo ? "Photo" : "File"} ${i + 1}`);
  const nameFor = (row: Row): string => {
    if (row.parentSha256 === null) return roots.get(row.attachmentId) ?? `File ${row.position + 1}`;
    const parent = byHash.get(row.parentSha256);
    const piece = pieceNumber(row.name);
    if (parent === undefined || piece === null) return `File ${row.position + 1}`;
    const page = isPdf(rowAttachment(parent)) ? ` · page ${row.cutPage ?? 1}` : "";
    return `${nameFor(parent)}${page} · bill ${piece[1]} of ${piece[2]}`;
  };
  return { sources, nameFor, byHash };
};

const missingFields = ["date", "amount", "who was paid", "currency", "tax"];
const listWords = (words: ReadonlyArray<string>) =>
  words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

const ALREADY_RECORDED = "It looks like an expense already recorded.";
const SUPERSEDED_BY_CONFIRMED = "Replaced by a confirmed bill for the same expense.";
const UNCONFIRMED_KEEP_REASON =
  "sender not confirmed by the mail server: keep it in Review only if you expected it.";

const needReason = (row: Row, records: ReadonlyMap<string, BillRecordBrief>) => {
  if (row.state === "duplicate" && row.problem === SUPERSEDED_BY_CONFIRMED) {
    const twin = row.duplicateOf === null ? undefined : records.get(row.duplicateOf);
    return twin !== undefined && !twin.key.startsWith("bill:")
      ? `replaced by ${twin.key} from a confirmed sender.`
      : "replaced by a confirmed bill for the same expense.";
  }
  if (needsPayment(row)) return CHECK_PAYMENT;
  if (row.mailUnconfirmed === 1) return UNCONFIRMED_KEEP_REASON;
  if (row.state === "duplicate") {
    const twin = row.duplicateOf === null ? undefined : records.get(row.duplicateOf);
    if (twin !== undefined && !twin.key.startsWith("bill:"))
      return `looks like ${twin.key}, already recorded.`;
    return "looks like an expense already recorded.";
  }
  if (row.state === "read" && row.recordId !== null && records.has(row.recordId))
    return "the expense's state changed: check it.";
  if (
    row.problem === NO_BILL_SPACE ||
    (row.problem !== null &&
      (row.problem.includes("only keeps amounts in") || row.problem.includes("is paused")))
  )
    return row.problem;
  switch (row.problem) {
    case CHECK_PAYMENT:
      return CHECK_PAYMENT;
    case UNCLEAR_CURRENCY:
      return "the currency isn't clear.";
    case CHECK_IT.farAbove:
      return "the amount is far above your other bills: check it.";
    case CHECK_IT.ahead:
      return "the date is after today: check it.";
    case CHECK_IT.old:
      return "the date is more than ten years back: check it.";
    case "It is for 0":
      return "the amount is zero: no expense.";
    case LEGACY_UNSHOWN_PHOTO:
    case REFUSAL_WORDS.unsupportedPhoto:
      return REFUSAL_WORDS.unsupportedPhoto;
  }
  // Recognize only the exact reader example; no word from the reader goes onto the card.
  if (row.problem !== null && /^[^:]+: two different totals[.!]?$/iu.test(row.problem))
    return "two different totals.";
  const missing = /^Couldn't read: ([^.]+)/u.exec(row.problem ?? "")?.[1]?.split(", ") ?? [];
  const known = missingFields
    .filter((field) => missing.includes(field))
    .map((field) => (field === "who was paid" ? "payee" : field));
  if (known.length === 1)
    return known[0] === "tax" ? "the tax amount needs a check." : `no ${known[0]} printed.`;
  if (known.length > 1) return `missing ${listWords(known)}.`;
  return "couldn't be read.";
};

const cardCorrections = Effect.fn("AvalonBills.cardCorrections")(function* (
  orgId: AvalonOrgId,
  rows: ReadonlyArray<Row>,
  records: ReadonlyMap<string, BillRecordBrief>,
  nameFor: (row: Row) => string,
) {
  const groups = new Map<
    string,
    { field: keyof AvalonBillSaid; value: string; rows: Array<Row> }
  >();
  for (const row of rows) {
    const state = shownState(row, records.get(row.recordId ?? ""));
    if (row.dismissedAt !== null || state === "kept" || state === "dropped") continue;
    const values = saidOf(row)?.values ?? {};
    for (const [field, value] of Object.entries(values) as Array<[keyof AvalonBillSaid, string]>) {
      const key = `${field}:${value}`;
      const group = groups.get(key) ?? { field, value, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    }
  }
  const all = [...groups.values()];
  const shown = all.slice(0, 10);
  const payers = shown.filter(({ field }) => field === "paidBy").map(({ value }) => value);
  const sql = yield* SqlClient.SqlClient;
  const names =
    payers.length === 0
      ? []
      : yield* sql<{ id: string; name: string }>`
    SELECT person_id AS id, display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id IN ${sql.in([...new Set(payers)])}`;
  const lines = shown.map(({ field, value, rows }) => {
    const name = nameFor(rows[0]!).replace(/ · bill (\d+) of \d+/gu, ", bill $1");
    const one = rows.length === 1;
    const whom = one ? name : countText(rows.length);
    const are = one ? "is" : "are";
    let words: string;
    switch (field) {
      case "date": {
        const [year, month, day] = value.split("-");
        words = `${whom} ${are} dated ${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
        break;
      }
      case "category":
        words = `${whom} ${are} ${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
        break;
      case "paidBy":
        words = `${whom} ${are} to be repaid to ${names.find(({ id }) => id === value)?.name ?? "a teammate"}`;
        break;
      default:
        words = one
          ? `${whom}'s ${fieldLabel(field)} is ${value}`
          : `${whom} have ${fieldLabel(field)} ${value}`;
    }
    return capText(oneLine(`You said: ${words}`), 299) + ".";
  });
  const extra = all.slice(10);
  return {
    lines,
    more: extra.length,
    hidden: new Set(extra.flatMap(({ rows }) => rows.map(({ sha256 }) => sha256))),
  };
});

/**
 * A record that holds a bill's own file answers that bill, and one taken back since leaves it
 * waiting as it was. What it was read as stays on its row. Answers with the batches that moved.
 */
const settleHeld = Effect.fn("AvalonBills.settleHeld")(function* (
  orgId: AvalonOrgId,
  batchId?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const here = batchId === undefined ? sql`` : sql`AND b.batch_id = ${batchId}`;
  const moved = yield* sql<{ batchId: string }>`UPDATE avalon_bill_reads AS b SET record_id = NULL
    WHERE b.org_id = ${orgId} ${here} AND b.record_id IS NOT NULL AND 'reverse' = (
      SELECT c.op FROM avalon_engine_ids i JOIN avalon_engine_changes c ON c.rid = i.rid
      WHERE i.org_id = b.org_id AND i.id = b.record_id ORDER BY c.seq DESC LIMIT 1)
    RETURNING batch_id AS "batchId"`;
  const batches = new Set(moved.map((row) => row.batchId));
  const open = yield* sql<{ sha256: string; batchId: string; state: string }>`SELECT b.sha256,
      b.batch_id AS "batchId", b.state FROM avalon_bill_reads b
    WHERE b.org_id = ${orgId} ${here} AND ${sql.literal(needsPersonSql)}`;
  const held = yield* recordsWithBills(
    orgId,
    open.map((row) => row.sha256),
  );
  for (const row of open) {
    const recordId = held.get(row.sha256);
    if (recordId === undefined) continue;
    yield* sql`UPDATE avalon_bill_reads SET record_id = ${recordId}
      WHERE org_id = ${orgId} AND sha256 = ${row.sha256}`;
    if (row.state === "duplicate")
      yield* closeDuplicate(orgId, row.sha256, "A record now has this bill's file.");
    batches.add(row.batchId);
  }
  return batches;
});

/** Every bill records have answered or left since, each card redrawn. */
const answerFromRecords = Effect.fn("AvalonBills.answerFromRecords")(function* (
  orgId: AvalonOrgId,
) {
  for (const batchId of yield* settleHeld(orgId)) yield* refreshCard(orgId, batchId);
});

/** Runs it at start, then after every change where bills are kept, by any road. */
export const followRecords = Effect.fn("AvalonBills.followRecords")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const { seq } = yield* store.company(orgId);
  yield* Stream.succeed(undefined).pipe(
    Stream.concat(store.changes(orgId, seq ?? 0)),
    Stream.filterEffect((change) =>
      findBillTarget(orgId).pipe(
        Effect.map(
          (found) =>
            change === undefined ||
            change.definition ||
            (found._tag === "ready" && change.kinds.includes(found.target.kind)),
        ),
        Effect.orElseSucceed(() => true),
      ),
    ),
    // While one pass runs, any number of changes ask for one more.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach(() =>
      sql
        .withTransaction(answerFromRecords(orgId))
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not match bills to records", Cause.pretty(cause)),
          ),
        ),
    ),
  );
});

/**
 * Redraws a batch's card from its rows: progress while Avalon reads, the counts when done. Once done
 * it waits on the adder while a bill still needs them, which rings them once; else it closes.
 * `pause` holds reading until a time (the daily limit) or ends the hold; left out, a hold stands
 * until its time.
 */
const refreshCard = Effect.fn("AvalonBills.refreshCard")(function* (
  orgId: AvalonOrgId,
  batchId: string,
  {
    pause,
    newlyAlready = 0,
    appended = [],
    appendedNotes = [],
    progressOnly = false,
  }: {
    readonly pause?: number | null;
    readonly newlyAlready?: number;
    readonly appended?: ReadonlyArray<SourceSlot>;
    readonly appendedNotes?: ReadonlyArray<string>;
    readonly progressOnly?: boolean;
  } = {},
) {
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;
  yield* settleHeld(orgId, batchId);
  const found = yield* repo.getWidget({ orgId, widgetId: billWidgetId(batchId) });
  if (Option.isNone(found)) return;
  const stored = Option.getOrUndefined(CardJson(found.value.state));
  if (stored === undefined) return;
  const now = yield* Clock.currentTimeMillis;
  const all = yield* batchRows(orgId, batchId, { includeCut: true });
  const rows = all.filter((row) => row.cut === 0);
  const viewer = yield* whoFor(orgId, stored.addedBy);
  const records = yield* recordsById(
    orgId,
    viewer,
    rows.flatMap(({ recordId, duplicateOf }) =>
      [recordId, duplicateOf].filter((id) => id !== null),
    ),
  );
  const keepable = keepableRows(rows);
  const sourceSlots =
    stored.sourceSlots === undefined
      ? undefined
      : appended.length === 0
        ? stored.sourceSlots
        : [...stored.sourceSlots, ...appended];
  const { sources, nameFor } = billNames(all, sourceSlots);
  const said = yield* cardCorrections(orgId, rows, records, nameFor);
  const offered = new Map([...keepable].filter(([hash]) => !said.hidden.has(hash)));
  const kept = rows.filter(
    (row) =>
      row.dismissedAt === null && shownState(row, records.get(row.recordId ?? "")) === "kept",
  ).length;
  const problemRows = rows.filter(
    (row) =>
      row.dismissedAt === null &&
      !keepable.has(row.sha256) &&
      ["read", "duplicate", "unreadable"].includes(
        shownState(row, records.get(row.recordId ?? "")),
      ),
  );
  const pending = rows.filter((row) => row.state === "waiting" || row.state === "reading").length;
  const counts = {
    read: rows.filter((row) => row.state === "read").length,
    duplicate: rows.filter((row) => row.state === "duplicate").length,
    unreadable: rows.filter((row) => row.state === "unreadable").length,
    check: rows.filter((row) => row.state === "unreadable" && needsCheck(row)).length,
    already: stored.counts.already + newlyAlready,
  };
  const total = rows.length + counts.already;
  const reader = all.find((row) => row.state === "waiting" || row.state === "reading")?.agentId;
  const status = reader === undefined ? ("done" as const) : ("reading" as const);
  const held =
    pause === null
      ? undefined
      : pause !== undefined
        ? pause
        : stored.pausedUntil === undefined
          ? undefined
          : Date.parse(stored.pausedUntil);
  const pausedUntil = status === "reading" && held !== undefined && held > now ? held : undefined;
  const {
    pausedUntil: _held,
    said: _said,
    saidMore: _saidMore,
    notes: storedNotes,
    ...rest
  } = stored;
  const notes = mergeCardNotes(storedNotes, appendedNotes);
  const base = {
    ...rest,
    status,
    total,
    done: total - pending,
    counts,
    ...(sourceSlots === undefined ? {} : { sourceSlots }),
    keepable: keepableSummary(offered),
    ...(said.lines.length === 0 ? {} : { said: said.lines }),
    ...(said.more === 0
      ? {}
      : { saidMore: `And ${said.more} more changes of yours: keep those in Review.` }),
    ...(notes.length === 0 ? {} : { notes }),
    totals: cardTotals(
      keepable,
      yield* homeCurrency(orgId),
      keepable.size === 0 ? [] : yield* billCategories(orgId),
    ),
    needs: problemRows
      .slice(0, 5)
      .map((row) => ({ name: nameFor(row), reason: needReason(row, records) })),
    needsMore: Math.max(0, problemRows.length - 5),
    ...(pausedUntil === undefined ? {} : { pausedUntil: iso(pausedUntil) }),
  };
  const text = cardText(base, sources, kept, problemRows.length, keepable.size);
  const card: StoredCard = {
    ...base,
    text:
      pausedUntil === undefined || reader === undefined
        ? text
        : `${text} Paused until ${yield* clockTime(orgId, pausedUntil)}: today's limit for ${yield* agentName(orgId, reader)} is used up.`,
  };
  const open = rows.some((row) => {
    if (row.dismissedAt !== null) return false;
    const shown = shownState(row, records.get(row.recordId ?? ""));
    return shown === "read" || shown === "duplicate" || shown === "unreadable";
  });
  // Only an owner keeps bills, so a card never waits on a teammate who handed some over.
  const byOwner = yield* ownerLevel(orgId, stored.addedBy);
  const awaiting = progressOnly
    ? found.value.awaiting
    : byOwner && open && (stored.from === "mail" || status === "done")
      ? [stored.addedBy]
      : [];
  const closed = progressOnly ? found.value.closedAt !== null : status === "done" && !open;
  const rowName = sourceSlots === undefined ? undefined : nameFor;
  if (
    sameCard(stored, card) &&
    found.value.awaiting.length === awaiting.length &&
    (found.value.closedAt !== null) === closed
  )
    return rowName;
  const at = iso(yield* Clock.currentTimeMillis);
  const audience = byOwner ? ("owner" as const) : ("chat" as const);
  const widget = yield* repo.updateWidget({
    ...found.value,
    audience,
    state: card,
    awaiting,
    expectedRevision: found.value.revision,
    closedAt: closed ? (found.value.closedAt ?? at) : null,
    updatedAt: at,
  });
  yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId, widget }));
  if (stored.text !== card.text) {
    // A chat list's line is the card message's body: it says what the card says now.
    const messageId = AvalonMessageId.make(`bills:${batchId}`);
    yield* sql`UPDATE avalon_messages SET body = ${card.text}
      WHERE org_id = ${orgId} AND message_id = ${messageId}`;
    const message = yield* repo.getMessage({ orgId, messageId });
    if (Option.isSome(message))
      yield* sql.afterCommit(
        hub.publish({ type: "message.changed", orgId, message: message.value }),
      );
  }
  return rowName;
});

/** A time on the company's clock, as the card's words say it. */
const clockTime = Effect.fn("AvalonBills.clockTime")(function* (orgId: AvalonOrgId, at: number) {
  return formatAvalonWhen(at, "time", {
    zone: yield* ownerZone(orgId),
    locale: yield* textLocale(orgId),
  });
});
const agentName = Effect.fn("AvalonBills.agentName")(function* (
  orgId: AvalonOrgId,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [agent] = yield* sql<{ name: string }>`SELECT COALESCE(l.name, a.display_name) AS name
    FROM avalon_agents a LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.agent_id = ${agentId}`;
  return agent?.name ?? "the agent";
});

const batchesOf = (events: ReadonlyArray<AvalonEvent>) =>
  new Set(events.flatMap((event) => (event._tag === "bills.read" ? [event.batchId] : [])));
/**
 * Bills turns the daily limit held until `until`: each batch's card says so once, in place of a
 * line in the chat per turn.
 */
export const paused = Effect.fn("AvalonBills.paused")(function* (
  orgId: AvalonOrgId,
  events: ReadonlyArray<AvalonEvent>,
  until: number,
) {
  const batches = batchesOf(events);
  if (batches.size === 0) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.forEach(batches, (batchId) => refreshCard(orgId, batchId, { pause: until }), {
      discard: true,
    }),
  );
});
/** A bills turn starting: its batches' cards say they are reading again. */
export const resumed = Effect.fn("AvalonBills.resumed")(function* (
  orgId: AvalonOrgId,
  events: ReadonlyArray<AvalonEvent>,
) {
  const batches = batchesOf(events);
  if (batches.size === 0) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.forEach(batches, (batchId) => refreshCard(orgId, batchId, { pause: null }), {
      discard: true,
    }),
  );
});

type BillMail = { readonly from: string; readonly at: number };
const MORE_NOTES_PATTERN = /^And (\d+) more notes\.$/u;
const mergeCardNotes = (
  existing: ReadonlyArray<string> | undefined,
  added: ReadonlyArray<string> | undefined,
) => {
  const prevMore = Number(MORE_NOTES_PATTERN.exec(existing?.at(-1) ?? "")?.[1] ?? 0) || 0;
  const prior = (existing ?? []).filter((line) => !MORE_NOTES_PATTERN.test(line));
  const all = [
    ...new Set([...prior, ...(added ?? []).map((line) => capText(line.trim(), 300))]),
  ].filter((line) => line !== "");
  if (all.length <= 10 && prevMore === 0) return all;
  const overflow = Math.max(0, all.length - 9) + prevMore;
  return [...all.slice(0, 9), `And ${overflow} more notes.`];
};

/** Bills stored and waiting to be queued, in one transaction with their card. */
const insertBills = Effect.fn("AvalonBills.insertBills")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly batchId: string;
  readonly agentId: string;
  readonly cardChatId: AvalonChatId;
  readonly addedBy: string;
  readonly startPosition?: number;
  readonly saidJson?: string;
  readonly mail?: BillMail;
  readonly source?: { readonly sha256: string; readonly page: number; readonly eventId: string };
  readonly files: ReadonlyArray<{
    readonly attachment: AvalonAttachment;
    readonly sha256: string;
    readonly chatId: string;
    readonly messageId: string;
    readonly boxJson?: string;
  }>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const added: Array<string> = [];
  const parent = input.source?.sha256 ?? null;
  const page = input.source?.page ?? null;
  const eventId = input.source?.eventId ?? null;
  for (const [index, file] of input.files.entries()) {
    const position = (input.startPosition ?? 0) + index;
    const box = file.boxJson ?? null;
    const inserted =
      yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id,
        message_id, name, file_type, mime_type, size_bytes, batch_id, position, agent_id,
        card_chat_id, widget_id, added_by_person_id, added_at, state, event_id,
        parent_sha256, cut_page, cut_box_json, mail_from, mail_at, said_json)
      VALUES (${input.orgId}, ${file.sha256}, ${file.attachment.id}, ${file.chatId},
        ${file.messageId}, ${file.attachment.name}, ${file.attachment.type},
        ${file.attachment.mimeType},
        ${file.attachment.sizeBytes}, ${input.batchId}, ${position}, ${input.agentId},
        ${input.cardChatId}, ${billWidgetId(input.batchId)}, ${input.addedBy}, ${now}, 'waiting',
        ${eventId}, ${parent}, ${page}, ${box}, ${input.mail?.from ?? null}, ${input.mail?.at ?? null}, ${input.saidJson ?? null})
      ON CONFLICT DO NOTHING RETURNING sha256`;
    // A dismissed or orphaned bill comes back as this batch's, on this file, to be read anew.
    const revived =
      inserted.length > 0
        ? []
        : yield* sql`UPDATE avalon_bill_reads AS b SET attachment_id = ${file.attachment.id},
              preview_id = CASE WHEN b.attachment_id = ${file.attachment.id} THEN preview_id END,
              chat_id = ${file.chatId}, message_id = ${file.messageId},
              name = ${file.attachment.name}, file_type = ${file.attachment.type},
              mime_type = ${file.attachment.mimeType}, size_bytes = ${file.attachment.sizeBytes},
              batch_id = ${input.batchId}, position = ${position}, agent_id = ${input.agentId},
              card_chat_id = ${input.cardChatId}, widget_id = ${billWidgetId(input.batchId)},
              added_by_person_id = ${input.addedBy}, added_at = ${now}, state = 'waiting',
              event_id = ${eventId}, reads = 0, read_json = NULL, problem = NULL, duplicate_of = NULL,
              said_json = ${input.saidJson ?? null}, read_at = NULL, dismissed_at = NULL, parent_sha256 = ${parent}, cut_page = ${page},
              cut_box_json = ${box}, mail_from = ${input.mail?.from ?? null},
              mail_at = ${input.mail?.at ?? null}
            WHERE b.org_id = ${input.orgId} AND b.sha256 = ${file.sha256}
              AND ${revivable(sql)}
            RETURNING sha256`;
    if (inserted.length > 0 || revived.length > 0) added.push(file.sha256);
  }
  return added;
});

/**
 * A bill with no expense that its owner dismissed, or whose file is on no message any more (its
 * chat was cleared): the same bytes added again bring it back to be read.
 */
const revivable = (sql: SqlClient.SqlClient) =>
  sql.literal(`(b.record_id IS NULL AND (b.dismissed_at IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM avalon_message_attachments a JOIN avalon_messages m ON m.org_id = a.org_id
      AND m.message_id = a.message_id
    WHERE a.org_id = b.org_id AND a.attachment_id = b.attachment_id AND m.status <> 'deleted')))`);

type Known = {
  readonly expense: string | undefined;
  readonly dropped: boolean;
  readonly revive: boolean;
  readonly batchId: string;
};
/** The files already a bill in this company: the expense made for each, and whether it returns. */
const alreadyAdded = Effect.fn("AvalonBills.alreadyAdded")(function* (
  orgId: AvalonOrgId,
  who: Who,
  hashes: ReadonlyArray<string>,
) {
  if (hashes.length === 0) return new Map<string, Known>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    sha256: string;
    recordId: string | null;
    revive: number;
    batchId: string;
  }>`SELECT b.sha256, b.record_id AS "recordId", ${revivable(sql)} AS revive,
      b.batch_id AS "batchId"
    FROM avalon_bill_reads b
    WHERE b.org_id = ${orgId} AND b.sha256 IN ${sql.in([...new Set(hashes)])} ORDER BY b.sha256`;
  const records = yield* recordsById(
    orgId,
    who,
    rows.flatMap((row) => (row.recordId === null ? [] : [row.recordId])),
  );
  return new Map(
    rows.map((row) => {
      const record = row.recordId === null ? undefined : records.get(row.recordId);
      return [
        row.sha256,
        {
          expense: row.recordId ?? undefined,
          dropped: record?.voided === true,
          revive: row.revive === 1,
          batchId: row.batchId,
        },
      ];
    }),
  );
});

type Prepared = {
  readonly accepted: ReadonlyArray<{
    readonly attachment: AvalonAttachment;
    readonly sha256: string;
    /** The id the person sent it under, before the claim renamed it. */
    readonly sentId?: string | undefined;
  }>;
  readonly refused: ReadonlyArray<{
    readonly name: string;
    readonly reason: string;
    /** The id the person sent it under, so a client can mark that chosen file refused. */
    readonly sentId?: string | undefined;
  }>;
};

/**
 * The batch itself: new bills stored, the rest told as already added; the card posted and the
 * first groups queued. Runs in the caller's transaction; `onMessage` says where files live.
 */
const startBatch = Effect.fn("AvalonBills.startBatch")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly batchId: string;
  readonly agentId: string;
  readonly cardChatId: AvalonChatId;
  readonly addedBy: string;
  readonly prepared: Prepared;
  readonly saidJson?: string;
  readonly mail?: BillMail;
  readonly notes?: ReadonlyArray<string>;
  readonly photos?: ReadonlyMap<string, ChatAttachment | undefined>;
  /** Files added from Money ride on the card's message; files from chat stay on theirs. */
  readonly source:
    | { readonly _tag: "card" }
    | { readonly _tag: "message"; readonly chatId: string; readonly messageId: string };
}) {
  const known = yield* alreadyAdded(
    input.orgId,
    yield* whoFor(input.orgId, input.addedBy),
    input.prepared.accepted.map((file) => file.sha256),
  );
  const seen = new Set<string>();
  const fresh: Array<Prepared["accepted"][number]> = [];
  const already: Array<AvalonBillsAddResult["already"][number]> = [];
  for (const file of input.prepared.accepted) {
    const prior = known.get(file.sha256);
    if ((prior !== undefined && !prior.revive) || seen.has(file.sha256)) {
      already.push({
        name: answerName(file.attachment.name),
        sha256: file.sha256,
        ...(prior?.expense === undefined ? {} : { expense: prior.expense }),
        ...(prior?.dropped === true ? { dropped: true } : {}),
        ...(file.sentId === undefined ? {} : { attachmentId: file.sentId }),
        batchId: prior?.batchId ?? input.batchId,
      });
      continue;
    }
    seen.add(file.sha256);
    fresh.push(file);
  }
  const sourceSlots = input.prepared.accepted.map(({ attachment }) => sourceSlot(attachment));
  const base = {
    batchId: input.batchId,
    sourceSlots,
    keepable: keepableSummary(new Map()),
    totals: [],
    needs: [],
    needsMore: 0,
    status: "reading" as const,
    total: fresh.length + already.length,
    done: already.length,
    counts: { read: 0, duplicate: 0, unreadable: 0, check: 0, already: already.length },
    ...(input.prepared.refused.length === 0 ? {} : { refused: input.prepared.refused.length }),
    addedBy: AvalonPersonId.make(input.addedBy),
    ...(input.mail === undefined ? {} : { from: "mail" as const }),
    ...(mergeCardNotes(undefined, input.notes).length === 0
      ? {}
      : { notes: mergeCardNotes(undefined, input.notes) }),
  };
  // Nothing new to read is no decision: no card, only the answer.
  const posted =
    fresh.length === 0
      ? undefined
      : yield* postCard({
          orgId: input.orgId,
          chatId: input.cardChatId,
          batchId: input.batchId,
          card: { ...base, text: cardText(base, sourceSlots, 0, 0, 0) },
          attachments: input.source._tag === "card" ? fresh.map((file) => file.attachment) : [],
        });
  const where =
    input.source._tag === "card"
      ? { chatId: input.cardChatId, messageId: `bills:${input.batchId}` }
      : { chatId: input.source.chatId, messageId: input.source.messageId };
  const added = yield* insertBills({
    orgId: input.orgId,
    batchId: input.batchId,
    agentId: input.agentId,
    cardChatId: input.cardChatId,
    addedBy: input.addedBy,
    files: fresh.map((file) => ({ ...file, ...where })),
    ...(input.saidJson === undefined ? {} : { saidJson: input.saidJson }),
    ...(input.mail === undefined ? {} : { mail: input.mail }),
  });
  yield* queueWaiting(input.orgId, input.batchId, input.photos);
  if (posted !== undefined) yield* refreshCard(input.orgId, input.batchId);
  // A bill brought back left its old batch: that card counts it no more.
  for (const batchId of new Set(
    added.flatMap((hash) => {
      const prior = known.get(hash);
      return prior === undefined || prior.batchId === input.batchId ? [] : [prior.batchId];
    }),
  ))
    yield* refreshCard(input.orgId, batchId);
  return {
    batchId: input.batchId,
    ...(posted === undefined ? {} : posted),
    added: fresh
      .filter((file) => added.includes(file.sha256))
      .map((file) => ({ name: answerName(file.attachment.name), sha256: file.sha256 })),
    already,
    refused: input.prepared.refused.map((file) => ({
      name: answerName(file.name),
      reason: file.reason,
      ...(file.sentId === undefined ? {} : { attachmentId: file.sentId }),
    })),
  } satisfies AvalonBillsAddResult;
});

/** Whether `addMailBills` would add for `adder` now: a reader and its direct chat with them. */
export const mailBillsReady = Effect.fn("AvalonBills.mailBillsReady")(function* (
  orgId: AvalonOrgId,
  adder: AvalonPersonId,
) {
  const reader = yield* billReader(orgId);
  return reader !== undefined && (yield* cardChat(orgId, adder, reader.agentId)) !== undefined;
});

/** Adds the parts of one mail in the caller's transaction. */
export const addMailBills = Effect.fn("AvalonBills.addMailBills")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly adder: AvalonPersonId;
  readonly files: readonly [Prepared["accepted"][number], ...Prepared["accepted"]];
  readonly mail: BillMail;
  readonly notes?: ReadonlyArray<string>;
}) {
  const { orgId, adder, files, mail, notes } = input;
  const reader = yield* billReader(orgId);
  if (reader === undefined) return { _tag: "wait" } as const;
  const chatId = yield* cardChat(orgId, adder, reader.agentId);
  if (chatId === undefined) return { _tag: "wait" } as const;

  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const day = dayIn(yield* Clock.currentTimeMillis, zone);
  let key = `${orgId}:mail:${adder}:${day}`;
  let batchId = batchIdFor(key);
  const message = (id: string) =>
    sql<{ status: string; chatId: string }>`SELECT status, chat_id AS "chatId" FROM avalon_messages
      WHERE org_id = ${orgId} AND message_id = ${`bills:${id}`}`;
  let [posted] = yield* message(batchId);
  while (posted !== undefined && (posted.status !== "posted" || posted.chatId !== chatId)) {
    key += `:${files[0].sha256}`;
    batchId = batchIdFor(key);
    [posted] = yield* message(batchId);
  }

  const batch = {
    orgId,
    batchId,
    agentId: reader.agentId,
    cardChatId: chatId,
    addedBy: adder,
    mail,
  };
  const added = yield* posted === undefined
    ? startBatch({
        ...batch,
        ...(notes === undefined ? {} : { notes }),
        prepared: { accepted: files, refused: [] },
        source: { _tag: "card" },
      }).pipe(Effect.map((result) => result.added.map((file) => file.sha256)))
    : appendMailBills(batch, files, notes);

  return {
    _tag: "added",
    batchId,
    keptFiles: files
      .filter(
        (file, i) =>
          added.includes(file.sha256) &&
          files.findIndex((part) => part.sha256 === file.sha256) === i,
      )
      .map((file) => file.attachment.id),
  } as const;
});

const appendMailBills = Effect.fn("AvalonBills.appendMailBills")(function* (
  batch: Pick<
    Parameters<typeof insertBills>[0],
    "orgId" | "batchId" | "agentId" | "cardChatId" | "addedBy" | "mail"
  >,
  files: Prepared["accepted"],
  notes?: ReadonlyArray<string>,
) {
  const { orgId, batchId, cardChatId: chatId } = batch;
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const known = yield* alreadyAdded(
    orgId,
    yield* whoFor(orgId, batch.addedBy),
    files.map((file) => file.sha256),
  );
  const unique = new Map<string, Prepared["accepted"][number]>();
  for (const file of files) {
    const prior = known.get(file.sha256);
    if (!unique.has(file.sha256) && (prior === undefined || prior.revive))
      unique.set(file.sha256, file);
  }
  const messageId = AvalonMessageId.make(`bills:${batchId}`);
  const [last] = yield* sql<{ position: number }>`SELECT COALESCE(MAX(position), -1) AS position
    FROM avalon_bill_reads WHERE org_id = ${orgId} AND batch_id = ${batchId}`;
  const added = yield* insertBills({
    ...batch,
    startPosition: (last?.position ?? -1) + 1,
    files: [...unique.values()].map((file) => ({ ...file, chatId, messageId })),
  });
  for (const hash of added)
    yield* repo.attachCardFile({
      orgId,
      chatId,
      messageId,
      attachmentId: unique.get(hash)!.attachment.id,
    });
  yield* queueWaiting(orgId, batchId, undefined);
  yield* refreshCard(orgId, batchId, {
    newlyAlready: files.length - added.length,
    appended: files.map(({ attachment }) => sourceSlot(attachment)),
    ...(notes === undefined ? {} : { appendedNotes: notes }),
  });
  for (const oldBatch of new Set(added.map((hash) => known.get(hash)?.batchId)))
    if (oldBatch !== undefined && oldBatch !== batchId) yield* refreshCard(orgId, oldBatch);
  return added;
});

const prepareFiles = Effect.fn("AvalonBills.prepareFiles")(function* (
  files: ReadonlyArray<AvalonAttachment>,
  uploads?: ReadonlyArray<AvalonAttachment>,
) {
  const accepted: Array<Prepared["accepted"][number]> = [];
  const refused: Array<Prepared["refused"][number]> = [];
  for (const [index, attachment] of files.entries()) {
    const bytes = yield* fileBytes(attachment);
    const sentId = uploads?.[index]?.id;
    const dimensions = isPdf(attachment)
      ? null
      : readImageDimensions(bytes.subarray(0, IMAGE_DIMENSIONS_HEADER_BYTES));
    if (dimensions !== null && dimensions.width * dimensions.height > BILL_PHOTO_MAX_PIXELS) {
      refused.push({
        name: attachment.name,
        reason: refuseBillPage("photo_pixels").problem,
        ...(sentId === undefined ? {} : { sentId }),
      });
    } else {
      accepted.push({ attachment, sha256: sha256(bytes), sentId });
    }
  }
  return { accepted, refused };
});

const inBillTransaction = Effect.fn("AvalonBills.inBillTransaction")(function* <A, E, R>(
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
  write: (actor: { readonly person: PersonIdentity; readonly who: Who }) => Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const actor = yield* requireBillPerson(people, orgId);
      return yield* write(actor);
    }),
  );
});

/** `avalon.bills.add`: files uploaded from Money's Add bills, kept on the batch's card. */
export const add = Effect.fn("AvalonBills.add")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: {
    readonly orgId: AvalonOrgId;
    readonly attachments: ReadonlyArray<AvalonAttachment>;
    readonly clientRequestId: string;
  },
  uploader: PendingUploadOwner,
) {
  const { person } = yield* requireBillPerson(people, input.orgId);
  const inputHash = sha256(
    input.attachments
      .map((file) => file.id)
      .toSorted()
      .join("\n"),
  );
  const stored = yield* storedAnswer(
    input.orgId,
    person.personId,
    "add",
    input.clientRequestId,
    inputHash,
  );
  if (stored !== undefined) return yield* decodeAdded(stored);
  yield* countryFirst(input.orgId);
  yield* requireBillTarget(input.orgId);
  const reader = yield* billReader(input.orgId);
  if (reader === undefined) return yield* invalid("This company has no agent to read bills yet.");
  const chatId = yield* cardChat(input.orgId, person.personId, reader.agentId);
  if (chatId === undefined)
    return yield* invalid(`Open your chat with ${reader.name} first: its card goes there.`);
  const refused = input.attachments
    .filter((file) => !isBillFile(file))
    .map((file) => ({ name: file.name, reason: NOT_A_BILL, sentId: file.id }));
  const wanted = input.attachments.filter(isBillFile);
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  if (wanted.length > 0 && Option.isNone(store)) return yield* invalid("Files are unavailable.");
  const claimed =
    wanted.length === 0 || Option.isNone(store)
      ? undefined
      : yield* store.value.claim(wanted, uploader);
  const batchId = batchIdFor(`${input.orgId}:${person.personId}:${input.clientRequestId}`);
  const prepared = yield* prepareFiles(claimed?.attachments ?? [], wanted).pipe(
    Effect.onError(() =>
      claimed === undefined || Option.isNone(store) ? Effect.void : store.value.release(claimed),
    ),
  );
  const save = Effect.gen(function* () {
    const again = yield* storedAnswer(
      input.orgId,
      person.personId,
      "add",
      input.clientRequestId,
      inputHash,
    );
    if (again !== undefined) return { result: yield* decodeAdded(again), created: false };
    const made = yield* startBatch({
      orgId: input.orgId,
      batchId,
      agentId: reader.agentId,
      cardChatId: chatId,
      addedBy: person.personId,
      prepared: { accepted: prepared.accepted, refused: [...refused, ...prepared.refused] },
      source: { _tag: "card" },
    });
    yield* keepAnswer(input.orgId, person.personId, "add", input.clientRequestId, inputHash, made);
    return { result: made, created: true };
  });
  const { result, created } = yield* inBillTransaction(people, input.orgId, () => save).pipe(
    Effect.onError(() =>
      claimed === undefined || Option.isNone(store) ? Effect.void : store.value.release(claimed),
    ),
  );
  if (claimed !== undefined && Option.isSome(store)) {
    // Files whose bytes were already a bill, or twice in this add, are on no message: they go.
    const kept = new Set(created ? result.added.map((file) => file.sha256) : []);
    const onCard = new Map<string, string>();
    for (const file of prepared.accepted)
      if (kept.has(file.sha256) && !onCard.has(file.sha256))
        onCard.set(file.sha256, file.attachment.id);
    const ids = new Set(onCard.values());
    yield* store.value.remove(
      (claimed?.attachments ?? []).filter((file) => !ids.has(file.id)).map((file) => file.id),
    );
    yield* store.value.discardPending(wanted);
  }
  if (created && result.added.length > 0)
    yield* (yield* AvalonBillPreviews).start(input.orgId, batchId);
  return result;
}, workFailure);

/**
 * `bills_add`: the bills on a person's message in a chat with this agent, read in the background
 * by this agent. Only an owner-level person's own message, by its event in this turn.
 */
export const addFromMessage = Effect.fn("AvalonBills.addFromMessage")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly eventId: string;
  readonly chatId: string;
  readonly messageId: string;
  readonly payer?: { readonly name: string; readonly wakeupId: string };
}) {
  const repo = yield* AvalonChatRepository;
  const sql = yield* SqlClient.SqlClient;
  const found = yield* repo.getMessage({
    orgId: input.orgId,
    messageId: AvalonMessageId.make(input.messageId),
  });
  if (
    Option.isNone(found) ||
    found.value.chatId !== input.chatId ||
    found.value.status !== "posted" ||
    found.value.author._tag !== "human"
  )
    return yield* invalid("That message has no bills from a person.");
  const personId = found.value.author.personId;
  const target = yield* requireBillTarget(input.orgId);
  const company = yield* (yield* spaceStore()).company(input.orgId);
  const who = yield* whoFor(input.orgId, personId);
  if (!canAddToKind(company.c, who, target.kind))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: `You can't add bills to ${target.spaceName}.`,
    });
  const files = found.value.attachments ?? [];
  const refused = files
    .filter((file) => !isBillFile(file))
    .map((file) => ({ name: file.name, reason: NOT_A_BILL }));
  const wanted = files.filter(isBillFile);
  if (wanted.length === 0) return yield* invalid("That message has no photo or PDF.");
  const eventKey = `event:${input.eventId}`;
  const batchId = batchIdFor(`${input.orgId}:${eventKey}`);
  const previous = Effect.gen(function* () {
    const stored =
      (yield* storedAnswer(input.orgId, personId, "chatAdd", batchId, input.messageId)) ??
      (yield* storedAnswer(input.orgId, personId, "add", eventKey, input.messageId));
    if (stored === undefined) return undefined;
    const { handoverPaidBy, ...made } = yield* decodeChatAdded(stored);
    // A repeat adds no payer to bills already handed over; bill_set can, from these same words.
    return input.payer === undefined ||
      handoverPaidBy !== undefined ||
      made.paidByRefusal !== undefined
      ? made
      : {
          ...made,
          paidByRefusal: "These bills were already added without paidBy: set it with bill_set.",
        };
  });
  const stored = yield* previous;
  if (stored !== undefined) return stored;
  yield* countryFirst(input.orgId);
  const cardChatId =
    (yield* cardChat(input.orgId, personId, input.agentId)) ?? AvalonChatId.make(input.chatId);
  const prepared = yield* prepareFiles(wanted);
  const photos = yield* preparePhotos(prepared.accepted.map(({ attachment }) => attachment));
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const again = yield* previous;
      if (again !== undefined) return again;
      const current = yield* repo.getMessage({
        orgId: input.orgId,
        messageId: found.value.messageId,
      });
      if (Option.isNone(current) || current.value.status !== "posted")
        return yield* invalid("That message has no bills from a person.");
      const payer = input.payer;
      const statement: { handoverPaidBy?: AvalonPersonId; paidByRefusal?: string } =
        payer === undefined
          ? {}
          : yield* Effect.gen(function* () {
              const speaker = yield* billSpeaker(
                { ...input, wakeupId: payer.wakeupId },
                "bills_add",
                input.eventId,
              );
              if (speaker.messageId !== input.messageId || speaker.personId !== personId)
                return yield* invalid(PAYER_WORDS_REQUIRED);
              const paidBy = yield* paidByOf(input.orgId, speaker, payer.name);
              return paidBy === undefined ? {} : { handoverPaidBy: paidBy.id };
            }).pipe(
              Effect.catchTags({
                AvalonChatError: (error) => Effect.succeed({ paidByRefusal: error.message }),
              }),
            );
      const saidJson = yield* payerStatement(personId, statement.handoverPaidBy);
      const made = yield* startBatch({
        orgId: input.orgId,
        batchId,
        agentId: input.agentId,
        cardChatId,
        addedBy: personId,
        prepared: { accepted: prepared.accepted, refused: [...refused, ...prepared.refused] },
        photos,
        source: { _tag: "message", chatId: input.chatId, messageId: input.messageId },
        ...(saidJson === undefined ? {} : { saidJson }),
      });
      const result = { ...made, ...statement };
      yield* keepAnswer(input.orgId, personId, "chatAdd", batchId, input.messageId, {
        ...result,
        handoverBodyHash: sha256(current.value.body),
      });
      return result;
    }),
  );
}, workFailure);

type BillTurn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: string;
  readonly wakeupId: string;
};

/** A turn's bills, each by the short id the turn names it with: B1, B2… in the event's order. */
const turnBills = Effect.fn("AvalonBills.turnBills")(function* (
  orgId: AvalonOrgId,
  agentId: string,
  wakeupId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const hashes = yield* sql<{
    hash: string;
    eventId: string;
    recut: number;
    whole: number;
    kept: string | null;
    dismissed: string | null;
  }>`SELECT j.value AS hash, e.event_id AS "eventId", json_type(e.json, '$.note') IS 'text' AS recut,
      json_type(e.json, '$.whole') IS 'true' AS whole, json_extract(e.json, '$.keptBoxes') AS kept, json_extract(e.json, '$.dismissedBoxes') AS dismissed
    FROM avalon_events e, json_each(e.json, '$.bills') j
    WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.wakeup_id = ${wakeupId}
      AND e.tag = 'bills.read' AND e.state = 'claimed'
    ORDER BY e.priority, e.received_at, e.event_id, j.key`;
  return new Map(hashes.map((row, index) => [`B${index + 1}`, row]));
});

/** A currency given wins; with none, the company's, marked as assumed by Avalon alone. */
const withCurrency = ({ currencyAssumed: _untrusted, ...given }: AvalonBillRead, home: string) =>
  given.currency === undefined
    ? { ...given, currency: home, currencyAssumed: true as const }
    : { ...given, currency: given.currency };

// Chat replies keep quoted messages separately. Strip pasted quote lines and forwarded mail.
const ownBillWords = (body: string) =>
  body
    .split(/^(?:\s*[- ]*forwarded message\b|\s*begin forwarded message\b|\s*from:\s.+$)/imu)[0]!
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n");

const billSpeaker = Effect.fn("AvalonBills.billSpeaker")(function* (
  turn: BillTurn,
  tool: "bills_add" | "bills_list" | "bill_set" | "bill_recut",
  sourceEventId?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* sql<{
    id: string;
    messageId: string | null;
    chatId: string | null;
    personId: string | null;
    body: string | null;
    owner: number;
  }>`SELECT e.event_id AS id, m.message_id AS "messageId", m.chat_id AS "chatId",
      m.author_person_id AS "personId", m.body,
      ${sql.literal(ownerLevelSql("m.org_id", "m.author_person_id"))} AS owner
    FROM avalon_wakeups w JOIN json_each(w.event_ids) j
    JOIN avalon_events e ON e.org_id = w.org_id AND e.wakeup_id = w.wakeup_id
      AND e.event_id = j.value AND e.state = 'claimed'
    LEFT JOIN avalon_messages m ON m.org_id = e.org_id AND e.tag = 'chat.message'
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
      AND m.author_person_id = json_extract(e.json, '$.provenance.personId')
      AND json_extract(e.json, '$.provenance._tag') = 'human'
      AND json_extract(e.json, '$.origin') IS NULL
      AND ${sql.literal(typedSql("m"))} AND m.kind = 'text' AND m.status = 'posted'
    WHERE w.org_id = ${turn.orgId} AND w.wakeup_id = ${turn.wakeupId}
      AND w.agent_id = ${turn.agentId} AND w.status = 'running'
    ORDER BY j.key`;
  const first = events[0];
  const source =
    sourceEventId === undefined ? first : events.find((row) => row.id === sourceEventId);
  if (
    first?.personId == null ||
    source?.personId == null ||
    source.chatId === null ||
    source.messageId === null ||
    source.body === null ||
    events.some((row) => row.personId !== first.personId || row.chatId !== first.chatId)
  )
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: `${tool} works only in a turn a person started with their own message.`,
    });
  if (source.owner !== 1) {
    const found = yield* findBillTarget(turn.orgId);
    const company = yield* (yield* spaceStore()).company(turn.orgId);
    const who = yield* whoFor(turn.orgId, source.personId);
    if (found._tag !== "ready" || !canAddToKind(company.c, who, found.target.kind))
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message:
          found._tag === "ready"
            ? `You can't add bills to ${found.target.spaceName}.`
            : "You can't change bills here.",
      });
  }
  const direct = yield* cardChat(turn.orgId, source.personId, turn.agentId);
  if (source.chatId !== direct)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Open your direct chat with Finance to work on these bills.",
    });
  return {
    chatId: direct,
    personId: AvalonPersonId.make(source.personId),
    messageId: source.messageId,
    body: ownBillWords(source.body),
  };
});

const chatBatch = Effect.fn("AvalonBills.chatBatch")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  viewerId: string,
  requested: string | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const [found] = yield* sql<{ id: string }>`SELECT b.batch_id AS id
    FROM avalon_messages m JOIN avalon_bill_reads b ON b.org_id = m.org_id AND b.card_chat_id = m.chat_id
      AND m.message_id = 'bills:' || b.batch_id
    WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.status = 'posted'
      AND (${requested ?? null} IS NULL OR b.batch_id = ${requested ?? null})
    ORDER BY m.seq DESC LIMIT 1`;
  if (found === undefined) return yield* invalid("There is no such batch in this chat.");
  const id = found.id;
  const widget = yield* repo.getWidget({ orgId, widgetId: billWidgetId(id) });
  const slots = Option.flatMap(widget, (one) => CardJson(one.state)).pipe(
    Option.getOrUndefined,
  )?.sourceSlots;
  const rows = yield* batchRows(orgId, id, { includeCut: true });
  const { nameFor, byHash } = billNames(rows, slots);
  const rootOf = (row: Row): Row | undefined => {
    if (row.parentSha256 === null) return row;
    const parent = byHash.get(row.parentSha256);
    return parent === undefined ? undefined : rootOf(parent);
  };
  const name = (row: Row) =>
    nameFor(row)
      .replace(/^(Photo|File) (\d+)/u, (_, kind: string, n: string) => `${kind[0]}${n}`)
      .replace(/ · page (\d+)/gu, "@$1")
      .replace(/ · bill (\d+) of \d+/gu, ".$1");
  const records = yield* recordsById(
    orgId,
    yield* whoFor(orgId, viewerId),
    rows.flatMap(({ recordId, duplicateOf }) =>
      [recordId, duplicateOf].filter((key) => key !== null),
    ),
  );
  const state = (row: Row) => shownState(row, records.get(row.recordId ?? ""));
  return { id, rows, name, nameFor, records, state, byHash, rootOf };
});

/** What a bill says was written by whoever sent it. */
const BILL_WORDS: ReadonlyArray<OutsideReadItem> = [{ k: "service", label: "bills" }];

const missingOf = (problem: string | null) => {
  const missing = /^Couldn't read: ([^.]+)/u.exec(problem ?? "")?.[1]?.split(", ") ?? [];
  return missingFields.filter((field) => missing.includes(field));
};

export const listForChat = Effect.fn("AvalonBills.listForChat")(function* (
  turn: BillTurn,
  batchId?: string,
) {
  const { orgId } = turn;
  const speaker = yield* billSpeaker(turn, "bills_list");
  yield* markOutside(turn, "bills", BILL_WORDS);
  const batch = yield* chatBatch(orgId, speaker.chatId, speaker.personId, batchId);
  return {
    batchId: batch.id,
    bills: batch.rows.flatMap((row) => {
      const state = batch.state(row);
      if (row.dismissedAt !== null || row.cut !== 0 || state === "kept") return [];
      const said = saidOf(row);
      const root = row.parentSha256 === null ? undefined : batch.rootOf(row);
      const photo = root === undefined ? undefined : batch.name(root);
      return [
        {
          bill: batch.name(row),
          ...(photo?.startsWith("P") ? { photo } : {}),
          state,
          read: printedOf(row),
          missing: missingOf(row.problem),
          ...(row.problem === null ? {} : { problem: row.problem }),
          ...(said === undefined ? {} : { said: said.values, saidBy: said.by }),
        },
      ];
    }),
  };
}, workFailure);

const refusedRead = (row: Row) =>
  Option.getOrUndefined(decodeRead(row.readJson))?.refused ??
  (row.state === "unreadable" &&
  row.problem !== null &&
  !row.problem.startsWith("Couldn't read:") &&
  !READ_CLEAN.has(row.problem) &&
  row.problem !== CHECK_PAYMENT &&
  row.problem !== "It is for 0"
    ? row.problem
    : undefined);

const fieldLabel = (field: keyof AvalonBillSaid) =>
  field === "paidBy" ? "paid by" : field === "vendor" ? "payee" : field;

const says = (body: string, value: string) =>
  fold(value) !== "" && ` ${fold(body)} `.includes(` ${fold(value)} `);

const saysDay = (body: string, day: string, today: string) => {
  if (body.includes(day)) return true;
  const [year, month, date] = day.split("-");
  const names = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
  ];
  const name = names[Number(month) - 1]!;
  const target = `0?${Number(date)}(?:st|nd|rd|th)?`;
  const named = `(?:${name}|${name.slice(0, 3)})`;
  const pattern = new RegExp(`\\b(?:${target} ${named}|${named} ${target})(?: (\\d{4}))?\\b`, "gu");
  if ([...fold(body).matchAll(pattern)].some((match) => (match[1] ?? today.slice(0, 4)) === year))
    return true;
  return [
    ["today", 0],
    ["yesterday", -1],
    ["tomorrow", 1],
  ].some(
    ([word, offset]) =>
      says(body, String(word)) && iso(Date.parse(today) + Number(offset) * DAY_MS).startsWith(day),
  );
};

const saidFieldsMatch = Effect.fn("AvalonBills.saidFieldsMatch")(function* (
  orgId: AvalonOrgId,
  body: string,
  fields: Omit<AvalonBillSaid, "paidBy">,
) {
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    let found = says(body, value);
    if (field === "date") {
      const today = dayIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId));
      found = saysDay(body, value, today);
    } else if (field === "amount" || field === "tax") {
      const figures =
        body
          .replace(/\b(?:(?:photo|file|bill)\s+|[pf])\d+(?:[.@]\d+)*/giu, " ")
          .match(/(?<![\p{L}\p{N}/.-])-?\d+(?:[.,]\d+)*(?![\p{L}\p{N}/-]|\.\d)/gu) ?? [];
      found =
        PLAIN_NUMBER.test(value) &&
        figures.some((figure) => {
          const read = avalonFigure(figure.replace(/^-/, ""));
          if (!read) return false;
          const normalize = (raw: string) =>
            raw
              .replace(/^(-?)0+(?=\d)/, "$1")
              .replace(/(\.\d*?)0+$/, "$1")
              .replace(/\.$/, "");
          return (
            normalize(`${figure.startsWith("-") ? "-" : ""}${read.whole}.${read.fraction}`) ===
            normalize(value)
          );
        });
    } else if (field === "currency" && !found) {
      const home = yield* homeCurrency(orgId);
      found =
        says(body, displayNames.of(value) ?? value) ||
        [...body.matchAll(/\p{Sc}/gu)].some(
          ([mark]) => currencyOfMark(mark, home)?.currency === value,
        );
    }
    if (!found) return yield* invalid("Use only values the person's own message gives.");
  }
});

const paidByOf = Effect.fn("AvalonBills.paidByOf")(function* (
  orgId: AvalonOrgId,
  speaker: { readonly personId: AvalonPersonId; readonly body: string },
  name: string | undefined,
  handover?: ReturnType<typeof handoverWords>,
) {
  if (name === undefined) return undefined;
  const myself = name.toLowerCase() === "me";
  const found = yield* personNamed(orgId, myself ? speaker.personId : name);
  if (
    found._tag !== "found" ||
    (!myself && !`${fold(found.item.name)} `.startsWith(`${fold(name)} `))
  )
    return yield* invalid("The person to be repaid must be on the team.");
  const by = myself ? "i" : fold(name);
  const to = myself ? "(?:me|myself)" : by;
  const paid = new RegExp(
    `(?<![\\p{L}\\p{N}])${by} (?:personally )?(?:paid|funded|covered)\\b`,
    "u",
  );
  const repaid = new RegExp(
    `\\b(?:paid by|funded by|pay back|repay|repaid to|reimburse(?:d)?(?: to)?|reimbursement (?:for|to)|owes?|owed to) ${to}(?![\\p{L}\\p{N}])`,
    "u",
  );
  const said = (words: string) => {
    const body = fold(words);
    const pocket =
      myself && /\b(?:out of my (?:own )?pocket|my (?:own|personal) (?:money|card))\b/u.test(body);
    return paid.test(body) || repaid.test(body) || pocket;
  };
  if (!said(speaker.body) && (handover === undefined || !said((yield* handover) ?? "")))
    return yield* invalid(PAYER_WORDS_REQUIRED);
  const foundTarget = yield* findBillTarget(orgId);
  if (foundTarget._tag === "ready" && foundTarget.target.payerField === undefined)
    return yield* invalid(NO_ROOM_FOR_BILL_PAYER);
  return found.item;
});

const payerStatement = (by: AvalonPersonId, paidBy: AvalonPersonId | undefined) =>
  paidBy === undefined ? Effect.undefined : encodeSaid({ values: { paidBy }, by: { paidBy: by } });

const handoverWords = Effect.fn("AvalonBills.handoverWords")(function* (
  orgId: AvalonOrgId,
  batchId: string,
  speaker: { readonly chatId: AvalonChatId; readonly personId: AvalonPersonId },
) {
  const sql = yield* SqlClient.SqlClient;
  const [source] = yield* sql<{ body: string; editedAt: string | null; bodyHash: string | null }>`
    SELECT m.body, m.edited_at AS "editedAt",
      json_extract(r.result_json, '$.handoverBodyHash') AS "bodyHash"
    FROM avalon_bill_reads b JOIN avalon_messages m ON m.org_id = b.org_id
      AND m.chat_id = b.chat_id AND m.message_id = b.message_id
    LEFT JOIN avalon_bill_requests r ON r.org_id = b.org_id AND r.person_id = b.added_by_person_id
      AND r.kind = 'chatAdd' AND r.request_id = b.batch_id AND r.input_hash = b.message_id
    WHERE b.org_id = ${orgId} AND b.batch_id = ${batchId} AND b.parent_sha256 IS NULL
      AND b.added_by_person_id = ${speaker.personId} AND m.author_person_id = ${speaker.personId}
      AND m.chat_id = ${speaker.chatId} AND ${sql.literal(typedSql("m"))} AND m.kind = 'text'
      AND m.status = 'posted'
    ORDER BY b.position LIMIT 1`;
  if (source === undefined) return undefined;
  // New batches bind these words to the hand-over. Older batches only use the unedited message.
  const original =
    source.bodyHash === null ? source.editedAt === null : source.bodyHash === sha256(source.body);
  return original ? ownBillWords(source.body) : undefined;
});

const withdrawSuggestion = Effect.fn("AvalonBills.withdrawSuggestion")(function* (
  orgId: AvalonOrgId,
  row: Row,
) {
  if (row.recordId === null) return;
  const who = yield* whoFor(orgId, row.addedBy);
  const existing = (yield* recordsById(orgId, who, [row.recordId])).get(row.recordId);
  if (existing === undefined || existing.voided) return;
  return yield* invalid("The bill's expense is already kept.");
});

export const setForChat = Effect.fn("AvalonBills.setForChat")(function* (
  turn: BillTurn,
  input: {
    readonly batchId?: string | undefined;
    readonly sourceEventId: string;
    readonly bills: ReadonlyArray<string>;
    readonly fields: Omit<AvalonBillSaid, "paidBy"> & { readonly paidBy?: string | undefined };
  },
) {
  const { orgId } = turn;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const speaker = yield* billSpeaker(turn, "bill_set", input.sourceEventId);
      const batch = yield* chatBatch(orgId, speaker.chatId, speaker.personId, input.batchId);
      const { paidBy: name, ...fields } = input.fields;
      yield* saidFieldsMatch(orgId, speaker.body, fields);
      const payer = yield* paidByOf(orgId, speaker, name, handoverWords(orgId, batch.id, speaker));
      const available = fields.category === undefined ? undefined : yield* billCategories(orgId);
      const category = available?.find(
        (one) => one.toLowerCase() === fields.category?.toLowerCase(),
      );
      if (fields.category !== undefined && category === undefined)
        return yield* invalid(
          available && available.length > 0
            ? `Choose one of: ${available.join(", ")}.`
            : "This Space has no category choices.",
        );
      const values = {
        ...fields,
        ...(category === undefined ? {} : { category }),
        ...(payer === undefined ? {} : { paidBy: payer.id }),
      };
      const entries = Object.entries(values) as Array<[keyof AvalonBillSaid, string]>;
      if (entries.length === 0) return yield* invalid("Say which fields to change.");
      const by = Object.fromEntries(entries.map(([key]) => [key, speaker.personId]));
      const set = listWords(
        entries.map(
          ([key, value]) =>
            `${fieldLabel(key)} set to ${oneLine(key === "paidBy" ? payer!.name : value)}`,
        ),
      );
      const named = new Map(
        batch.rows
          .filter((row) => row.cut === 0 && row.dismissedAt === null)
          .map((row) => [batch.name(row), row]),
      );
      const bills = [...new Set(input.bills.map((bill) => bill.toUpperCase()))];
      const targets = [];
      for (const bill of bills) {
        const row = named.get(bill);
        if (row === undefined) {
          const choices = [...named.keys()];
          return yield* invalid(
            `No bill ${bill} in this batch${choices.length === 0 ? "." : `: ${choices.join(", ")}.`}`,
          );
        }
        const state = batch.state(row);
        if (state === "kept" || state === "dropped")
          return yield* invalid(`${bill} is already ${state}: change its expense instead.`);
        targets.push({ bill, row });
      }
      const results = [];
      for (const { bill, row } of targets) {
        const old = saidOf(row);
        const saidJson = yield* encodeSaid({
          values: { ...old?.values, ...values },
          by: { ...old?.by, ...by },
        });
        yield* sql`UPDATE avalon_bill_reads SET said_json = ${saidJson}
        WHERE org_id = ${orgId} AND sha256 = ${row.sha256}`;
        if (row.state === "waiting" || row.state === "reading") {
          results.push({ bill, result: `${bill}: ${set}. It is still being read.` });
          continue;
        }
        const paperRefusal = refusedRead(row);
        const outcome = yield* settleRead(
          orgId,
          { ...row, saidJson },
          {
            readable: paperRefusal === undefined,
            read: printedOf(row),
            paperRefusal,
            keepPaper: true,
          },
        );
        const after = (yield* billRow(orgId, row.sha256))!;
        let result = `${bill}: ${set}. `;
        const missing = missingOf(after.problem);
        if (outcome === "read") result += "It reads cleanly now and waits for the owner's keep.";
        else if (after.problem === "It is for 0" && fields.amount !== undefined)
          result = `${bill}: ${set}, so it is no expense.`;
        else if (after.problem === CHECK_IT.ahead && fields.date !== undefined)
          result = `${bill}: ${set}, which is after today: check it.`;
        else if (missing.length > 0) result += `Still missing: ${listWords(missing)}.`;
        else result += `Check it in Review: ${needReason(after, batch.records)}`;
        results.push({ bill, result });
      }
      yield* refreshCard(orgId, batch.id);
      yield* touchBills(orgId);
      return { results };
    }),
  );
}, workFailure);

const pieceNumber = (name: string) => / · (?:bill )?(\d{1,4}) of (\d{1,4})$/u.exec(name);
const inOriginalPhoto = (piece: Row, byHash: ReadonlyMap<string, Row>) => {
  let box = Option.getOrUndefined(decodeBox(piece.cutBoxJson));
  let parent = byHash.get(piece.parentSha256 ?? "");
  while (box !== undefined && parent?.parentSha256 != null) {
    const frame = Option.getOrUndefined(decodeBox(parent.cutBoxJson));
    if (frame === undefined) return undefined;
    const [x, y, w, h] = paddedBillBox(frame);
    const [left, top, width, height] = box;
    const x1 = Math.floor(x + (left * w) / BILL_GRID);
    const y1 = Math.floor(y + (top * h) / BILL_GRID);
    const x2 = Math.ceil(x + ((left + width) * w) / BILL_GRID);
    const y2 = Math.ceil(y + ((top + height) * h) / BILL_GRID);
    box = [x1, y1, x2 - x1, y2 - y1];
    parent = byHash.get(parent.parentSha256);
  }
  return parent === undefined ? undefined : box;
};

const namesPiece = (body: string, short: string, name: string) =>
  says(body, short) || says(body, name.replace(/ of \d+/gu, ""));

export const recutForChat = Effect.fn("AvalonBills.recutForChat")(function* (
  turn: BillTurn,
  input: {
    readonly batchId?: string | undefined;
    readonly sourceEventId: string;
    readonly photo: number | string;
    readonly words: string;
    readonly whole?: true | undefined;
  },
) {
  const { orgId } = turn;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const speaker = yield* billSpeaker(turn, "bill_recut", input.sourceEventId);
      const batch = yield* chatBatch(orgId, speaker.chatId, speaker.personId, input.batchId);
      const typed = /^\d/u.test(String(input.photo)) ? `P${input.photo}` : String(input.photo);
      const picked = batch.rows.find((row) => batch.name(row) === typed);
      const photo = picked === undefined ? undefined : batch.rootOf(picked);
      if (photo === undefined || photo.dismissedAt !== null || !batch.name(photo).startsWith("P"))
        return yield* invalid(
          /^\d+$/u.test(String(input.photo))
            ? `No photo ${input.photo} in this batch.`
            : `No bill ${typed} in this batch.`,
        );
      const name = batch.nameFor(photo);
      const pieces = batch.rows.filter((row) => row !== photo && batch.rootOf(row) === photo);
      if ([photo, ...pieces].some((row) => row.state === "reading" || row.state === "waiting"))
        return yield* invalid(`${name} is being read now: try again once its card says it's done.`);
      const leaves = pieces.filter((row) => row.cut === 0);
      const kept = leaves.filter((row) => batch.state(row) === "kept");
      if (input.whole && (kept.length > 0 || batch.state(photo) === "kept"))
        return yield* invalid(
          "A kept bill on this photo is in the way. Change its expense instead.",
        );
      const dismissed = input.whole
        ? []
        : leaves.filter(
            (row) =>
              row.dismissedAt !== null &&
              !namesPiece(speaker.body, batch.name(row), batch.nameFor(row)),
          );
      if (
        batch.state(photo) === "kept" ||
        (photo.state === "read" && kept.length > 0 && kept.length === leaves.length)
      )
        return yield* invalid("Every bill on this photo is already kept.");
      if (
        photo.state === "read" &&
        dismissed.length > 0 &&
        kept.length + dismissed.length === leaves.length
      )
        return yield* invalid("Name the dismissed bill to cut it again.");
      if (!photoNeedsPreparation(rowAttachment(photo)))
        return yield* invalid(REFUSAL_WORDS.unsupportedPhoto);
      if (!oneLine(speaker.body).includes(oneLine(input.words)))
        return yield* invalid("Use the person's own words about how to cut the photo.");

      const retained = new Set([photo.sha256]);
      const keptBoxes: Array<BillBox> = [];
      const dismissedBoxes: Array<BillBox> = [];
      for (const [rows, boxes] of [
        [kept, keptBoxes],
        [dismissed, dismissedBoxes],
      ] as const) {
        for (const row of rows) {
          const box = inOriginalPhoto(row, batch.byHash);
          if (box === undefined)
            return yield* invalid(
              "Avalon Flow couldn't locate an already kept or dismissed bill on this photo.",
            );
          boxes.push(box);
          for (
            let at: Row | undefined = row;
            at !== undefined && !retained.has(at.sha256);
            at = batch.byHash.get(at.parentSha256 ?? "")
          )
            retained.add(at.sha256);
        }
      }
      const withdraw = pieces.filter((row) => !retained.has(row.sha256));
      for (const row of [photo, ...withdraw]) yield* withdrawSuggestion(orgId, row);
      if (withdraw.length > 0)
        yield* sql`DELETE FROM avalon_bill_reads WHERE org_id = ${orgId} AND batch_id = ${batch.id}
        AND sha256 IN ${sql.in(withdraw.map((row) => row.sha256))}`;
      // A partial recut still has review rows of its own. Keep the source out of Review while it runs.
      const cutSource = retained.size > 1 ? "[]" : null;
      yield* sql`UPDATE avalon_bill_reads SET state = 'waiting', event_id = NULL, read_json = ${cutSource},
      problem = NULL, record_id = NULL, duplicate_of = NULL, read_at = NULL
      WHERE org_id = ${orgId} AND sha256 = ${photo.sha256}`;
      yield* queueWaiting(orgId, batch.id, undefined, {
        hash: photo.sha256,
        note: oneLine(input.words),
        ...(input.whole ? { whole: true } : {}),
        keptBoxes,
        dismissedBoxes,
      });
      yield* refreshCard(orgId, batch.id);
      yield* touchBills(orgId);
      const withdrawn = counted(withdraw.filter((row) => row.cut === 0).length, "piece");
      return {
        result: input.whole
          ? `${name} goes back to be read as one bill. Avalon Flow withdrew ${withdrawn}. The card in this chat shows how it goes. Say so in one line and stop.`
          : `${name} goes back to be cut again with those words. Avalon Flow withdrew ${withdrawn}. The card in this chat shows the new pieces. Say so in one line and stop.`,
      };
    }),
  );
}, workFailure);

const intlCurrencyCodes = new Set(Intl.supportedValuesOf("currency"));
const displayNames = new Intl.DisplayNames(AVALON_TEXT_LOCALE, { type: "currency" });

const currencyOfMark = (mark: string, home: string) => {
  if (mark.length > 8) return undefined;
  const key = mark.trim().toLowerCase();
  const code = key.toUpperCase();
  if (isAvalonCurrency(code) && intlCurrencyCodes.has(code)) return { currency: code };

  // Canadian and Nicaraguan bills both print C$.
  if (key === "c$") return undefined;
  const codes = avalonWrittenWith(mark, home);
  if (codes?.has(home))
    return codes.size === 1
      ? { currency: home }
      : { currency: home, currencyAssumed: true as const };
  if (codes?.size === 1 && key !== "$" && /\p{Sc}/u.test(key))
    return { currency: codes.values().next().value };
  return undefined;
};

/** One bill's answer, by plain rules: a clean read becomes one suggested expense or a duplicate. */
const settleRead = Effect.fn("AvalonBills.settleRead")(function* (
  orgId: AvalonOrgId,
  row: Row,
  answer: {
    readonly readable: boolean;
    readonly read: AvalonBillRead;
    readonly cannotRead?: string | undefined;
    readonly paperRefusal?: string | undefined;
    readonly keepPaper?: true;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const { currencyAssumed: _untrusted, ...printed } = answer.read;
  const home = yield* homeCurrency(orgId);
  const resolved =
    printed.currency !== undefined
      ? { currency: printed.currency }
      : printed.currencyMark === undefined
        ? { currency: home, currencyAssumed: true as const }
        : currencyOfMark(printed.currencyMark, home);
  const paper = { ...printed, ...resolved };
  const corrections = saidOf(row);
  const { paidBy: _paidBy, ...values } = corrections?.values ?? {};
  const read = { ...paper, ...values };
  const currency = read.currency;
  const words = answer.cannotRead?.replace(/\s+/gu, " ").trim();
  const theirs =
    words === undefined || words === ""
      ? undefined
      : `${yield* agentName(orgId, row.agentId)}: ${words}`;
  const refused = answer.readable
    ? undefined
    : (answer.paperRefusal ?? capText(theirs ?? COULD_NOT_READ, 300));
  const json = answer.keepPaper
    ? row.readJson
    : yield* encodeRead({ ...paper, ...(refused === undefined ? {} : { refused }) }).pipe(
        Effect.orDie,
      );
  const unreadable = Effect.fnUntraced(function* (problem: string) {
    yield* withdrawSuggestion(orgId, row);
    yield* sql`UPDATE avalon_bill_reads SET state = 'unreadable', read_json = ${json}, problem = ${problem},
        read_at = ${now}, record_id = NULL, duplicate_of = NULL
      WHERE org_id = ${orgId} AND sha256 = ${row.sha256}`;
    return "unreadable" as const;
  });
  if (refused !== undefined) return yield* unreadable(refused);
  if (currency === undefined) return yield* unreadable(UNCLEAR_CURRENCY);
  const missing: Array<string> = [];
  const amount = plainNumber(read.amount, currency);
  if (read.vendor === undefined || notAVendor(read.vendor)) missing.push("who was paid");
  if (read.date === undefined) missing.push("date");
  if (amount === undefined) missing.push("amount");
  if (read.tax !== undefined && plainNumber(read.tax, currency) === undefined) missing.push("tax");
  const parsed =
    amount === undefined ? undefined : parseAvalonMoney(amount, currency, { decimalMark: "." });
  if (parsed !== undefined && "error" in parsed) missing.push("amount");
  const money = parsed !== undefined && "money" in parsed ? parsed.money : undefined;
  if (missing.length > 0)
    return yield* unreadable(
      `Couldn't read: ${[...new Set(missing)].join(", ")}${theirs === undefined ? "" : `. ${theirs}`}`.slice(
        0,
        300,
      ),
    );
  if (money === undefined || read.vendor === undefined || read.date === undefined)
    return yield* unreadable(COULD_NOT_READ);
  if (money.minor === 0) return yield* unreadable("It is for 0");
  if (read.tax !== undefined) {
    const tax = printedMoney(read.tax, money.currency);
    if (!tax || !avalonBillTaxFits(money.minor, tax.minor))
      return yield* unreadable("Couldn't read: tax");
  }
  const foundTarget = yield* findBillTarget(orgId);
  if (foundTarget._tag === "none") return yield* unreadable(NO_BILL_SPACE);
  if (foundTarget._tag === "paused") return yield* unreadable(pausedMessage(foundTarget.spaceName));
  const target = foundTarget.target;
  const currencyProblem = checkBillCurrency(target, money.currency, home);
  if (currencyProblem !== undefined) return yield* unreadable(currencyProblem);
  const who = yield* whoFor(orgId, row.addedBy);
  // What a person's form would question is the owner's to check.
  const largest = yield* largestInBillTarget(orgId, who, target, money.currency);
  if (farAbove(target.spaceName, money, largest, home) !== undefined)
    return yield* unreadable(CHECK_IT.farAbove);
  const zone = yield* ownerZone(orgId);
  const today = dayIn(now, zone);
  if (read.date > today) return yield* unreadable(CHECK_IT.ahead);
  if (read.date < `${Number(today.slice(0, 4)) - 10}${today.slice(4)}`)
    return yield* unreadable(CHECK_IT.old);
  if (!_paidBy && (!read.paymentStatus || read.paymentStatus === "unknown"))
    return yield* unreadable(CHECK_PAYMENT);
  // A record with this very file is this bill, not another like it.
  const matches = (yield* recordsWithBills(orgId, [row.sha256])).has(row.sha256)
    ? []
    : yield* sameExpenses(
        orgId,
        who,
        target,
        row.sha256,
        read.vendor,
        read.date,
        money,
        _paidBy,
        read,
      );
  const authoritative = matches.find(
    (one) => row.mailUnconfirmed === 1 || one.confirmed || !one.billUnconfirmed,
  );
  if (authoritative !== undefined) {
    yield* withdrawSuggestion(orgId, row);
    yield* sql`UPDATE avalon_bill_reads SET state = 'duplicate', read_json = ${json},
        duplicate_of = ${authoritative.recordId}, problem = NULL, read_at = ${now}, record_id = NULL
      WHERE org_id = ${orgId} AND sha256 = ${row.sha256}`;
    yield* offerDuplicate(orgId, row.sha256);
    return "duplicate" as const;
  }
  const superseded =
    row.mailUnconfirmed === 1
      ? []
      : matches.filter((one) => !one.confirmed && one.billUnconfirmed && one.billSha256 !== null);
  const supersededRows: Array<Row> = [];
  for (const old of superseded) {
    const oldRow = yield* billRow(orgId, old.billSha256!);
    if (oldRow !== undefined) {
      yield* withdrawSuggestion(orgId, oldRow);
      supersededRows.push(oldRow);
    }
  }
  // Unkept bills stay in avalon_bill_reads until a person keeps them, so they count nowhere yet.
  yield* sql`UPDATE avalon_bill_reads SET state = 'read', read_json = ${json}, record_id = NULL,
      problem = NULL, duplicate_of = NULL, read_at = ${now}
    WHERE org_id = ${orgId} AND sha256 = ${row.sha256}`;
  const billRef = `bill:${row.sha256}`;
  for (const oldRow of supersededRows) {
    yield* sql`UPDATE avalon_bill_reads SET state = 'duplicate', duplicate_of = ${billRef},
        record_id = NULL, problem = ${SUPERSEDED_BY_CONFIRMED}
      WHERE org_id = ${orgId} AND sha256 = ${oldRow.sha256}`;
  }
  if (supersededRows.length > 0) {
    const repo = yield* Effect.serviceOption(AvalonChatRepository);
    const hub = yield* Effect.serviceOption(AvalonChatHub);
    if (Option.isSome(repo) && Option.isSome(hub)) {
      for (const batchId of new Set(
        supersededRows.map((oldRow) => oldRow.batchId).filter((id) => id !== row.batchId),
      ))
        yield* refreshCard(orgId, batchId).pipe(
          Effect.provideService(AvalonChatRepository, repo.value),
          Effect.provideService(AvalonChatHub, hub.value),
        );
    }
  }
  return "read" as const;
});

type DuplicateCandidate = {
  readonly recordId: string;
  readonly confirmed: boolean;
  readonly title: string;
  readonly billSha256: string | null;
  readonly billUnconfirmed: boolean;
};

/** Exact match for ordinary bills; shared statement matcher in reverse for posted statement lines. */
const sameInSpace = Effect.fn("AvalonBills.sameInSpace")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  vendor: string,
  day: string,
  money: { readonly minor: number; readonly currency: string },
  paidBy: string | undefined,
) {
  const [from, to] = [addDays(day, -STATEMENT_WINDOW.before), addDays(day, STATEMENT_WINDOW.after)];
  const near = (yield* billsNear(orgId, who, target, from, to)).filter(
    (one) => paidBy === undefined || one.payer === null || one.payer === paidBy,
  );
  const posted = yield* matchingStatementBills(orgId, near, vendor, day, money, paidBy);
  return near.filter(
    (one) =>
      (one.minor === money.minor &&
        one.currency === money.currency &&
        one.day === day &&
        fold(one.vendor ?? one.title) === fold(vendor)) ||
      posted.has(one.recordId),
  );
});

/** Space records and bill reads matching payee, amount, and either day/statement or bill number. */
const sameExpenses = Effect.fn("AvalonBills.sameExpenses")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  hash: string,
  vendor: string,
  day: string,
  money: { readonly minor: number; readonly currency: string },
  paidBy: string | undefined,
  extra?: Pick<AvalonBillRead, "number" | "paymentStatus">,
) {
  const payee = fold(vendor);
  if (payee === "") return [] as ReadonlyArray<DuplicateCandidate>;
  const inSpace = yield* sameInSpace(orgId, who, target, vendor, day, money, paidBy);
  const candidates = inSpace.map((one) => ({
    recordId: one.recordId,
    confirmed: true,
    title: one.title,
    billSha256: null as string | null,
    billUnconfirmed: false,
    rank: 1,
    gap: 0,
  }));
  const byId = new Map(candidates.map((c) => [c.recordId, c]));
  const numberKey = billNumberKey(extra?.number);
  const incomingUnpaid = isUnpaidRead(extra?.paymentStatus, paidBy);
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
    WHERE b.org_id = ${orgId} AND b.dismissed_at IS NULL AND ${sql.literal(NOT_CUT)} AND b.sha256 <> ${hash}
      AND ((b.state = 'read' AND b.record_id IS NULL
          AND (${who.owner ? 1 : 0} = 1 OR b.added_by_person_id = ${who.id}))
        OR (${numberKey ? 1 : 0} = 1 AND b.record_id IS NOT NULL
          AND LOWER(TRIM(COALESCE(
            CASE WHEN json_extract(b.read_json, '$.enteredBy') IS NULL
              THEN json_extract(b.said_json, '$.values.number') END,
            json_extract(b.read_json, '$.number'), ''))) = ${numberKey ?? ""}))
    ORDER BY b.added_at, b.sha256`;
  if (rows.length > 0) {
    const home = yield* homeCurrency(orgId);
    const ids = rows.flatMap((one) => (one.recordId ? [one.recordId] : []));
    const keptMap = yield* readSpaceRecords(orgId, who, target, ids);
    for (const other of rows) {
      const eff = effectiveRead(other, home);
      const kept = other.recordId ? keptMap.get(other.recordId) : undefined;
      if (other.recordId && (!kept || kept.voided)) continue;
      const otherVendor = kept ? (kept.vendor ?? kept.title) : eff.vendor;
      if ((kept?.minor ?? eff.money?.minor) !== money.minor) continue;
      if ((kept?.currency ?? eff.money?.currency) !== money.currency) continue;
      if (!otherVendor || fold(otherVendor) !== payee) continue;
      const otherUnpaid = kept ? !!kept.outstanding : isUnpaidRead(eff.paymentStatus, eff.paidBy);
      const d = kept?.day ?? eff.date;
      const gap = d ? Math.abs(Date.parse(d) - Date.parse(day)) : Infinity;
      const sameDay = !other.recordId && eff.date === day;
      const sameNumber =
        !!numberKey &&
        billNumberKey(eff.number) === numberKey &&
        (incomingUnpaid || otherUnpaid) &&
        gap <= 90 * DAY_MS;
      if (!sameDay && !sameNumber) continue;
      const recordId = kept?.recordId ?? `bill:${other.sha256}`;
      const rank = sameNumber && otherUnpaid ? 0 : sameDay ? 1 : 2;
      const prev = byId.get(recordId);
      if (!prev || rank < prev.rank || (rank === prev.rank && gap < prev.gap))
        byId.set(recordId, {
          recordId,
          confirmed: kept !== undefined,
          title: kept?.title ?? (eff.date ? titleOf(otherVendor, eff.date) : other.name),
          billSha256: kept ? null : other.sha256,
          billUnconfirmed: kept ? false : other.mailUnconfirmed === 1,
          rank,
          gap,
        });
    }
  }
  return [...byId.values()].toSorted((a, b) => a.rank - b.rank || a.gap - b.gap);
});

const printedMoney = (value: string | undefined, currency: string | undefined) => {
  const plain = plainNumber(value, currency);
  if (plain === undefined || currency === undefined) return undefined;
  const parsed = parseAvalonMoney(plain, currency, { decimalMark: "." });
  return "money" in parsed ? parsed.money : undefined;
};

const titleOf = (vendor: string, day: string) => {
  const month = MONTHS[Number(day.slice(5, 7)) - 1] ?? "";
  return `${capText(vendor.trim(), 240)}, ${month} ${day.slice(0, 4)}`;
};

/** The file a record of this bill holds. */
const filedAs = Effect.fn("AvalonBills.filedAs")(function* (orgId: AvalonOrgId, row: Row) {
  const sql = yield* SqlClient.SqlClient;
  // oxlint-disable-next-line t3code/avalon-file-reads -- Link only this bill's own Money file. A raw attachment would be adopted again.
  const [filed] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
    WHERE org_id = ${orgId} AND source_key = ${`bill:${row.sha256}`}`;
  return filed?.id ?? row.attachmentId;
});

/** Writes a bill into the company's bill-taking Space through `SpaceRecords` as `who`. */
const writeBillToSpace = Effect.fn("AvalonBills.writeBillToSpace")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  row: Row,
  read: AvalonBillRead,
  money: { readonly minor: number; readonly currency: string },
  zone: string,
  how: {
    readonly requestId: string;
    readonly via: string;
    /** Records a person said this bill is not, or all of them. */
    readonly different: "all" | ReadonlyArray<string>;
    readonly by?: {
      readonly name: string;
      readonly category: string | undefined;
      readonly tax: AvalonSignedMoney | undefined;
    };
  },
) {
  const home = yield* homeCurrency(orgId);
  const currencyProblem = checkBillCurrency(target, money.currency, home);
  if (currencyProblem !== undefined) return yield* invalid(currencyProblem);
  const paidBy = saidOf(row)?.values.paidBy;
  const paymentStatus = read.paymentStatus ?? printedOf(row).paymentStatus;
  if (!paidBy && (!paymentStatus || paymentStatus === "unknown"))
    return yield* invalid(CHECK_PAYMENT);
  const sql = yield* SqlClient.SqlClient;
  const by = how.by;
  let category = by?.category;
  let tax = by?.tax;
  if (by === undefined) {
    const choices = target.categoryField?.choices ?? [];
    category = choices.find((one) => one.toLowerCase() === read.category?.toLowerCase());
    tax = printedMoney(read.tax, money.currency);
    if (tax?.minor === 0) tax = undefined;
  }
  const [source] = yield* sql<{ name: string | null }>`SELECT display_name AS name
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${row.addedBy}`;
  const fromMail = row.mailFrom !== null && row.mailAt !== null;
  const vendor = read.vendor ?? "";
  const day = read.date ?? dayIn(yield* Clock.currentTimeMillis, zone);
  const title = titleOf(vendor, day);
  const notes =
    by !== undefined
      ? `Entered by ${by.name} from a bill Avalon Flow couldn't read cleanly.`
      : fromMail
        ? `Read by Avalon Flow from a mail from ${row.mailFrom}, received ${formatAvalonWhen(row.mailAt, "date", { zone, locale: yield* textLocale(orgId) })}.${row.mailUnconfirmed === 1 ? " Sender not confirmed by the mail server." : ""}`
        : `Read by Avalon Flow from a photo ${source?.name ?? "someone"} added.`;
  // One it could as well not be is left out: its subscription then goes on saying it has no receipt.
  const company = yield* (yield* spaceStore()).company(orgId);
  const subscriptions = yield* makeSubscriptionOf(orgId, who, company, target);
  const receipt = { shop: vendor, ...money, day, payer: paidBy ?? null };
  const subscription = yield* subscriptions.find(receipt);
  return yield* createBillRecord(orgId, who, target, {
    requestId: how.requestId,
    via: how.via,
    ...(by === undefined ? { outside: outsideSource("bills", BILL_WORDS) } : {}),
    different: how.different,
    title,
    vendor,
    day,
    money,
    ...(tax === undefined ? {} : { tax }),
    ...(category === undefined ? {} : { category }),
    attachmentId: yield* filedAs(orgId, row),
    ...(paidBy !== undefined ? { paidBy } : paymentStatus === "paid" ? { paid: true } : {}),
    notes,
    ownerId: row.addedBy,
    ...(subscription?._tag === "one" ? { subscription: subscription.one } : {}),
  });
});

/** The records people already said a bill is not: ones kept as well as it. */
const saidDifferent = Effect.fn("AvalonBills.saidDifferent")(function* (
  orgId: AvalonOrgId,
  hash: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_bill_reads
    WHERE org_id = ${orgId} AND duplicate_of = ${`bill:${hash}`} AND record_id IS NOT NULL`;
  return rows.map(({ id }) => id);
});

/** `bill_read`'s answer: one short line on what Avalon made of the bill. */
export const readAnswer = (
  bill: string,
  outcome: "read" | "duplicate" | "unreadable" | "answered",
) => ({
  bill,
  result:
    outcome === "read"
      ? `${bill} saved; the owner keeps it.`
      : outcome === "duplicate"
        ? `${bill} looks like an expense already recorded.`
        : outcome === "unreadable"
          ? `${bill} saved as not read cleanly.`
          : `${bill} is already answered.`,
});

type ReadInput = {
  readonly bill: string;
  readonly readable: boolean;
  readonly read: AvalonBillRead;
  readonly cannotRead?: string | undefined;
};

export const answerMany = Effect.fn("AvalonBills.answerMany")(function* (
  turn: BillTurn,
  entries: ReadonlyArray<ReadInput>,
) {
  const { orgId } = turn;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const bills = yield* turnBills(orgId, turn.agentId, turn.wakeupId);
      if (bills.size === 0)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "bill_read answers only the bills Avalon Flow handed you in this turn.",
        });
      const touched = new Set<string>();
      const results = yield* Effect.forEach(entries, (input) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const id = input.bill.trim().toUpperCase();
              const file = bills.get(id);
              if (file === undefined)
                return yield* new AvalonChatError({
                  reason: "not_found",
                  message: `No bill ${id.slice(0, 8)} in this turn: ${[...bills.keys()].join(", ")}.`,
                });
              const row = yield* billRow(orgId, file.hash);
              if (row === undefined || row.state !== "reading" || row.eventId !== file.eventId)
                return readAnswer(id, "answered");
              if (file.kept !== null || file.dismissed !== null)
                return yield* invalid("Use bill_cut to cut the rest of this photo.");
              const outcome = yield* settleRead(orgId, row, input);
              touched.add(row.batchId);
              return readAnswer(id, outcome);
            }),
          )
          .pipe(workFailure, Effect.result),
      );
      // The list reads again on the card's change; the turn's end still decides when it rings.
      for (const batchId of touched) yield* refreshCard(orgId, batchId, { progressOnly: true });
      return results;
    }),
  );
}, workFailure);

export const answer = Effect.fn("AvalonBills.answer")(function* (turn: BillTurn, input: ReadInput) {
  const [result] = yield* answerMany(turn, [input]);
  return yield* Effect.fromResult(result!);
});

type CutInput = {
  readonly bill: string;
  readonly page?: number | undefined;
  readonly boxes: ReadonlyArray<BillBox>;
};

const cutRefusal = (message: string, reason: AvalonChatError["reason"] = "invalid_state") =>
  new AvalonChatError({
    reason,
    message: `${message.endsWith(".") ? message : `${message}.`} Nothing was cut.`,
  });

const cutTarget = Effect.fn("AvalonBills.cutTarget")(function* (
  turn: BillTurn,
  id: string,
  requestedPage: number | undefined,
) {
  const bills = yield* turnBills(turn.orgId, turn.agentId, turn.wakeupId);
  if (bills.size === 0 || !(yield* billsOnly(turn)))
    return yield* cutRefusal(
      "bill_cut answers only the bills Avalon Flow handed this turn.",
      "not_allowed",
    );
  const file = bills.get(id);
  if (file === undefined)
    return yield* cutRefusal(
      `No bill ${id.slice(0, 8)} in this turn: ${[...bills.keys()].join(", ")}.`,
      "not_found",
    );
  if (file.whole === 1)
    return yield* cutRefusal(`${id} is one bill. Use bill_read for the whole photo`);
  const row = yield* billRow(turn.orgId, file.hash);
  if (row === undefined || row.eventId !== file.eventId)
    return yield* cutRefusal(`${id} is already answered.`);
  const pdf = isPdf(row);
  const pages = Option.getOrUndefined(decodeCutPages(row.readJson));
  if (row.state !== "reading" && !(pdf && row.state === "read" && pages !== undefined))
    return yield* cutRefusal(`${id} is already answered.`);
  if (isText(row)) return yield* cutRefusal("Only photos and PDF pages can be cut.");
  if (!pdf && requestedPage !== undefined)
    return yield* cutRefusal("Only PDFs take a page number.");
  const page = requestedPage ?? 1;
  if (pages?.includes(page) === true) return yield* cutRefusal(`Page ${page} was already cut.`);
  const parent =
    row.parentSha256 === null ? undefined : yield* billRow(turn.orgId, row.parentSha256);
  if (parent?.parentSha256 != null)
    return yield* cutRefusal(
      "A crop of a crop can't be cut again. Use bill_read and leave unreadable fields blank.",
    );
  return {
    row,
    pdf,
    page,
    pages: pages ?? [],
    eventId: file.eventId,
    recut: file.recut === 1,
    keptBoxes: storedBoxes(file.kept),
    dismissedBoxes: storedBoxes(file.dismissed),
  };
});

const overlapsBill = ([x, y, w, h]: BillBox, [a, b, p, q]: BillBox) => {
  const intersection =
    Math.max(0, Math.min(x + w, a + p) - Math.max(x, a)) *
    Math.max(0, Math.min(y + h, b + q) - Math.max(y, b));
  return 2 * intersection > Math.min(w * h, p * q);
};

const prepareCut = Effect.fn("AvalonBills.prepareCut")(function* (
  turn: BillTurn,
  input: CutInput,
  staged: Set<string>,
) {
  const id = input.bill.trim().toUpperCase();
  const target = yield* cutTarget(turn, id, input.page);
  if (
    input.boxes.length === 0 ||
    input.boxes.length > MAX_BILL_BOXES ||
    !input.boxes.every(validBillBox)
  )
    return yield* cutRefusal(refuseBillPage("box").problem);
  let kept = 0;
  let dismissed = 0;
  const boxes = input.boxes.filter((box) => {
    if (target.keptBoxes.some((other) => overlapsBill(box, other))) {
      kept += 1;
      return false;
    }
    if (target.dismissedBoxes.some((other) => overlapsBill(box, other))) {
      dismissed += 1;
      return false;
    }
    return true;
  });
  const skipped = [
    kept === 0
      ? ""
      : kept === 1
        ? "Skipped 1 box that overlaps a kept bill."
        : `Skipped ${kept} boxes that overlap kept bills.`,
    dismissed === 0
      ? ""
      : dismissed === 1
        ? "Skipped 1 box that overlaps a dismissed bill."
        : `Skipped ${dismissed} boxes that overlap dismissed bills.`,
  ]
    .filter(Boolean)
    .join(" ");
  if (boxes.length === 0) return yield* cutRefusal(skipped);
  const bytes = yield* fileBytes({
    ...target.row,
    id: target.row.attachmentId,
    type: target.row.fileType,
  }).pipe(Effect.mapError((error) => cutRefusal(error.message)));
  const result = yield* cutBillPage(
    target.pdf ? { kind: "pdf", page: target.page, bytes, boxes } : { kind: "photo", bytes, boxes },
  );
  if (result.outcome._tag === "refused") return yield* cutRefusal(result.outcome.problem);
  const store = yield* AvalonAttachmentStore;
  const crops = yield* Effect.forEach(result.outcome.crops, (bytes, index) =>
    Effect.gen(function* () {
      const attachmentId = yield* store
        .storeImage(bytes, "jpg")
        .pipe(Effect.mapError((error) => cutRefusal(error.message)));
      staged.add(attachmentId);
      return {
        attachmentId,
        sizeBytes: bytes.byteLength,
        index,
        hash: sha256(bytes),
        boxJson: yield* encodeBox(boxes[index]!).pipe(Effect.orDie),
      };
    }).pipe(Effect.uninterruptible),
  );
  return { id, input, target, crops, skipped };
}, workFailure);

const applyCut = Effect.fn("AvalonBills.applyCut")(function* (
  turn: BillTurn,
  { id, input, target, crops, skipped }: Effect.Success<ReturnType<typeof prepareCut>>,
) {
  const { orgId } = turn;
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const { row, pdf, page, pages, eventId, recut } = yield* cutTarget(turn, id, input.page);
  if (row.attachmentId !== target.row.attachmentId || eventId !== target.eventId)
    return yield* cutRefusal(`${id} is already answered.`);
  const chatId = AvalonChatId.make(row.cardChatId);
  const messageId = AvalonMessageId.make(`bills:${row.batchId}`);
  const card = yield* repo.getMessage({ orgId, messageId });
  if (Option.isNone(card) || card.value.status !== "posted")
    return yield* cutRefusal("The bill's card is no longer available.");

  const known = yield* alreadyAdded(
    orgId,
    yield* whoFor(orgId, row.addedBy),
    crops.map((crop) => crop.hash),
  );
  const rows = yield* batchRows(orgId, row.batchId, { includeCut: true });
  const retained = recut ? rows.filter((one) => one.parentSha256 === row.sha256) : [];
  const directHashes = new Set(retained.map((one) => one.sha256));
  const protectedHashes = recut
    ? rows
        .filter((one) => directHashes.has(one.parentSha256 ?? "") || directHashes.has(one.sha256))
        .map((one) => one.sha256)
    : [];
  const seen = new Set([
    row.sha256,
    ...(row.parentSha256 === null ? [] : [row.parentSha256]),
    ...protectedHashes,
  ]);
  const fresh = crops.filter(({ hash }) => {
    const prior = known.get(hash);
    if (seen.has(hash) || (prior !== undefined && !prior.revive)) return false;
    seen.add(hash);
    return true;
  });
  const widget = yield* repo.getWidget({ orgId, widgetId: billWidgetId(row.batchId) });
  const sourceSlots = Option.flatMap(widget, (found) => CardJson(found.state)).pipe(
    Option.getOrUndefined,
  )?.sourceSlots;
  const names = billNames(rows, sourceSlots);
  const name = names.nameFor(row) + (pdf ? ` · page ${page}` : "");
  const occupied = new Set(
    retained.flatMap((one) => {
      const parts = pieceNumber(one.name);
      return parts === null ? [] : [Number(parts[1])];
    }),
  );
  let next = 1;
  const numbers = fresh.map(({ index }) => {
    if (!recut) return index + 1;
    while (occupied.has(next)) next += 1;
    return next++;
  });
  const total = recut ? Math.max(...numbers, ...occupied, 1) : crops.length;
  const files = fresh.map(({ attachmentId, sizeBytes, hash, boxJson }, index) => ({
    attachment: {
      type: "image" as const,
      id: attachmentId,
      name: `${name} · bill ${numbers[index]} of ${total}`,
      mimeType: "image/jpeg",
      sizeBytes,
    },
    chatId,
    messageId,
    sha256: hash,
    boxJson,
  }));
  if (files.length > 0) {
    let after = rows.at(-1)?.position ?? row.position;
    if (!recut) {
      const [last] = yield* sql<{ position: number }>`
        SELECT COALESCE(MAX(position), ${row.position}) AS position
        FROM avalon_bill_reads WHERE org_id = ${orgId} AND batch_id = ${row.batchId}
          AND parent_sha256 = ${row.sha256} AND cut_page < ${page}`;
      after = last!.position;
      yield* sql`UPDATE avalon_bill_reads SET position = position + ${files.length}
        WHERE org_id = ${orgId} AND batch_id = ${row.batchId} AND position > ${after}`;
    }
    const [handover] = yield* sql<{ paidBy: AvalonPersonId | null }>`
      SELECT json_extract(result_json, '$.handoverPaidBy') AS "paidBy" FROM avalon_bill_requests
      WHERE org_id = ${orgId} AND person_id = ${row.addedBy} AND kind = 'chatAdd'
        AND request_id = ${row.batchId}`;
    const saidJson = yield* payerStatement(
      AvalonPersonId.make(row.addedBy),
      handover?.paidBy ?? undefined,
    );
    yield* insertBills({
      orgId,
      batchId: row.batchId,
      agentId: row.agentId,
      cardChatId: chatId,
      addedBy: row.addedBy,
      startPosition: after + 1,
      source: { sha256: row.sha256, page, eventId },
      files,
      ...(saidJson === undefined ? {} : { saidJson }),
    });
    for (const file of files)
      yield* repo.attachCardFile({
        orgId,
        chatId,
        messageId,
        attachmentId: file.attachment.id,
      });
  }
  const json = yield* encodeCutPages([...pages, page]).pipe(Effect.orDie);
  yield* sql`UPDATE avalon_bill_reads SET state = 'read', read_json = ${json},
  read_at = ${yield* Clock.currentTimeMillis}
WHERE org_id = ${orgId} AND sha256 = ${row.sha256}`;
  const already = crops.length - fresh.length;
  const touched = fresh.flatMap(({ hash }) => {
    const prior = known.get(hash);
    return prior === undefined || prior.batchId === row.batchId ? [] : [prior.batchId];
  });
  const pieces = `Cut ${crops.length} piece${crops.length === 1 ? "" : "s"}`;
  const whatNext =
    already > 0
      ? fresh.length > 0
        ? `${already} already added, and the rest come back as their own bills.`
        : "all were already added."
      : crops.length === 1
        ? "it comes back as its own bill."
        : "each comes back as its own bill.";
  return {
    bill: id,
    result: `${pieces}; ${whatNext}${skipped === "" ? "" : ` ${skipped}`}`,
    used: files.map(({ attachment }) => attachment.id),
    batchId: row.batchId,
    already,
    touched,
  };
});

export const cutMany = Effect.fn("AvalonBills.cutMany")(function* (
  turn: BillTurn,
  entries: ReadonlyArray<CutInput>,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* AvalonAttachmentStore;
  const staged = new Set<string>();
  // The cutter and file writes run before the batch's transaction. Savepoints isolate individual cuts.
  return yield* Effect.gen(function* () {
    const prepared = yield* Effect.forEach(entries, (entry) =>
      prepareCut(turn, entry, staged).pipe(Effect.result),
    );
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const results = yield* sql.withTransaction(
          Effect.gen(function* () {
            const batches = new Map<string, number>();
            const outcomes = yield* Effect.forEach(prepared, (entry) =>
              Effect.gen(function* () {
                if (Result.isFailure(entry)) return Result.fail(entry.failure);
                const applied = yield* sql
                  .withTransaction(applyCut(turn, entry.success))
                  .pipe(workFailure, Effect.result);
                if (Result.isSuccess(applied)) {
                  const { batchId, already, touched } = applied.success;
                  batches.set(batchId, (batches.get(batchId) ?? 0) + already);
                  for (const prior of touched) if (!batches.has(prior)) batches.set(prior, 0);
                }
                return applied;
              }),
            );
            for (const [batchId, newlyAlready] of batches)
              yield* refreshCard(turn.orgId, batchId, { newlyAlready });
            return outcomes;
          }),
        );
        return results.map((entry) =>
          Result.map(entry, ({ used, bill, result }) => {
            for (const id of used) staged.delete(id);
            return { bill, result };
          }),
        );
      }),
    );
  }).pipe(Effect.ensuring(Effect.suspend(() => store.remove([...staged]))));
}, workFailure);

export const cut = Effect.fn("AvalonBills.cut")(function* (turn: BillTurn, input: CutInput) {
  const [result] = yield* cutMany(turn, [input]);
  return yield* Effect.fromResult(result!);
});

/**
 * After a bills turn: a bill its turn left unanswered is unreadable once that turn's event is over
 * (a retry of a turn that showed nothing keeps it), and each batch's card is redrawn.
 */
export const turnEnded = Effect.fn("AvalonBills.turnEnded")(function* (
  orgId: AvalonOrgId,
  wakeupId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const touched = yield* sql<{ batchId: string }>`SELECT DISTINCT b.batch_id AS "batchId"
    FROM avalon_bill_reads b JOIN avalon_events e ON e.org_id = b.org_id AND e.event_id = b.event_id
    WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId} AND e.tag = 'bills.read'
    ORDER BY b.batch_id`;
  if (touched.length === 0) return;
  const now = yield* Clock.currentTimeMillis;
  const waiting = yield* Effect.forEach(touched, ({ batchId }) => waitingRows(orgId, batchId));
  const photos = yield* preparePhotos(waiting.flat().map(rowAttachment));
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`UPDATE avalon_bill_reads SET state = 'unreadable', problem = ${COULD_NOT_READ},
          read_at = ${now}
        WHERE org_id = ${orgId} AND state = 'reading' AND event_id IN (SELECT event_id
          FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}
            AND tag = 'bills.read' AND state IN ('done', 'failed', 'expired'))`;
      for (const { batchId } of touched) {
        yield* queueWaiting(orgId, batchId, photos);
        yield* refreshCard(orgId, batchId);
      }
    }),
  );
});

/** Finalize the readable files before the prompt and bill tools number them. */
export const prepareClaimedPhotos = Effect.fn("AvalonBills.prepareClaimedPhotos")(function* <
  Event extends Extract<AvalonEvent, { readonly _tag: "bills.read" }>,
>(event: Event, wakeupId: AvalonWakeupId) {
  if (event.photosPrepared) return event;
  const { orgId, eventId } = event;
  const sql = yield* SqlClient.SqlClient;
  const reading = sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
    WHERE org_id = ${orgId} AND event_id = ${eventId} AND state = 'reading'
    ORDER BY position, sha256`;
  const photos = yield* preparePhotos((yield* reading).map(rowAttachment));
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [claimed] = yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId}
        AND event_id = ${eventId} AND wakeup_id = ${wakeupId} AND state = 'claimed'`;
      if (claimed === undefined) return undefined;
      const ready: Array<Row> = [];
      const failed: Array<string> = [];
      let shown = false;
      for (const row of yield* reading) {
        const photo = photos.get(row.attachmentId);
        if (photos.has(row.attachmentId) && photo === undefined) {
          failed.push(row.sha256);
        } else {
          ready.push(row);
          shown = (yield* indexPreview(orgId, row, photo)) || shown;
        }
      }
      if (shown) yield* touchBills(orgId);
      if (failed.length > 0) {
        const now = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE avalon_bill_reads SET state = 'unreadable', problem = ${COULD_NOT_READ},
            read_at = ${now}
          WHERE org_id = ${orgId} AND sha256 IN ${sql.in(failed)}`;
        yield* refreshCard(orgId, event.batchId);
      }
      // Money uploads and mail can queue before their pictures are prepared.
      const [first = [], ...rest] = billGroups(ready, photos);
      const overflow = rest.flat().map(({ sha256 }) => sha256);
      if (overflow.length > 0) {
        yield* sql`UPDATE avalon_bill_reads SET state = 'waiting', event_id = NULL, reads = reads - 1
          WHERE org_id = ${orgId} AND event_id = ${eventId} AND sha256 IN ${sql.in(overflow)}`;
      }
      const keep = new Set(first.map(({ sha256 }) => sha256));
      const bills = event.bills.filter((hash) => keep.has(hash));
      if (bills.length === 0) return undefined;
      if (bills.length !== event.bills.length)
        yield* sql`UPDATE avalon_events SET json = json_set(json, '$.bills', json_array(${sql.join(",", false)(bills.map((hash) => sql`${hash}`))}))
          WHERE org_id = ${orgId} AND event_id = ${eventId}`;
      return { ...event, bills, photosPrepared: true } as const;
    }),
  );
});

/** Whether a bills event still has a bill to read; one with none starts no turn. */
export const stillToRead = Effect.fn("AvalonBills.stillToRead")(function* (
  orgId: AvalonOrgId,
  bills: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_bill_reads WHERE org_id = ${orgId}
    AND sha256 IN ${sql.in([...bills])} AND state = 'reading' LIMIT 1`;
  return rows.length > 0;
});

/**
 * At start and after: a bill left reading whose event is over or gone (the host stopped between
 * its turn and its settling) waits again and is queued again, at most `AUTO_READS` times in all.
 */
export const sweep = Effect.fn("AvalonBills.sweep")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orphans = yield* sql<
    RowAttachment &
      Pick<Row, "sha256" | "batchId" | "reads" | "state" | "eventId"> & { orgId: AvalonOrgId }
  >`SELECT b.org_id AS "orgId", sha256, batch_id AS "batchId", reads, state, event_id AS "eventId",
      attachment_id AS "attachmentId", file_type AS "fileType", name, mime_type AS "mimeType",
      size_bytes AS "sizeBytes" FROM avalon_bill_reads b
    WHERE b.state IN ('waiting', 'reading') AND NOT EXISTS (SELECT 1 FROM avalon_events e
      WHERE e.org_id = b.org_id AND e.event_id = b.event_id AND e.state IN ('queued', 'claimed'))
    ORDER BY b.org_id, b.batch_id, b.position`;
  if (orphans.length === 0) return 0;
  const photos = yield* preparePhotos(
    orphans.filter((row) => row.state === "waiting" || row.reads < AUTO_READS).map(rowAttachment),
  );
  const now = yield* Clock.currentTimeMillis;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const row of orphans)
        yield* row.reads < AUTO_READS
          ? sql`UPDATE avalon_bill_reads SET state = 'waiting'
              WHERE org_id = ${row.orgId} AND sha256 = ${row.sha256} AND reads = ${row.reads}
                AND event_id IS ${row.eventId} AND state = 'reading'`
          : sql`UPDATE avalon_bill_reads SET state = 'unreadable', problem = ${COULD_NOT_READ},
              read_at = ${now}
              WHERE org_id = ${row.orgId} AND sha256 = ${row.sha256} AND reads = ${row.reads}
                AND event_id IS ${row.eventId} AND state = 'reading'`;
      const batches = new Map(orphans.map((row) => [`${row.orgId}\u0000${row.batchId}`, row]));
      for (const row of batches.values()) {
        const orgId = row.orgId;
        yield* queueWaiting(orgId, row.batchId, photos);
        yield* refreshCard(orgId, row.batchId);
      }
    }),
  );
  return orphans.length;
});

/** What tells one expense from another: who was paid, when and how much. */
const figuresView = (record: BillRecordBrief) => ({
  ...(record.vendor !== null && record.vendor.trim() !== ""
    ? { vendor: capText(record.vendor.trim(), 200) }
    : {}),
  ...(record.day === null ? {} : { date: record.day }),
  ...(record.minor === null || record.currency === null
    ? {}
    : { amount: { minor: record.minor, currency: record.currency } }),
});

/** The kept Space record as it stands: what a kept or dropped bill shows in place of its read. */
const expenseView = (record: BillRecordBrief) => ({
  key: record.key,
  rev: record.rev,
  title: record.title,
  state: record.voided
    ? ("dropped" as const)
    : record.outstanding
      ? ("open" as const)
      : ("done" as const),
  ...figuresView(record),
  ...(record.tax === null ? {} : { tax: record.tax }),
  ...(record.category === null ? {} : { category: capText(record.category, 200) }),
});

const rowView = Effect.fn("AvalonBills.rowView")(function* (
  row: Row,
  records: ReadonlyMap<string, BillRecordBrief>,
  attachmentsDir: string,
  name: string | undefined,
) {
  const record = row.recordId === null ? undefined : records.get(row.recordId);
  const twin = row.duplicateOf === null ? undefined : records.get(row.duplicateOf);
  const read = printedOf(row);
  const said = saidOf(row);
  const problem = needsPayment(row) ? CHECK_PAYMENT : row.problem;
  const keepRevision = keepRevisionOf(row);
  const attachment = rowAttachment(row);
  const photo = photoNeedsPreparation(attachment)
    ? yield* billPhotoForModel(attachmentsDir, attachment, { cachedOnly: true })
    : undefined;
  const file = {
    attachmentId: row.attachmentId,
    name: row.name,
    mimeType: row.mimeType,
    chatId: AvalonChatId.make(row.chatId),
    messageId: AvalonMessageId.make(row.messageId),
  };
  return {
    sha256: row.sha256,
    batchId: row.batchId,
    ...(name === undefined ? {} : { name }),
    file,
    ...(photo === undefined ||
    (photo.id !== row.attachmentId &&
      (photo.id !== row.previewId || photo.sizeBytes >= row.sizeBytes))
      ? {}
      : { preview: { ...file, attachmentId: photo.id, mimeType: photo.mimeType } }),
    state: shownState(row, record),
    read,
    ...(said === undefined ? {} : { said: said.values, saidBy: said.by }),
    ...(problem === null
      ? {}
      : { problem: problem === UNCLEAR_CURRENCY ? "The currency isn't clear." : problem }),
    ...(row.state === "unreadable" || problem === CHECK_PAYMENT
      ? checkOf(problem, onlyCurrencyUnclear(row))
      : {}),
    ...(row.state === "unreadable" &&
    (row.problem === REFUSAL_WORDS.unsupportedPhoto || row.problem === LEGACY_UNSHOWN_PHOTO)
      ? { wrongKind: true }
      : {}),
    ...(keepRevision === undefined ? {} : { keepRevision }),
    ...(record === undefined ? {} : { expense: expenseView(record) }),
    ...(twin === undefined
      ? {}
      : { duplicateOf: { key: twin.key, title: twin.title, ...figuresView(twin) } }),
    ...(row.mailFrom === null || row.mailAt === null
      ? {}
      : {
          mail: {
            from: row.mailFrom,
            receivedAt: iso(row.mailAt),
            ...(row.mailUnconfirmed === 1 ? { unconfirmed: true as const } : {}),
          },
        }),
    addedAt: iso(row.addedAt),
  } satisfies AvalonBillRow;
});

const PAGE = 50;
/** `avalon.bills.list`: the batches, newest first, or one batch's bills in the order added. */
export const list = Effect.fn("AvalonBills.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonBillsListInput,
) {
  const { who } = yield* requireBillPerson(people, input.orgId);
  const sql = yield* SqlClient.SqlClient;
  const offset = input.cursor ?? 0;
  if (input.batchId !== undefined) {
    const nameFor = yield* sql.withTransaction(refreshCard(input.orgId, input.batchId));
    const all = (yield* batchRows(input.orgId, input.batchId)).filter(
      (row) => row.dismissedAt === null,
    );
    if (all.length === 0 && offset === 0) {
      const any = yield* batchRows(input.orgId, input.batchId, { includeCut: true });
      if (any.length === 0) return yield* notFound;
    }
    const shown = all.slice(offset, offset + PAGE);
    const records = yield* recordsById(
      input.orgId,
      who,
      shown.flatMap((row) =>
        [row.recordId, row.duplicateOf].filter((id): id is string => id !== null),
      ),
    );
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    return {
      batches: [],
      bills: yield* Effect.forEach(
        shown,
        (row) => rowView(row, records, attachmentsDir, nameFor?.(row)),
        {
          concurrency: 4,
        },
      ),
      ...(offset + PAGE < all.length ? { next: offset + PAGE } : {}),
    };
  }
  const batches = yield* sql<{
    batchId: string;
    addedBy: string;
    addedAt: number;
    chatId: string;
    widgetId: string;
  }>`SELECT b.batch_id AS "batchId", MIN(b.added_by_person_id) AS "addedBy",
      MIN(b.added_at) AS "addedAt", MIN(b.card_chat_id) AS "chatId", MIN(b.widget_id) AS "widgetId"
    FROM avalon_bill_reads b
    WHERE b.org_id = ${input.orgId}
    GROUP BY b.batch_id ORDER BY ${
      input.needsFirst === true ? sql`MAX(${sql.literal(needsPersonSql)}) DESC,` : sql``
    } MIN(b.added_at) DESC, b.batch_id DESC
    LIMIT ${PAGE + 1} OFFSET ${offset}`;
  const shown = batches.slice(0, PAGE);
  const rows =
    shown.length === 0
      ? []
      : yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
          WHERE org_id = ${input.orgId} AND batch_id IN ${sql.in(shown.map((one) => one.batchId))}
            AND dismissed_at IS NULL AND ${sql.literal(NOT_CUT)}
          ORDER BY batch_id, position`;
  const records = yield* recordsById(
    input.orgId,
    who,
    rows.flatMap((row) => (row.recordId === null ? [] : [row.recordId])),
  );
  return {
    batches: shown.map((batch) => {
      const mine = rows.filter((row) => row.batchId === batch.batchId);
      const count = (state: AvalonBillState) =>
        mine.filter((row) => shownState(row, records.get(row.recordId ?? "")) === state).length;
      return {
        batchId: batch.batchId,
        addedBy: AvalonPersonId.make(batch.addedBy),
        addedAt: iso(batch.addedAt),
        chatId: AvalonChatId.make(batch.chatId),
        widgetId: AvalonWidgetId.make(batch.widgetId),
        bills: mine.length,
        states: {
          reading: count("reading"),
          read: count("read"),
          kept: count("kept"),
          dropped: count("dropped"),
          duplicate: count("duplicate"),
          unreadable: count("unreadable"),
          check: mine.filter(
            (row) =>
              shownState(row, records.get(row.recordId ?? "")) === "unreadable" && needsCheck(row),
          ).length,
        },
      };
    }),
    bills: [],
    ...(batches.length > PAGE ? { next: offset + PAGE } : {}),
  };
}, workFailure);

/**
 * A keep, recorded as one governed operation in the keep's own transaction. Its id is the
 * request's, so a replay of the same request (`storedAnswer`) records nothing new.
 */
const governedKeep = Effect.fn("AvalonBills.governedKeep")(function* <
  A,
  E extends { readonly _tag: string },
  R,
>(
  people: ReadonlyArray<PersonIdentity>,
  person: PersonIdentity,
  orgId: AvalonOrgId,
  keep: {
    readonly operation: "bills.keepRead" | "bills.keepEntered" | "bills.addAnyway";
    /** The `avalon_bill_requests` kind its answer is kept under. */
    readonly receipt: "keepRead" | "addAnyway";
    readonly clientRequestId: string;
    readonly target: string;
    readonly inputHash: string;
  },
  write: (who: Who) => Effect.Effect<A, E, R>,
) {
  const opKey = yield* encodeStored([keep.receipt, person.personId, keep.clientRequestId]);
  const payloadHash = yield* payloadHashOf({
    operation: keep.operation,
    target: keep.target,
    inputHash: keep.inputHash,
  });
  const ops = yield* Operations.resolve();
  const sql = yield* SqlClient.SqlClient;
  const tapped = yield* TapHandover;
  const done = yield* sql.withTransaction(
    Effect.gen(function* () {
      const { who } = yield* requireBillPerson(people, orgId);
      yield* answerFromRecords(orgId);
      return yield* ops.run(
        tapped === "books" ? "money.books" : "bills.keep",
        {
          orgId,
          actor: { kind: "person", personId: person.personId },
          via: `rpc:avalon.${keep.operation}`,
          tappedBy: person.personId,
          opId: `op_bills_${sha256(opKey)}`,
        },
        {
          operation: keep.operation,
          target: keep.target,
          args: { payloadHash },
          execute: () =>
            write(who).pipe(
              Effect.catchIf(
                (error: E) => SqlError.isSqlError(error),
                (error) => workFailure(Effect.fail(error)),
              ),
            ),
        },
      );
    }),
  );
  return done.value;
});

/**
 * `avalon.bills.keepRead`: writes every cleanly read unkept bill of the batch into the company's
 * bill-taking Space through `SpaceRecords` as the acting person; the rest are skipped with why.
 */
export const keepRead = Effect.fn("AvalonBills.keepRead")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonBillsKeepReadInput) {
    const { person } = yield* requireBillPerson(people, input.orgId);
    const inputHash =
      input.expect === undefined
        ? input.batchId
        : sha256(yield* encodeStored([input.batchId, input.expect.count, input.expect.revision]));
    return yield* governedKeep(
      people,
      person,
      input.orgId,
      {
        operation: "bills.keepRead",
        receipt: "keepRead",
        clientRequestId: input.clientRequestId,
        target: input.batchId,
        inputHash,
      },
      (who) =>
        Effect.gen(function* () {
          const again = yield* storedAnswer(
            input.orgId,
            person.personId,
            "keepRead",
            input.clientRequestId,
            inputHash,
          );
          if (again !== undefined) return yield* decodeKept(again);
          const rows = (yield* batchRows(input.orgId, input.batchId)).filter(
            (row) => row.dismissedAt === null,
          );
          const records = yield* recordsById(
            input.orgId,
            who,
            rows.flatMap((row) => (row.recordId === null ? [] : [row.recordId])),
          );
          const eligible = keepableRows(rows);
          if (input.expect !== undefined) {
            const corrections = yield* cardCorrections(input.orgId, rows, records, () => "");
            for (const hash of corrections.hidden) eligible.delete(hash);
          }
          if (input.expect !== undefined) {
            const current = keepableSummary(eligible);
            if (input.expect.count !== current.count || input.expect.revision !== current.revision)
              return yield* new AvalonBillsKeepReadChanged({
                message: "These bills changed since this card was drawn: look again.",
              });
          }
          if (rows.length === 0) return yield* notFound;
          const target = eligible.size > 0 ? yield* requireBillTarget(input.orgId) : undefined;
          const home = yield* homeCurrency(input.orgId);
          const zone = yield* ownerZone(input.orgId);
          const sql = yield* SqlClient.SqlClient;
          const kept: Array<string> = [];
          const skipped: Array<AvalonBillsKeepReadResult["skipped"][number]> = [];
          for (const row of rows) {
            const record = row.recordId === null ? undefined : records.get(row.recordId);
            const shown = shownState(row, record);
            if (shown === "kept" || shown === "dropped") continue;
            const ready = eligible.get(row.sha256);
            if (ready !== undefined && target !== undefined) {
              const eff = effectiveRead(ready, home);
              if (eff.money === undefined || eff.vendor === undefined || eff.date === undefined) {
                skipped.push({ sha256: row.sha256, why: "It wasn't read cleanly." });
                continue;
              }
              // Someone may have recorded it by hand since it was read.
              const different = yield* saidDifferent(input.orgId, ready.sha256);
              const twin = (yield* sameExpenses(
                input.orgId,
                who,
                target,
                ready.sha256,
                eff.vendor,
                eff.date,
                eff.money,
                eff.paidBy,
                eff,
              )).find((one) => one.confirmed && !different.includes(one.recordId));
              const saved =
                twin !== undefined
                  ? { like: twin.recordId }
                  : yield* writeBillToSpace(
                      input.orgId,
                      who,
                      target,
                      ready,
                      {
                        vendor: eff.vendor,
                        date: eff.date,
                        amount: eff.amount,
                        currency: eff.money.currency,
                        ...(eff.taxText === undefined ? {} : { tax: eff.taxText }),
                        category: eff.category,
                        number: eff.number,
                      },
                      eff.money,
                      zone,
                      {
                        requestId: `keepRead:${person.personId}:${input.clientRequestId}:${ready.sha256}`,
                        via: "rpc:avalon.bills.keepRead",
                        different,
                      },
                    ).pipe(
                      // A rule of the Space holds back the bill it is about, never the rest.
                      Effect.catchIf(
                        (error) =>
                          error._tag === "AvalonChatError" && error.reason === "invalid_state",
                        (error) => Effect.succeed({ no: error.message }),
                      ),
                    );
              if ("no" in saved) {
                skipped.push({ sha256: row.sha256, why: saved.no });
                continue;
              }
              if ("like" in saved) {
                yield* sql`UPDATE avalon_bill_reads SET state = 'duplicate',
                    duplicate_of = ${saved.like}
                  WHERE org_id = ${input.orgId} AND sha256 = ${ready.sha256}`;
                yield* offerDuplicate(input.orgId, ready.sha256);
                skipped.push({ sha256: row.sha256, why: ALREADY_RECORDED });
                continue;
              }
              yield* sql`UPDATE avalon_bill_reads SET record_id = ${saved.made}
                WHERE org_id = ${input.orgId} AND sha256 = ${ready.sha256}`;
              kept.push(saved.made);
              continue;
            }
            const why = needsPayment(row)
              ? CHECK_PAYMENT
              : row.mailUnconfirmed === 1 && row.state === "read"
                ? "Sender not confirmed by the mail server: keep it in Review only if you expected it."
                : shown === "reading"
                  ? "Still being read."
                  : shown === "duplicate"
                    ? row.problem === SUPERSEDED_BY_CONFIRMED
                      ? SUPERSEDED_BY_CONFIRMED
                      : ALREADY_RECORDED
                    : shown === "unreadable"
                      ? READ_CLEAN.get(row.problem ?? "") === "amount"
                        ? "Its amount needs a check."
                        : READ_CLEAN.has(row.problem ?? "")
                          ? "Its date needs a check."
                          : (row.problem ?? "It wasn't read cleanly.")
                      : "It wasn't read cleanly.";
            skipped.push({
              sha256: row.sha256,
              ...(record === undefined ? {} : { key: record.key }),
              ...(shown === "unreadable" && READ_CLEAN.has(row.problem ?? "")
                ? { check: true }
                : {}),
              why,
            });
          }
          const result = { kept, skipped } satisfies AvalonBillsKeepReadResult;
          yield* keepAnswer(
            input.orgId,
            person.personId,
            "keepRead",
            input.clientRequestId,
            inputHash,
            result,
          );
          yield* refreshCard(input.orgId, input.batchId);
          return result;
        }),
    );
  },
  Effect.catchIf(
    (error) => error._tag !== "AvalonBillsKeepReadChanged",
    (error) => workFailure(Effect.fail(error)),
  ),
);

const enteredFigures = (entered: AvalonBillRead) => {
  const vendor = entered.vendor?.trim().replace(/\s+/gu, " ");
  if (!vendor || notAVendor(vendor)) return "Enter who was paid.";
  if (entered.date === undefined) return "Enter the date.";
  const money = printedMoney(entered.amount, entered.currency);
  if (money === undefined || money.minor === 0) return "Enter the amount.";
  const tax = printedMoney(entered.tax, money.currency);
  if (
    entered.tax !== undefined &&
    (tax === undefined || !avalonBillTaxFits(money.minor, tax.minor))
  )
    return "The tax isn't a valid amount.";
  return {
    money,
    tax,
    read: {
      ...entered,
      vendor,
      date: entered.date,
      amount: entered.amount!.trim(),
      currency: money.currency,
      tax: entered.tax?.trim(),
      category: entered.category?.trim(),
      number: entered.number?.trim() || undefined,
    },
  };
};

const enteredCategory = Effect.fn("AvalonBills.enteredCategory")(function* (
  target: BillTarget,
  category: string | undefined,
) {
  if (category === undefined) return undefined;
  const choices = target.categoryField?.choices ?? [];
  const found = choices.find((one) => one.toLowerCase() === category.toLowerCase());
  if (found === undefined)
    return yield* invalid(
      choices.length > 0
        ? `Pick a category from ${target.spaceName}: ${choices.join(", ")}.`
        : `${target.spaceName} has no category choices.`,
    );
  return found;
});

const entryAuthorName = Effect.fn("AvalonBills.entryAuthorName")(function* (
  orgId: AvalonOrgId,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [named] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId}`;
  return named?.name ?? "the owner";
});

const closeDuplicate = Effect.fn("AvalonBills.closeDuplicate")(function* (
  orgId: AvalonOrgId,
  hash: string,
  text: string,
) {
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chat)) return;
  const sql = yield* SqlClient.SqlClient;
  const asks = yield* sql<{
    widgetId: AvalonWidgetId;
  }>`SELECT widget_id AS "widgetId" FROM avalon_asks
    WHERE org_id = ${orgId} AND (ending IS NULL OR json_extract(answer_json, '$.dismissed') = 1)
      AND json_extract(request_key, '$[0]') = ${STORED_ID.self}
      AND EXISTS (SELECT 1 FROM json_each(about_json) WHERE value = ${`bill:${hash}`.toUpperCase()})`;
  for (const { widgetId } of asks)
    yield* chat.value.closeReplaced({ orgId, widgetId, outcome: { title: "Reviewed", text } });
});

/** Add anyway writes the duplicate bill into the Space through `SpaceRecords`. */
export const addAnyway = Effect.fn("AvalonBills.addAnyway")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonBillsAddAnywayInput,
) {
  const { orgId, clientRequestId, sha256: hash } = input;
  const { person } = yield* requireBillPerson(people, orgId);
  const { personId } = person;
  const inputHash = sha256(`addAnyway:${hash}`);
  const sql = yield* SqlClient.SqlClient;
  const keep = {
    operation: "bills.addAnyway",
    receipt: "addAnyway",
    clientRequestId,
    target: hash,
    inputHash,
  } as const;
  return yield* governedKeep(people, person, orgId, keep, (who) =>
    Effect.gen(function* () {
      const stored = yield* storedAnswer(
        orgId,
        personId,
        "addAnyway",
        clientRequestId,
        inputHash,
        hash,
      );
      if (stored !== undefined) return yield* decodeAnyway(stored);
      const row = yield* billRow(orgId, hash);
      if (row === undefined) return yield* notFound;
      if (row.state !== "duplicate" || row.recordId !== null || row.dismissedAt !== null)
        return yield* invalid("Only a bill that looks like a duplicate is added anyway.");
      const target = yield* requireBillTarget(orgId);
      const { enteredBy, ...read } = duplicateFigures(row);
      const requestId = `addAnyway:${personId}:${clientRequestId}`;
      let saved: { readonly made: string } | { readonly like: string };
      if (enteredBy === undefined) {
        const money = printedMoney(read.amount, read.currency);
        if (money === undefined) return yield* invalid("Its amount is unread.");
        saved = yield* writeBillToSpace(
          orgId,
          who,
          target,
          row,
          read,
          money,
          yield* ownerZone(orgId),
          {
            requestId,
            via: "rpc:avalon.bills.addAnyway",
            different: "all",
          },
        );
      } else {
        const figures = enteredFigures(read);
        if (typeof figures === "string") return yield* invalid(figures);
        const category = yield* enteredCategory(target, figures.read.category);
        saved = yield* writeBillToSpace(
          orgId,
          who,
          target,
          row,
          read,
          figures.money,
          yield* ownerZone(orgId),
          {
            requestId,
            via: "rpc:avalon.bills.addAnyway",
            different: "all",
            by: {
              name: yield* entryAuthorName(orgId, enteredBy),
              category,
              tax: figures.tax,
            },
          },
        );
      }
      if ("like" in saved) return yield* invalid(ALREADY_RECORDED);
      yield* sql`UPDATE avalon_bill_reads SET state = 'read', record_id = ${saved.made}, problem = NULL
        WHERE org_id = ${orgId} AND sha256 = ${hash}`;
      const result = { expense: saved.made };
      yield* keepAnswer(orgId, personId, "addAnyway", clientRequestId, inputHash, result);
      yield* closeDuplicate(orgId, hash, "The new bill was added in Review.");
      yield* refreshCard(orgId, row.batchId);
      return result;
    }),
  );
}, workFailure);

/** A clean read kept with every figure as Avalon Flow read it: nothing on it is the person's. */
const keptAsRead = (
  row: Row,
  home: string,
  figures: Exclude<ReturnType<typeof enteredFigures>, string>,
) => {
  if (row.state !== "read" || needsPayment(row)) return false;
  const eff = effectiveRead(row, home);
  const same = (a: string | undefined, b: string | undefined) =>
    (a?.trim().toLowerCase() ?? "") === (b?.trim().toLowerCase() ?? "");
  return (
    eff.enteredBy === undefined &&
    eff.vendor?.trim().replace(/\s+/gu, " ") === figures.read.vendor &&
    eff.date === figures.read.date &&
    eff.money?.minor === figures.money.minor &&
    eff.money.currency === figures.money.currency &&
    (eff.tax?.minor ?? 0) === (figures.tax?.minor ?? 0) &&
    same(eff.category, figures.read.category) &&
    same(eff.number, figures.read.number) &&
    (eff.paidBy !== undefined ||
      figures.read.paymentStatus === undefined ||
      figures.read.paymentStatus === printedOf(row).paymentStatus)
  );
};

/** Keep the person's own figures, unless those figures need a duplicate decision first. */
export const keepEntered = Effect.fn("AvalonBills.keepEntered")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonBillsKeepEnteredInput,
) {
  const { orgId, clientRequestId, sha256: hash } = input;
  const { person } = yield* requireBillPerson(people, orgId);
  const { personId } = person;
  const home = yield* homeCurrency(orgId);
  const figures = enteredFigures(withCurrency(input.entered, home));
  const normalized =
    typeof figures === "string"
      ? input.entered
      : [
          figures.read.vendor,
          figures.read.date,
          figures.money,
          figures.tax,
          figures.read.category?.toLowerCase(),
          figures.read.number,
          ...(figures.read.paymentStatus ? [figures.read.paymentStatus] : []),
        ];
  const { expect } = input;
  const inputHash = sha256(
    yield* encodeStored([
      "keepEntered",
      hash,
      normalized,
      ...(expect === undefined ? [] : [expect]),
    ]),
  );
  const sql = yield* SqlClient.SqlClient;
  const keep = {
    operation: "bills.keepEntered",
    receipt: "addAnyway",
    clientRequestId,
    target: hash,
    inputHash,
  } as const;
  return yield* governedKeep(people, person, orgId, keep, (who) =>
    Effect.gen(function* () {
      const stored = yield* storedAnswer(orgId, personId, "addAnyway", clientRequestId, inputHash);
      if (stored !== undefined) return yield* decodeEntered(stored);
      const row = yield* billRow(orgId, hash);
      if (row === undefined) return yield* notFound;
      if (
        expect !== undefined &&
        (keepRevisionOf(row) !== expect ||
          typeof figures === "string" ||
          !keptAsRead(row, home, figures))
      )
        return yield* invalid(BILL_CHANGED);
      if (
        (row.state !== "unreadable" && row.state !== "read" && !needsPayment(row)) ||
        row.recordId !== null ||
        row.dismissedAt !== null
      )
        return yield* invalid("Only a bill not kept yet is kept with figures typed in.");
      if (typeof figures === "string") return yield* invalid(figures);
      const { money, tax } = figures;
      const paymentStatus = figures.read.paymentStatus ?? printedOf(row).paymentStatus;
      if (!saidOf(row)?.values.paidBy && (!paymentStatus || paymentStatus === "unknown"))
        return yield* invalid(CHECK_PAYMENT);
      const read = { ...figures.read, paymentStatus };
      const target = yield* requireBillTarget(orgId);
      const currencyProblem = checkBillCurrency(target, money.currency, home);
      if (currencyProblem !== undefined) return yield* invalid(currencyProblem);
      const now = yield* Clock.currentTimeMillis;
      const zone = yield* ownerZone(orgId);
      const today = dayIn(now, zone);
      if (read.date > today) return yield* invalid("The date is after today.");
      if (read.date < `${Number(today.slice(0, 4)) - 10}${today.slice(4)}`)
        return yield* invalid(CHECK_IT.old);
      const asRead = keptAsRead(row, home, figures);
      // Checked for an unchanged read too: a category the Space has since dropped is said, not lost.
      const category = yield* enteredCategory(target, read.category);
      const different = yield* saidDifferent(orgId, hash);
      const twin = (yield* sameExpenses(
        orgId,
        who,
        target,
        hash,
        read.vendor,
        read.date,
        money,
        saidOf(row)?.values.paidBy,
        read,
      )).find((one) => !different.includes(one.recordId))?.recordId;
      const saved =
        twin !== undefined
          ? { like: twin }
          : yield* writeBillToSpace(orgId, who, target, row, read, money, zone, {
              requestId: `keepEntered:${personId}:${clientRequestId}`,
              via: "rpc:avalon.bills.keepEntered",
              different: [],
              ...(asRead
                ? {}
                : { by: { name: yield* entryAuthorName(orgId, personId), category, tax } }),
            });
      let result: AvalonBillsKeepEnteredResult;
      if ("like" in saved) {
        const json = asRead
          ? row.readJson
          : yield* encodeRead({ ...read, enteredBy: personId }).pipe(Effect.orDie);
        yield* sql`UPDATE avalon_bill_reads SET state = 'duplicate', read_json = ${json},
            duplicate_of = ${saved.like}, problem = NULL, read_at = ${now}
          WHERE org_id = ${orgId} AND sha256 = ${hash}`;
        yield* offerDuplicate(orgId, hash);
        result = { duplicateOf: saved.like };
      } else {
        const json = asRead ? row.readJson : yield* encodeRead(read).pipe(Effect.orDie);
        yield* sql`UPDATE avalon_bill_reads SET state = 'read', record_id = ${saved.made},
            read_json = ${json}, problem = NULL
          WHERE org_id = ${orgId} AND sha256 = ${hash}`;
        result = { expense: saved.made };
      }
      yield* keepAnswer(orgId, personId, "addAnyway", clientRequestId, inputHash, result);
      yield* refreshCard(orgId, row.batchId);
      return result;
    }),
  );
}, workFailure);

/** `avalon.bills.dismiss`: an unkept bill leaves the list; the file stays. */
export const dismiss = Effect.fn("AvalonBills.dismiss")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonBillsDismissInput,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* inBillTransaction(people, input.orgId, () =>
    Effect.gen(function* () {
      const row = yield* billRow(input.orgId, input.sha256);
      if (row === undefined) return yield* notFound;
      if (row.dismissedAt !== null) return { dismissed: true };
      if (
        (row.state !== "read" && row.state !== "duplicate" && row.state !== "unreadable") ||
        row.recordId !== null
      )
        return yield* invalid("Only an unkept bill is dismissed; void its Space record instead.");
      yield* sql`UPDATE avalon_bill_reads SET dismissed_at = ${yield* Clock.currentTimeMillis}
        WHERE org_id = ${input.orgId} AND sha256 = ${row.sha256}`;
      if (row.state === "duplicate")
        yield* closeDuplicate(input.orgId, row.sha256, "The new bill was dismissed in Review.");
      yield* refreshCard(input.orgId, row.batchId);
      return { dismissed: true };
    }),
  );
}, workFailure);

const legacyCurrencyRead = (row: Row) => {
  if (!/^Couldn't read: currency(?:\. |$)/u.test(row.problem ?? "")) return undefined;
  const read = Option.getOrUndefined(decodeRead(row.readJson ?? "{}"));
  return read?.vendor !== undefined &&
    read.date !== undefined &&
    read.amount !== undefined &&
    read.currency === undefined
    ? read
    : undefined;
};

/** `avalon.bills.readAgain`: settle old currency-only failures; queue other unreadable bills again. */
export const readAgain = Effect.fn("AvalonBills.readAgain")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonBillsReadAgainInput,
) {
  yield* requireBillPerson(people, input.orgId);
  if ((input.sha256 === undefined) === (input.batchId === undefined))
    return yield* invalid("Name one bill or one batch.");
  const sql = yield* SqlClient.SqlClient;
  const selected =
    input.sha256 !== undefined
      ? billRow(input.orgId, input.sha256).pipe(
          Effect.map((row) => (row === undefined ? [] : [row])),
        )
      : batchRows(input.orgId, input.batchId!);
  const canReadAgain = (row: Row) =>
    row.state === "unreadable" && row.recordId === null && row.dismissedAt === null;
  const candidates = (yield* selected).filter(canReadAgain);
  const photos = yield* preparePhotos(
    candidates.filter((row) => legacyCurrencyRead(row) === undefined).map(rowAttachment),
  );
  const readsByAttachment = new Map(candidates.map((row) => [row.attachmentId, row.reads]));
  return yield* inBillTransaction(people, input.orgId, () =>
    Effect.gen(function* () {
      const rows = yield* selected;
      if (rows.length === 0) return yield* notFound;
      const again = rows.filter(
        (row) => readsByAttachment.get(row.attachmentId) === row.reads && canReadAgain(row),
      );
      const waiting: Array<Row> = [];
      for (const row of again) {
        const read = legacyCurrencyRead(row);
        if (read === undefined) waiting.push(row);
        else yield* settleRead(input.orgId, row, { readable: true, read });
      }
      if (waiting.length > 0) {
        yield* sql`UPDATE avalon_bill_reads SET state = 'waiting', problem = NULL
          WHERE org_id = ${input.orgId} AND sha256 IN ${sql.in(waiting.map((row) => row.sha256))}
            AND state = 'unreadable' AND record_id IS NULL`;
        for (const batchId of new Set(waiting.map((row) => row.batchId)))
          yield* queueWaiting(input.orgId, batchId, photos);
      }
      for (const batchId of new Set(again.map((row) => row.batchId)))
        yield* refreshCard(input.orgId, batchId);
      return { queued: waiting.length };
    }),
  );
}, workFailure);

export const duplicateDecision = ({ keep, suggested, paidOn }: DuplicateBillPlan) => {
  switch (keep) {
    case "existing": {
      const button = suggested ? "Keep suggested bill" : "Keep recorded bill";
      return paidOn === undefined
        ? { button, line: "Dismiss the new bill. Its file stays." }
        : {
            button: `${button}, mark it paid`,
            line: `Mark it paid on ${paidOn}, with this receipt. No second expense is added.`,
          };
    }
    case "both":
      return { button: "Keep both", line: "Count both as separate expenses." };
    case "new":
      return {
        button: "Keep new bill",
        line: suggested
          ? "Drop the suggestion and keep the new bill."
          : "Drop the recorded expense and keep the new one.",
      };
  }
};

// Apply the same owner corrections as settleRead. Fix and keep already stored the final figures.
const duplicateFigures = (row: Row) => {
  const printed = storedReadOf(row.readJson);
  const { paidBy: _paidBy, ...values } = saidOf(row)?.values ?? {};
  return printed.enteredBy === undefined ? { ...printed, ...values } : printed;
};

const duplicateReview = Effect.fn("AvalonBills.duplicateReview")(function* (
  orgId: AvalonOrgId,
  hash: string,
  viewerId?: string,
) {
  const row = yield* billRow(orgId, hash);
  if (
    !row ||
    row.state !== "duplicate" ||
    !row.duplicateOf ||
    row.recordId !== null ||
    row.dismissedAt !== null
  )
    return;
  const foundTarget = yield* findBillTarget(orgId);
  if (foundTarget._tag !== "ready") return;
  const target = foundTarget.target;
  const who = yield* whoFor(orgId, viewerId ?? row.addedBy);
  const old = (yield* recordsById(orgId, who, [row.duplicateOf])).get(row.duplicateOf);
  if (!old || old.voided || old.minor === null || old.currency === null) return;
  const isUnkeptBill = old.recordId.startsWith("bill:");
  const sql = yield* SqlClient.SqlClient;
  const [prior] = isUnkeptBill
    ? yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
        WHERE b.org_id = ${orgId} AND b.sha256 = ${old.recordId.slice(5)}`
    : yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM avalon_bill_reads b
        WHERE b.org_id = ${orgId} AND b.record_id = ${old.recordId}`;
  const current = duplicateFigures(row);
  const original = prior ? duplicateFigures(prior) : undefined;
  const money = printedMoney(current.amount, current.currency);
  if (!money || !current.vendor || !current.date) return;
  const sender = old.vendor ?? old.title;
  const paidBy = saidOf(row)?.values.paidBy;
  const matched = yield* sameExpenses(
    orgId,
    who,
    target,
    hash,
    current.vendor,
    current.date,
    money,
    paidBy,
    current,
  );
  if (!matched.some((one) => one.recordId === old.recordId || one.recordId === row.duplicateOf))
    return;
  const oldPaid = isUnkeptBill
    ? Boolean(prior && saidOf(prior)?.values.paidBy) || original?.paymentStatus === "paid"
    : old.outstanding !== true;
  const newPaid = paidBy !== undefined || current.paymentStatus === "paid";
  const numbers = [billNumberKey(original?.number), billNumberKey(current.number)];
  // Only a paper that says the company paid just this. With another number it may be another bill.
  const paidOn =
    current.paymentStatus === "paid" &&
    paidBy === undefined &&
    !oldPaid &&
    target.payment !== undefined &&
    old.minor === money.minor &&
    old.currency === money.currency &&
    (!numbers[0] || !numbers[1] || numbers[0] === numbers[1])
      ? current.date
      : undefined;
  const advice =
    paidOn !== undefined
      ? `The new one is a receipt, paid on ${paidOn}. Keeping the ${isUnkeptBill ? "suggested" : "recorded"} bill also marks it paid that day.`
      : newPaid && !oldPaid
        ? "Looks like the receipt for this unpaid bill. Keep the bill and mark it paid."
        : undefined;
  const figure = (minor: number, currency: string) =>
    `${currency} ${formatAvalonMoney(minor, currency, { bare: true, cents: "always" })}`;
  const parts = [
    [isUnkeptBill ? "Suggested" : "Recorded", "New bill"],
    [original?.number || old.key, current.number || "Number not shown"],
    [original?.date ?? old.day ?? "Date not shown", current.date],
    [figure(old.minor, old.currency), figure(money.minor, money.currency)],
    [prior?.mailFrom ?? sender, row.mailFrom ?? current.vendor],
  ] as const;
  const signature = sha256(
    yield* encodeStored([
      hash,
      row.readJson,
      row.saidJson,
      row.eventId,
      row.reads,
      old.recordId,
      old.rev,
      parts,
    ]),
  );
  const locked = isUnkeptBill ? false : !(yield* canVoidBillRecord(orgId, who, target, old));
  const paidRow = [oldPaid ? "Paid" : "To pay", newPaid ? "Paid" : "To pay"] as const;
  return {
    row,
    old,
    prior,
    isUnkeptBill,
    target,
    signature,
    parts: [...parts.slice(0, 4), paidRow, parts[4]] as const,
    vendor: current.vendor,
    locked,
    advice,
    money,
    paidOn,
  };
});

const checkedDuplicate = Effect.fn("AvalonBills.checkedDuplicate")(function* (
  orgId: AvalonOrgId,
  plan: DuplicateBillPlan,
  viewerId?: string,
) {
  const match = yield* duplicateReview(orgId, plan.hash, viewerId);
  if (match?.signature === plan.signature && !(plan.keep === "new" && match.locked)) return match;
});

export const duplicateStillWaits = Effect.fn("AvalonBills.duplicateStillWaits")(function* (
  orgId: AvalonOrgId,
  plan: DuplicateBillPlan,
) {
  return (yield* checkedDuplicate(orgId, plan)) !== undefined;
});

const offerDuplicate = Effect.fn("AvalonBills.offerDuplicate")(function* (
  orgId: AvalonOrgId,
  hash: string,
) {
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chat)) return;
  const comparison = yield* duplicateReview(orgId, hash);
  if (!comparison) return;
  const { row, signature, parts, vendor, locked, isUnkeptBill, advice, paidOn } = comparison;
  const options: DuplicateBillPlan["keep"][] = ["existing", "both"];
  if (!locked) options.push("new");
  const choices = options.map((keep) => {
    const plan: DuplicateBillPlan = {
      kind: "bill_duplicate",
      hash,
      signature,
      keep,
      suggested: isUnkeptBill,
      ...(keep === "existing" && paidOn !== undefined ? { paidOn } : {}),
    };
    const { button, line } = duplicateDecision(plan);
    return { plan, label: button, line };
  });
  const question = `${capText(oneLine(vendor), 160)}: which bill should we keep?`;
  const note = "The recorded bill can't be voided right now, so it stays.";
  const notes = [...(advice ? [advice] : []), ...(locked ? [note] : [])];
  const detail = [...parts.map(([label, value]) => `${label} · ${value}`), ...notes].join("\n");
  const show = parts.every(
    ([label, value]) => label.length + value.length <= 46 && label.trim() !== "",
  )
    ? [
        {
          type: "table" as const,
          rows: parts.map(([label, value]) => ({ label, value })),
          fallback: capText(detail, 600),
        },
      ]
    : [0, 1].map((i) => ({
        type: "text" as const,
        text: parts.map((pair) => pair[i]).join(" · "),
        fallback: question,
      }));
  yield* chat.value.openHostAsk({
    source: "host",
    orgId,
    agentId: AvalonAgentId.make(row.agentId),
    to: { holders: "books" },
    about: [`bill:${hash}`],
    clientId: `bill-review:${signature}`,
    render: () => ({
      question,
      detail,
      options: choices.map(({ label }) => ({ label, kind: undefined })),
      plans: choices,
      blocks: {
        v: 1,
        show: [...show, ...notes.map((text) => ({ type: "text" as const, text, fallback: text }))],
        ask: [],
        buttons: choices.map(({ label }, i) => ({
          id: `option-${i + 1}`,
          label,
          does: "answer" as const,
        })),
      },
    }),
  });
});

export const answerDuplicate = Effect.fn("AvalonBills.answerDuplicate")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  plan: DuplicateBillPlan,
) {
  const match = yield* checkedDuplicate(orgId, plan, personId);
  if (!match) return yield* invalid("These bills changed. Review them again.");
  const people = [{ _tag: "person" as const, orgId, personId }];
  const { who } = yield* requireBillPerson(people, orgId);
  const { old, prior, isUnkeptBill, target } = match;
  let recordId = isUnkeptBill ? undefined : old.recordId;
  if (plan.keep === "new") {
    if (isUnkeptBill && prior !== undefined) {
      yield* dismiss(people, { orgId, sha256: prior.sha256 });
    } else {
      yield* voidBillRecord(
        orgId,
        who,
        target,
        old,
        `dup-void:${plan.signature}`,
        "bill:duplicate",
      );
    }
  } else if (isUnkeptBill && prior !== undefined) {
    const home = yield* homeCurrency(orgId);
    const zone = yield* ownerZone(orgId);
    const eff = effectiveRead(prior, home);
    if (eff.money !== undefined && eff.vendor !== undefined && eff.date !== undefined) {
      const saved = yield* writeBillToSpace(
        orgId,
        who,
        target,
        prior,
        {
          vendor: eff.vendor,
          date: eff.date,
          amount: eff.amount,
          currency: eff.money.currency,
          ...(eff.taxText === undefined ? {} : { tax: eff.taxText }),
          category: eff.category,
          number: eff.number,
        },
        eff.money,
        zone,
        {
          requestId: `dup-keep-existing:${plan.signature}`,
          via: "bill:duplicate",
          different: "all",
        },
      );
      if ("like" in saved) return yield* invalid(ALREADY_RECORDED);
      recordId = saved.made;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_bill_reads SET record_id = ${saved.made}
        WHERE org_id = ${orgId} AND sha256 = ${prior.sha256}`;
      yield* refreshCard(orgId, prior.batchId);
    }
  }
  if (plan.keep === "existing") {
    let text = duplicateDecision(plan).button;
    if (plan.paidOn !== undefined) {
      // `match.paidOn` is worked out again now, so a bill paid since the card was drawn gets nothing.
      const why =
        match.paidOn === undefined || recordId === undefined
          ? "It changed since this question was asked."
          : yield* payBillRecord(orgId, who, target, recordId, {
              requestId: `dup-paid:${plan.signature}`,
              day: match.paidOn,
              money: match.money,
              attachmentId: yield* filedAs(orgId, match.row),
            });
      text =
        why === undefined
          ? `Kept the bill and marked it paid on ${plan.paidOn}.`
          : `Kept the bill, but it isn't marked paid: ${why}`;
    }
    yield* dismiss(people, { orgId, sha256: plan.hash });
    return { title: "Done", text };
  } else {
    yield* addAnyway(people, {
      orgId,
      sha256: plan.hash,
      clientRequestId: `review:${plan.signature}`,
    });
  }
  return { title: "Done", text: duplicateDecision(plan).button };
}, workFailure);
