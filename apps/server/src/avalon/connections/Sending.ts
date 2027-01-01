import { sha256Hex } from "../shortHash.ts";
// oxlint-disable effecttsgo/node-builtin-import -- a stored file's hash, and a MIME boundary.
import * as NodeCrypto from "node:crypto";

import {
  AvalonChatError,
  AvalonFileId,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonSendCard,
} from "@t3tools/contracts/avalonChat";
import type { AvalonMailAddress } from "@t3tools/contracts/avalonConnections";
import { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import { AVALON_NO_ADDRESS_REFUSAL } from "@t3tools/contracts/avalonLead";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { avalonClaimText } from "@t3tools/shared/avalonShownText";
import { capText, oneLine } from "../text.ts";
import { chatReaders } from "../chat/messageLinks.ts";
import { bytesCameFrom, MAKE_AGAIN, printedAs, type PrintFacts } from "../files/printedPages.ts";
import { readStoredFile } from "../gendocs/brand.ts";
import { outsideStamp } from "../lead/OutsideContent.ts";
import { kindOfId } from "../spaceEngine/engine.ts";
import type { CKind } from "../spaceEngine/lang.ts";
import type { PageChange } from "../spaceEngine/prints/changed.ts";
import { PLAIN_PAGE, PRINT_DOC } from "../spaceEngine/prints/look.ts";
import type { SpacePrints } from "../spaceEngine/prints/SpacePrints.ts";
import { printedAmount, printsBank, printsOf } from "../spaceEngine/prints/words.ts";
import { outlinesFor } from "../spaceEngine/service/compose.ts";
import {
  emailsForRecord,
  everyRow,
  currentNames,
  extractSerialTokens,
  extractSpaceRecordIds,
  isRowDone,
  isSpaceRecordId,
  kindCarriesMoney,
  leadingAmount,
  movesForEvent,
  recordTitle,
  resolveRecordForViewer,
  resolveRecordRef,
  stageFinishes,
  systemWho,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { kindWords, readable } from "../spaceEngine/service/words.ts";
import { momentOf } from "../spaceEngine/triggers/moment.ts";
import type { RawRow, Who } from "../spaceEngine/types.ts";
import { EVERYTHING, readDone } from "../spaceEngine/waits/query.ts";
import { readProfile, type TextClock } from "../work/companyProfile.ts";
import { formatMoney, timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { AvalonGatewayError } from "./McpGateway.ts";
import { calendarTimes } from "./calendarTimes.ts";
import { agendaZone, answeredWith } from "./MailTools.ts";
import {
  hasOtherInvitees,
  isPrimaryAccount,
  MAIL_TOOL,
  savesGuests,
  type Mailbox,
  type MailCalendarEvent,
  type MailProvider,
  type MailSeriesInstances,
  type OutgoingMail,
} from "./MailProvider.ts";

/**
 * What an "Ask me" call sends, fixed when the agent asks and shown whole on the owner's card.
 * The owner's Confirm sends exactly this; nothing is filled in or looked up again after it.
 */
const Attachment = Schema.Struct({
  key: Schema.String,
  recordId: Schema.String,
  version: Schema.Number,
  attachmentId: Schema.String,
  sha256: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  bytes: Schema.Number,
  label: Schema.NullOr(Schema.String),
  entryRecordId: Schema.NullOr(Schema.String),
  /** The entry's revision when the card was drawn: a Confirm approves that, not a later edit. */
  entryRev: Schema.optionalKey(Schema.Number),
  /** An invoice's, while the company has no bank account or UPI id to be paid to. */
  bankMissing: Schema.optionalKey(Schema.Literal(true)),
  /** A record's page printed plain, as its own look couldn't be drawn. */
  plain: Schema.optionalKey(Schema.Literal(true)),
  /** Which of the record's pages it is and the hash of all it said; missing on cards from before. */
  printed: Schema.optionalKey(Schema.Struct({ page: Schema.String, says: Schema.String })),
  /** A file in Files: its bytes come through Files at the send, never by `attachmentId`. */
  fileId: Schema.optionalKey(Schema.String),
});
export type Attachment = typeof Attachment.Type;
/** A file in Files as the mail carries it, by id (`MailFiles` in `files/mailFiles.ts`). */
export type FileOf = (
  id: string,
) => Effect.Effect<Attachment, AvalonChatError | AvalonGatewayError | SqlError.SqlError>;
/** A Files attachment's bytes for the send, read only up to `cap`, else what stopped them. */
export type FileBytesOf = (
  fileId: string,
  cap: number,
) => Effect.Effect<{ readonly bytes: Uint8Array } | { readonly error: string }>;
export const isFileId = Schema.is(AvalonFileId);
const From = Schema.Struct({ address: Schema.String, name: Schema.NullOr(Schema.String) });
export type From = typeof From.Type;
const Thread = Schema.Struct({
  subject: Schema.String,
  replyingTo: Schema.String,
  date: Schema.NullOr(Schema.String),
  lines: Schema.String,
});
export const Prepared = Schema.Union([
  Schema.TaggedStruct("email", {
    /** Missing on asks from before accounts: the account's default From. */
    from: Schema.optionalKey(Schema.NullOr(From)),
    to: Schema.Array(Schema.String),
    cc: Schema.Array(Schema.String),
    subject: Schema.String,
    body: Schema.String,
    threadId: Schema.NullOr(Schema.String),
    inReplyTo: Schema.NullOr(Schema.String),
    references: Schema.NullOr(Schema.String),
    /** A reply's thread as the card shows it, and the last message quoted under the body. */
    thread: Schema.optionalKey(Schema.NullOr(Thread)),
    quoted: Schema.optionalKey(Schema.NullOr(Schema.String)),
    attachments: Schema.Array(Attachment),
  }),
  Schema.TaggedStruct("event", {
    calendarId: Schema.String,
    /** The calendar's name, read when the card was drawn; missing on asks from before. */
    calendarName: Schema.optionalKey(Schema.NullOr(Schema.String)),
    eventId: Schema.NullOr(Schema.String),
    /** A changed event as it stood when the card was drawn; missing on asks from before. */
    current: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          title: Schema.NullOr(Schema.String),
          start: Schema.NullOr(Schema.String),
          end: Schema.NullOr(Schema.String),
          recurrence: Schema.optionalKey(Schema.Literals(["series", "occurrence"])),
        }),
      ),
    ),
    title: Schema.String,
    start: Schema.String,
    end: Schema.String,
    timeZone: Schema.NullOr(Schema.String),
    location: Schema.NullOr(Schema.String),
    notes: Schema.NullOr(Schema.String),
    invitees: Schema.Array(Schema.String),
    /** Missing on asks from before, and on an event with no other guest: its guests stay. */
    guests: Schema.optionalKey(
      Schema.Struct({
        before: Schema.Array(
          Schema.Struct({ email: Schema.String, response: Schema.NullOr(Schema.String) }),
        ),
        replaced: Schema.Boolean,
      }),
    ),
    /** Checked event revision for conditional updates (`If-Match`). */
    revision: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
  Schema.TaggedStruct("eventDelete", {
    calendarId: Schema.String,
    calendarName: Schema.NullOr(Schema.String),
    eventId: Schema.String,
    title: Schema.String,
    start: Schema.String,
    end: Schema.String,
    occurrence: Schema.Boolean,
    series: Schema.optionalKey(Schema.Boolean),
    notifyGuests: Schema.Boolean,
    revision: Schema.String,
  }),
  Schema.TaggedStruct("eventDecline", {
    calendarId: Schema.String,
    calendarName: Schema.NullOr(Schema.String),
    eventId: Schema.String,
    title: Schema.String,
    start: Schema.String,
    end: Schema.String,
    organizer: Schema.NullOr(Schema.String),
    occurrence: Schema.Boolean,
    series: Schema.Boolean,
    revision: Schema.String,
    guests: Schema.Array(
      Schema.Struct({
        email: Schema.NullOr(Schema.String),
        response: Schema.NullOr(Schema.String),
      }),
    ),
  }),
  Schema.TaggedStruct("call", {
    args: Schema.Record(Schema.String, Schema.Unknown),
    mailboxPerson: Schema.optionalKey(Schema.String),
  }),
]);
export type Prepared = typeof Prepared.Type;
export const PreparedJson = Schema.fromJsonString(Prepared);

const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonDocFile));
const refused = (message: string) => new AvalonGatewayError({ reason: "protocol", message });

const otherOrganizerOf = (
  mailbox: Mailbox,
  event: Pick<MailCalendarEvent, "organizer" | "notifiesGuests">,
) =>
  event.organizer === null ? !event.notifiesGuests : !isPrimaryAccount(mailbox, event.organizer);

/**
 * Shared per-date safety check for series-level calendar changes and deletes.
 * Adapters that cannot suppress notices always ask on series writes (still checking
 * occurrences so delete cards warn when an exception has guests).
 */
const checkSeriesInstances = Effect.fnUntraced(function* (input: {
  readonly provider: MailProvider;
  readonly http: HttpClient.HttpClient;
  readonly token: string;
  readonly mailbox: Mailbox;
  readonly calendarId: string;
  readonly eventId: string;
  readonly master: MailCalendarEvent;
}) {
  const instances: MailSeriesInstances =
    typeof input.provider.calendarSeriesInstances === "function"
      ? yield* input.provider
          .calendarSeriesInstances(
            input.http,
            input.token,
            input.mailbox,
            input.calendarId,
            input.eventId,
            input.master,
          )
          .pipe(Effect.orElseSucceed((): MailSeriesInstances => ({ events: [], complete: false })))
      : { events: [], complete: false };
  let solo = input.provider.suppressesCalendarNotices === true && instances.complete;
  let hasOccurrenceGuests = false;
  if (instances.complete) {
    for (const occurrence of instances.events) {
      if (occurrence.status === "cancelled") continue;
      const occOtherGuests =
        occurrence.attendeesOmitted === true ||
        hasOtherInvitees(
          input.mailbox,
          occurrence.guests.map((guest) => guest.email),
        );
      if (occOtherGuests) {
        solo = false;
        hasOccurrenceGuests = true;
      }
      if (otherOrganizerOf(input.mailbox, occurrence)) {
        solo = false;
      }
    }
  }
  return { solo, hasOccurrenceGuests };
});

// A title or calendar name is outside text: one line, so it can't add lines to the card.
const deleteTarget = (event: MailCalendarEvent, eventId: string, mailbox: Mailbox) => {
  if (
    event.eventId !== eventId ||
    event.recurrence === null ||
    !event.revision ||
    !event.start ||
    !event.end ||
    event.status === "cancelled"
  )
    return Effect.fail(
      refused(
        "Avalon Flow couldn't check this event (it may be cancelled or gone), so nothing was deleted. Check it in the calendar itself.",
      ),
    );
  const otherGuests =
    event.attendeesOmitted === true ||
    hasOtherInvitees(
      mailbox,
      event.guests.map((guest) => guest.email),
    );
  const otherOrganizer = otherOrganizerOf(mailbox, event);
  // Only refuse when someone else organized an event that has other guests (guest-less events ask on a card).
  if (otherGuests && !event.notifiesGuests)
    return Effect.fail(
      refused(
        "Someone else organized this event, so nothing was deleted. Use calendar_decline_event to decline it.",
      ),
    );
  return Effect.succeed({
    target: {
      eventId,
      title: capText(oneLine(event.summary ?? ""), 300) || "Untitled event",
      start: event.start,
      end: event.end,
      occurrence: event.recurrence === "occurrence",
      ...(event.recurrence === "series" ? { series: true } : {}),
      notifyGuests: otherGuests,
      revision: event.revision,
    },
    solo: !otherGuests && !otherOrganizer,
  });
};

const declineTarget = (event: MailCalendarEvent, eventId: string, mailbox: Mailbox) => {
  if (
    event.eventId !== eventId ||
    event.recurrence === null ||
    !event.revision ||
    !event.start ||
    !event.end ||
    event.status === "cancelled"
  )
    return Effect.fail(
      refused(
        "Avalon Flow couldn't check this event (it may be cancelled or gone), so nothing was declined. Check it in the calendar itself.",
      ),
    );
  if (
    event.notifiesGuests ||
    (event.organizer !== null && isPrimaryAccount(mailbox, event.organizer))
  )
    return Effect.fail(
      refused(
        "This account organized this event, so it can't be declined. Use calendar_delete_event to cancel or delete it instead.",
      ),
    );
  return Effect.succeed({
    eventId,
    title: capText(oneLine(event.summary ?? ""), 300) || "Untitled event",
    start: event.start,
    end: event.end,
    organizer: event.organizer ? capText(oneLine(event.organizer), 200) : null,
    occurrence: event.recurrence === "occurrence",
    series: event.recurrence === "series",
    revision: event.revision,
    guests: event.guests.map((guest) => ({ email: guest.email, response: guest.response })),
  });
};

// Plain ASCII addresses only: no names, no comments, nothing a header could hide.
const ADDRESS =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
// Bare MIME mailboxes have no quoting or SMTPUTF8 negotiation; keep dotless reply hosts.
const MIME_ADDRESS =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
const isMimeAddress = (value: string) => MIME_ADDRESS.test(value);
const LINE_BREAK = /[\r\n]/;

const strings = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((one) => typeof one === "string").map((one) => one.trim())
    : [];
const recipients = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? strings([value]) : strings(value);
const parseInvitees = (value: unknown) => {
  if (Array.isArray(value)) {
    if (value.some((one) => typeof one !== "string"))
      return Effect.fail(
        refused("invitees must be a list of plain addresses such as ana@example.com."),
      );
    return Effect.succeed({
      invitees: value.map((one) => one.trim()),
      replaced: true,
    });
  }
  if (typeof value === "string" && value.trim() !== "")
    return Effect.succeed({ invitees: [value.trim()], replaced: true });
  return Effect.succeed({ invitees: [] as ReadonlyArray<string>, replaced: false });
};
const optional = (args: Readonly<Record<string, unknown>>, name: string) => {
  const value = args[name];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
};

const addressError = (
  values: ReadonlyArray<string>,
  what: string,
  accepts: (value: string) => boolean,
) => {
  const bad = values.find((value) => !accepts(value));
  return bad === undefined
    ? undefined
    : refused(`${capText(bad, 80)} in ${what} isn't a plain address such as ana@example.com.`);
};

const checkAddresses = (values: ReadonlyArray<string>, what: string) =>
  addressError(values, what, (value) => ADDRESS.test(value) && isMimeAddress(value));

/**
 * One of Avalon Flow's files by key: a doc version, or a Space record's latest made document.
 * Builds its label generically from the record's definition (`words`, `serial` and `money` fields).
 */
export const attachmentOf = Effect.fn("AvalonSending.attachment")(function* (
  orgId: AvalonOrgId,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const owner = systemWho();
  const [doc] = yield* sql<{ recordId: string }>`SELECT record_id AS "recordId"
    FROM avalon_docs WHERE org_id = ${orgId} AND key = ${key} ORDER BY record_id LIMIT 1`;
  const ref = doc === undefined ? yield* resolveRecordRef(orgId, key, company) : undefined;

  let docId = doc?.recordId;
  let entryRecordId: string | null = null;
  if (ref !== undefined) {
    entryRecordId = ref.id;
    docId = (yield* sql<{ docId: string }>`SELECT v.record_id AS "docId" FROM avalon_doc_jobs j
        JOIN avalon_doc_versions v ON v.org_id = j.org_id AND v.worker_id = j.worker_id
        WHERE j.org_id = ${orgId} AND j.entry_record_id = ${ref.id}
          AND v.body_kind = 'file'
        ORDER BY v.created_at DESC, v.version DESC LIMIT 1`)[0]?.docId;
    if (docId === undefined)
      return yield* refused(`${key.slice(0, 40)} has no made document yet; make it first.`);
  } else if (docId === undefined) {
    const [directDoc] = yield* sql<{ recordId: string }>`SELECT record_id AS "recordId"
      FROM avalon_doc_versions
      WHERE org_id = ${orgId} AND record_id = ${key} AND body_kind = 'file'
      ORDER BY version DESC LIMIT 1`;
    if (directDoc === undefined)
      return yield* refused(`Avalon Flow has no file or record ${key.slice(0, 40)}.`);
    docId = directDoc.recordId;
  }

  const [version] = yield* sql<{
    version: number;
    summary: string | null;
    fileJson: string | null;
    entryId: string | null;
    origin: string | null;
  }>`SELECT v.version, v.summary, v.file_json AS "fileJson",
      (SELECT d.origin_key FROM avalon_docs d
        WHERE d.org_id = v.org_id AND d.record_id = v.record_id) AS origin,
      (SELECT j.entry_record_id FROM avalon_doc_jobs j
        WHERE j.org_id = v.org_id AND j.worker_id = v.worker_id LIMIT 1) AS "entryId"
    FROM avalon_doc_versions v
    WHERE v.org_id = ${orgId} AND v.record_id = ${docId}
    ORDER BY v.version DESC LIMIT 1`;
  const file =
    version?.fileJson == null ? undefined : Option.getOrUndefined(decodeFile(version.fileJson));
  if (version === undefined || file === undefined)
    return yield* refused(
      `${key.slice(0, 40)} is not a file Avalon Flow made, so it can't be attached.`,
    );
  if (file.source?.privateTo !== undefined)
    return yield* refused(
      "A file saved from a personal mailbox can't be attached to outgoing mail.",
    );

  const resolvedEntryId = entryRecordId ?? version.entryId;
  const entry =
    resolvedEntryId === null
      ? undefined
      : yield* resolveRecordForViewer(orgId, owner, resolvedEntryId, company);

  let label: string | null = null;
  let bankMissing = false;
  if (entry !== undefined) {
    const noun = kindWords(entry.kind, entry.cKind.d).one;
    const serialField = Object.values(entry.cKind.fields).find((f) => f.d.type === "serial");
    const serialVal =
      serialField === undefined
        ? file.number
        : typeof entry.row.cells[serialField.name] === "string"
          ? (entry.row.cells[serialField.name] as string)
          : file.number;
    const amount = leadingAmount(company.c, entry.cKind, entry.row, printedAmount(entry.cKind));
    label = [
      `${noun}${serialVal === null ? "" : ` ${serialVal}`}${file.draft ? " (draft)" : ""}`,
      amount === undefined ? undefined : `${amount.label} ${formatMoney(amount)}`,
    ]
      .filter((part) => part !== undefined)
      .join(" · ");
    if (printsBank(entry.cKind)) {
      const bank = (yield* readProfile(orgId)).bank;
      bankMissing =
        bank.accountNumber === null &&
        bank.upi === null &&
        // Once it is done there is nothing left to pay.
        !(yield* readDone({
          orgId,
          who: EVERYTHING,
          moment: yield* momentOf(orgId),
          kind: entry.kind,
          ids: [entry.row.id],
        })).has(entry.row.id);
    }
  }

  // Only a page someone laid out: one nobody did says the day it was made, so tomorrow's differs.
  // Its hash is a mail's only while `said` in `prints/layout.ts` gives such a page `printedOn: null`.
  const page = PRINT_DOC.exec(version.origin ?? "")?.[2];
  const isLaidOut =
    page !== undefined &&
    entry !== undefined &&
    printsOf(entry.cKind.d, entry.kind).get(page) !== undefined;

  return {
    key: docId,
    recordId: docId,
    version: version.version,
    attachmentId: file.attachmentId,
    sha256: file.sha256,
    name: file.name,
    mimeType: file.mimeType,
    bytes: file.bytes,
    label,
    entryRecordId: resolvedEntryId,
    ...(entry === undefined ? {} : { entryRev: entry.row.rev }),
    ...(bankMissing ? { bankMissing: true as const } : {}),
    ...(version.summary === PLAIN_PAGE ? { plain: true as const } : {}),
    ...(isLaidOut ? { printed: { page, says: file.inputsHash } } : {}),
  } satisfies Attachment;
});

const attachmentsOf = Effect.fn("AvalonSending.attachments")(function* (
  orgId: AvalonOrgId,
  keys: ReadonlyArray<string>,
  fileOf: FileOf | undefined,
) {
  return yield* Effect.forEach([...new Set(keys)], (key) =>
    Effect.gen(function* () {
      if (isFileId(key) && fileOf !== undefined) return yield* fileOf(key);
      return yield* attachmentOf(orgId, key);
    }),
  );
});

const MB = 1024 * 1024;
const mb = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`;
/** How long `base64Lines` makes `bytes` bytes: four characters for three, CRLF between lines of 76. */
const base64LinesLength = (bytes: number) => {
  const chars = Math.ceil(bytes / 3) * 4;
  return chars + Math.max(0, Math.ceil(chars / 76) - 1) * 2;
};
type Weighs = Pick<
  MailProvider,
  "mailService" | "attachmentBytes" | "messageBytes" | "postedBytes"
>;
const filesBytes = (mail: Email) => mail.attachments.reduce((sum, one) => sum + one.bytes, 0);
/** The MIME message's size as Avalon builds it, files included, and the same with no files. */
const outgoingSize = (mail: Email) => ({
  mime:
    Buffer.byteLength(
      mime(
        mail,
        mail.attachments.map((attachment) => ({ attachment, bytes: new Uint8Array(0) })),
      ),
    ) + mail.attachments.reduce((sum, one) => sum + base64LinesLength(one.bytes), 0),
  bare: Buffer.byteLength(mime(mail, [])),
  threadId: mail.threadId,
});
/** The biggest single request the provider's send route posts for this mail. Every path checks it. */
export const mailSize = (provider: Pick<MailProvider, "postedBytes">, mail: Email) =>
  provider.postedBytes(outgoingSize(mail)).bytes;
const sizeWords = (provider: Weighs, mail: Email) => {
  const posted = provider.postedBytes(outgoingSize(mail));
  const files = posted.files && mail.attachments.length > 0;
  const apart = !posted.files && mail.attachments.length > 0;
  const raw = Buffer.byteLength(sentText(mail)) + (files ? filesBytes(mail) : 0);
  const max = Math.floor(provider.messageBytes / MB);
  return `${provider.mailService} takes ${apart ? "a mail's text, its files apart," : "a mail"} of up to ${max} MB as it is sent, and this one${apart ? "'s" : ""} would be ${mb(posted.bytes)} once encoded for sending (its ${files ? "text and files come" : "text comes"} to ${mb(raw)} before that). Nothing was sent. ${files ? "Send fewer or smaller files, or a shorter text." : "Make the text shorter, or send it as a file."}`;
};
/** The provider's own size rules, in words, when this mail is past one; else undefined. */
export const oversize = (provider: Weighs, mail: Email) => {
  const files = filesBytes(mail);
  if (files > provider.attachmentBytes)
    return `${provider.mailService} takes up to ${Math.floor(provider.attachmentBytes / MB)} MB of files in one mail, and these come to ${mb(files)}. Nothing was sent. Send fewer or smaller files, or split them across mails.`;
  return mailSize(provider, mail) <= provider.messageBytes ? undefined : sizeWords(provider, mail);
};
/** The provider's own 413, in words: it can only be the size. */
export const refusedAsTooBig = (provider: Weighs, mail: Email) =>
  `${provider.mailService} refused this mail as too big (HTTP 413). ${oversize(provider, mail) ?? `It is within what ${provider.mailService} says it takes, so this mailbox may take less. Nothing was sent. Send fewer or smaller files, or a shorter text.`}`;
/** A refusal past the provider's size rule, marked 413 so no path offers the same mail again. */
const tooBigError = (message: string) =>
  new AvalonGatewayError({ reason: "protocol", message, status: 413 });
/** Whether a failure is a mail too big for its provider: ours before it left, or the provider's 413. */
const isGatewayError = Schema.is(AvalonGatewayError);
export const isTooBig = (error: unknown) => isGatewayError(error) && error.status === 413;

const reachesRecordContacts = Effect.fn("AvalonSending.reachesRecordContacts")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  recipients: ReadonlyArray<string>,
) {
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const rec = yield* resolveRecordForViewer(orgId, systemWho(), recordId, company);
  if (rec === undefined) return false;
  if (!kindCarriesMoney(rec.cKind)) return true;
  const addresses = [
    ...new Set(recipients.map((one) => one.trim().toLowerCase()).filter((one) => one !== "")),
  ];
  if (addresses.length === 0) return false;
  const known = yield* emailsForRecord(orgId, systemWho(), rec, company);
  return addresses.some((address) => known.includes(address));
});

/** Everyone below owner level in a chat, as the Spaces see them; one owner when there is nobody. */
export const chatWhos = Effect.fn("AvalonSending.chatWhos")(function* (
  orgId: AvalonOrgId,
  chatId: string,
) {
  const viewer = yield* chatReaders(orgId, chatId);
  return viewer._tag === "ownerLevel"
    ? [systemWho()]
    : yield* Effect.forEach(viewer.people, (personId) => whoFor(orgId, personId));
});

/**
 * The Space record a mail with no document of its own is about, among records everyone in the chat
 * may open: agent words -> reply's thread -> waking human words (non-money) -> same-chat pulse.
 */
export const namedEntry = Effect.fn("AvalonSending.namedEntry")(function* (
  turn: { readonly orgId: AvalonOrgId; readonly wakeupId: string; readonly chatId: string },
  input: {
    readonly connectionId?: string | undefined;
    readonly threadId?: string | null | undefined;
    readonly words: ReadonlyArray<string>;
    readonly recipients: ReadonlyArray<string>;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = yield* store.company(turn.orgId);
  if (Object.keys(company.c.kinds).length === 0) return null;

  let readers: ReadonlyArray<Who> | undefined;
  const everyoneSees = Effect.fnUntraced(function* (recordId: string) {
    readers ??= yield* chatWhos(turn.orgId, turn.chatId);
    for (const who of readers)
      if ((yield* store.record(turn.orgId, who, recordId)) === undefined) return false;
    return true;
  });
  const resolveOpenVisible = Effect.fnUntraced(function* (
    tokens: ReadonlyArray<string>,
    options: { readonly allowMoney: boolean },
  ) {
    const seen = new Map<string, boolean>();
    const found: Array<string> = [];
    for (const token of tokens) {
      const ref = yield* resolveRecordRef(turn.orgId, token, company);
      if (ref === undefined || seen.has(ref.id)) continue;
      seen.set(ref.id, true);
      if (!options.allowMoney && kindCarriesMoney(ref.cKind)) continue;
      const row = yield* store.record(turn.orgId, systemWho(), ref.id);
      if (isRowDone(ref.cKind, row)) continue;
      if (!(yield* everyoneSees(ref.id))) continue;
      found.push(ref.id);
      if (found.length > 1) return found;
    }
    return found;
  });
  const keep = Effect.fnUntraced(function* (recordId: string) {
    return (yield* reachesRecordContacts(turn.orgId, recordId, input.recipients)) ? recordId : null;
  });

  const wordTokens = [
    ...new Set([
      ...input.words.flatMap(extractSpaceRecordIds),
      ...input.words.flatMap(extractSerialTokens),
    ]),
  ];
  if (wordTokens.length > 0) {
    const matched = yield* resolveOpenVisible(wordTokens, { allowMoney: true });
    if (matched.length === 1) return yield* keep(matched[0]!);
    if (matched.length > 1) return null;
  }

  if (input.threadId != null && input.connectionId !== undefined) {
    const linked = yield* sql<{ recordId: string }>`
      SELECT DISTINCT COALESCE(
        k.entry_record_id,
        (SELECT json_extract(f.value, '$.entryRecordId')
          FROM json_each(k.payload_json, '$.attachments') f
          WHERE json_extract(f.value, '$.entryRecordId') IS NOT NULL
          LIMIT 1)
      ) AS "recordId"
      FROM avalon_connection_asks k
      WHERE k.org_id = ${turn.orgId} AND k.connection_id = ${input.connectionId}
        AND k.state = 'sent' AND k.done_at IS NOT NULL
        AND k.tool_name IN ${sql.in([MAIL_TOOL.send, MAIL_TOOL.reply])}
        AND ((json_valid(k.result_json) AND json_extract(k.result_json, '$.threadId') = ${input.threadId})
          OR json_extract(k.payload_json, '$.threadId') = ${input.threadId})`;
    const visible: Array<string> = [];
    for (const row of linked) {
      if (row.recordId === null) continue;
      const ref = yield* resolveRecordRef(turn.orgId, row.recordId, company);
      if (ref === undefined) continue;
      if (yield* everyoneSees(ref.id)) visible.push(ref.id);
    }
    if (visible.length === 1) return yield* keep(visible[0]!);
    if (visible.length > 1) return null;
  }

  // Waking human messages link non-money records only.
  const asked = yield* sql<{ body: string }>`SELECT m.body FROM avalon_events e
    JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'chat.message'
      AND m.chat_id = ${turn.chatId} AND m.author_kind = 'human' AND m.status = 'posted'
    ORDER BY m.seq`;
  const askedTokens = [
    ...new Set([
      ...asked.flatMap((one) => extractSpaceRecordIds(one.body)),
      ...asked.flatMap((one) => extractSerialTokens(one.body)),
    ]),
  ];
  if (askedTokens.length > 0) {
    const records = yield* resolveOpenVisible(askedTokens, { allowMoney: false });
    return records.length === 1 ? records[0]! : null;
  }

  if (wordTokens.length > 0) return null;
  const pulseFacts = yield* sql<{ factKey: string; recordId: string | null }>`SELECT
      k.value AS "factKey", f.subject_record_id AS "recordId"
    FROM avalon_events e, json_each(e.json, '$.factKeys') k
    LEFT JOIN avalon_pulse_facts f ON f.org_id = e.org_id AND f.fact_key = k.value
    WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'pulse'
      AND json_extract(e.json, '$.chatId') = ${turn.chatId}
    ORDER BY f.subject_record_id`;
  const woken = [
    ...new Set(pulseFacts.flatMap((row) => (row.recordId === null ? [] : [row.recordId]))),
  ];
  if (woken.length === 0) return null;
  const matched = yield* resolveOpenVisible(woken, { allowMoney: pulseFacts.length === 1 });
  return matched.length === 1 ? yield* keep(matched[0]!) : null;
});

/** Whether every attached file is still the version the card showed. */
export const attachmentsCurrent = Effect.fn("AvalonSending.current")(function* (
  orgId: AvalonOrgId,
  prepared: Prepared,
) {
  if (prepared._tag !== "email") return true;
  for (const shown of prepared.attachments) {
    if (shown.fileId !== undefined) continue;
    const now = yield* attachmentOf(orgId, shown.key).pipe(Effect.option);
    if (
      Option.isNone(now) ||
      now.value.version !== shown.version ||
      now.value.sha256 !== shown.sha256
    )
      return false;
  }
  return true;
});

/** Refuses sending when any attached Space record belongs to a paused Space. */
export const subjectOff = Effect.fn("AvalonSending.subjectOff")(function* (
  orgId: AvalonOrgId,
  prepared: Prepared | undefined,
) {
  if (prepared?._tag !== "email") return null;
  const ids = [
    ...new Set(
      prepared.attachments.flatMap((file) =>
        file.entryRecordId === null ? [file.recordId] : [file.recordId, file.entryRecordId],
      ),
    ),
  ];
  if (ids.length === 0) return null;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  if (company.paused.size === 0) return null;
  for (const id of ids) {
    const ref = yield* resolveRecordRef(orgId, id, company);
    if (ref !== undefined && company.paused.has(ref.space)) {
      const name = outlinesFor(company).find((one) => one.space === ref.space)?.name ?? ref.space;
      return `${name} is paused for this company, so this wasn't sent. Turn it back on and confirm again.`;
    }
  }
  return null;
});

/**
 * Why the mail may not go any more: a record attached to it was reversed, or is in a stage that
 * locks and finishes it whatever its fields say (void) and either came there since the card was
 * drawn or can never leave. A receipt stays sendable once issued: it was issued on the card.
 */
export const subjectClosed = Effect.fn("AvalonSending.subjectClosed")(function* (
  orgId: AvalonOrgId,
  prepared: Prepared,
) {
  if (prepared._tag !== "email") return null;
  const drawnAt = new Map<string, number | undefined>();
  for (const one of prepared.attachments) {
    drawnAt.set(one.recordId, drawnAt.get(one.recordId));
    if (one.entryRecordId !== null) drawnAt.set(one.entryRecordId, one.entryRev);
  }
  if (drawnAt.size === 0) return null;
  const sql = yield* SqlClient.SqlClient;
  const [dropped] = yield* sql<{ key: string }>`SELECT key FROM avalon_docs
    WHERE org_id = ${orgId} AND record_id IN ${sql.in([...drawnAt.keys()])} AND state = 'dropped'
    ORDER BY record_id LIMIT 1`;
  if (dropped !== undefined) return `File ${dropped.key} was deleted, so nothing was sent.`;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  for (const [id, rev] of drawnAt) {
    const ref = yield* resolveRecordRef(orgId, id, company);
    if (ref === undefined) continue;
    const { cKind } = ref;
    const row = yield* store.record(orgId, systemWho(), ref.id);
    const noun = kindWords(ref.kind, cKind.d).one;
    if (row === undefined) return `${noun} ${ref.id} was reversed, so nothing was sent.`;
    const { stage } = row;
    if (stage === null || cKind.d.stages?.[stage]?.locks !== true || !stageFinishes(cKind, stage))
      continue;
    const canLeave = Object.values(cKind.d.moves ?? {}).some(
      (move) => move.from.includes(stage) && move.to !== stage,
    );
    const moved =
      rev === undefined
        ? []
        : yield* sql`SELECT 1 FROM avalon_engine_changes c JOIN avalon_engine_ids i ON i.rid = c.rid
            WHERE c.org_id = ${orgId} AND i.id = ${ref.id} AND c.rev > ${rev}
              AND json_extract(c.became, '$.stage') IS NOT NULL LIMIT 1`;
    if (!canLeave || moved.length > 0)
      return `${noun} ${recordTitle(cKind, row)} is ${readable(stage).toLowerCase()} now, so nothing was sent.`;
  }
  return null;
});

/** A record's page on a mail, and what it said when it was made. */
export type HeldPage = {
  /** The file's name, as the card shows it. */
  readonly name: string;
  readonly record: string;
  readonly page: string | undefined;
  /** The hash of all it said. Without it the page is held to `rev`, or to what changed after `since`. */
  readonly says: string | undefined;
  readonly plain: boolean;
  /** As whom it was made, when below the owner level. */
  readonly person?: string | undefined;
  readonly rev?: number | undefined;
  readonly since?: { readonly at: number; readonly field: string };
  readonly facts?: PrintFacts | undefined;
};
/** The page of its record an attachment says it is, on a card that names the record. */
export const pageShown = (one: Attachment & { readonly entryRecordId: string }): HeldPage => ({
  name: one.name,
  record: one.entryRecordId,
  page: one.printed?.page,
  says: one.printed?.says,
  plain: one.plain === true,
  rev: one.entryRev,
});

const PRINTED_DOC = /^print(?:-for-[^:]+)?:\d+:([^:]+:[^:]+):(.+)$/s;
/** The record and page a doc is printed from, if it is. */
const printedDoc = Effect.fnUntraced(function* (orgId: AvalonOrgId, docId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [doc] = yield* sql<{ origin: string | null }>`SELECT origin_key AS origin FROM avalon_docs
    WHERE org_id = ${orgId} AND record_id = ${docId}`;
  const made = PRINTED_DOC.exec(doc?.origin ?? "");
  return made === null ? undefined : { record: made[1]!, page: made[2]! };
});

/** What the files on a mail are, whichever id attached each and at any version. */
export const filesAreOf = Effect.fn("AvalonSending.filesAreOf")(function* (
  orgId: AvalonOrgId,
  { attachments }: Email,
) {
  const records = new Set<string>();
  const documents = new Set<string>();
  for (const one of attachments) {
    const record =
      one.entryRecordId ??
      (yield* printedAs(orgId, one.sha256))[0]?.record ??
      (one.fileId === undefined
        ? yield* printedDoc(orgId, one.recordId)
        : (yield* bytesCameFrom(orgId, one.fileId, one.sha256)).kept
      )?.record;
    if (record !== undefined) records.add(record);
    documents.add(record ?? one.recordId);
  }
  return { records, documents, bytes: new Set(attachments.map((one) => one.sha256)) };
});

/**
 * Which record's page an attachment is, however it was attached: by its record, its doc or its id in
 * Files, or as a copy. Several only when records print the very same. None for any other file, and
 * for an old page a person put in Files themselves.
 */
const pagesOf = Effect.fnUntraced(function* (orgId: AvalonOrgId, one: Attachment) {
  const { entryRecordId, fileId, name } = one;
  const known = (yield* printedAs(orgId, one.sha256)).map((page): HeldPage => ({ ...page, name }));
  // Only an owner's page carries either (`PRINT_DOC`); a teammate's is known by its doc, below.
  if (entryRecordId !== null && (one.printed !== undefined || fileId !== undefined)) {
    const facts = known.find((page) => page.record === entryRecordId)?.facts;
    return [{ ...pageShown({ ...one, entryRecordId }), facts }];
  }
  if (fileId !== undefined) {
    const { picked, kept } = yield* bytesCameFrom(orgId, fileId, one.sha256);
    if (picked) return [];
    if (kept === undefined) return known;
    const own = known.filter((page) => page.record === kept.record);
    if (own.length > 0) return own;
    // Printed before its words were kept: held to what changed since.
    const { c } = yield* (yield* spaceStore()).company(orgId);
    const page = c.kinds[kindOfId(kept.record)]?.fields[kept.field]?.d.print;
    const { record, field, at } = kept;
    return [{ name, record, page, says: undefined, plain: false, since: { at, field } }];
  }
  const made = yield* printedDoc(orgId, one.recordId);
  if (made === undefined) return [];
  const { record, page } = made;
  const held = { name, record, page, plain: one.plain === true };
  const now = Option.getOrUndefined(yield* attachmentOf(orgId, one.key).pipe(Effect.option));
  const own = known.find((each) => each.record === record && each.page === page);
  // Filed again only when the page came to say something else: no page says this.
  if (now !== undefined && now.version !== one.version)
    return [{ ...held, says: "superseded", facts: own?.facts }];
  if (own !== undefined) return [own];
  if (now?.printed !== undefined) return [{ ...held, says: now.printed.says }];
  return one.entryRev === undefined ? [] : [{ ...held, says: undefined, rev: one.entryRev }];
});

const printService: Effect.Effect<Option.Option<SpacePrints["Service"]>> = Effect.gen(function* () {
  // Loaded here: printing a record draws its own send card with this module.
  const { printsHere } = yield* Effect.promise(() => import("../spaceEngine/prints/recordPdf.ts"));
  return yield* printsHere;
});
const asPerson = (orgId: AvalonOrgId, personId: string) =>
  [{ _tag: "person", orgId, personId: AvalonPersonId.make(personId) }] as const;

/** The page an attachment was printed as, when that page would say something else now. */
export const outdatedPage = Effect.fn("AvalonSending.outdatedPage")(function* (
  orgId: AvalonOrgId,
  one: Attachment,
  personId: string,
): Effect.fn.Return<
  HeldPage | undefined,
  AvalonChatError | SqlError.SqlError,
  SqlClient.SqlClient
> {
  const pages = yield* pagesOf(orgId, one);
  if (pages.length === 0) return undefined;
  const prints = yield* printService;
  if (Option.isNone(prints))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't check the attached PDF, so nothing was sent. Try again.",
    });
  for (const page of pages)
    if (yield* prints.value.isCurrent(asPerson(orgId, personId), orgId, page)) return undefined;
  return pages[0];
});

/**
 * Why a record's printed page may not go any more, or null: the page would say something else now,
 * as an invoice's does once a payment on it is recorded, though the invoice itself never changed.
 */
export const printedChanged = Effect.fn("AvalonSending.printedChanged")(function* (
  orgId: AvalonOrgId,
  prepared: Prepared,
  confirmer: string | null,
) {
  if (prepared._tag !== "email" || confirmer === null) return null;
  for (const one of prepared.attachments) {
    const old = yield* outdatedPage(orgId, one, confirmer);
    if (old !== undefined)
      return `${old.name} is out of date: its record changed since this card was made, so nothing was sent. ${MAKE_AGAIN}`;
  }
  return null;
});

/**
 * A mail whose PDFs went out of date, with each made again as `personId` gets it now, and what
 * changed on them. No mail when every bill on it was paid; a string when a record on it is closed.
 */
export const withPagesRemade = Effect.fn("AvalonSending.withPagesRemade")(function* (
  orgId: AvalonOrgId,
  mail: Email,
  personId: string,
) {
  const prints = yield* printService;
  if (Option.isNone(prints)) return undefined;
  const people = asPerson(orgId, personId);
  const old: Array<{ readonly at: number; readonly page: HeldPage; readonly change: PageChange }> =
    [];
  for (const [at, one] of mail.attachments.entries()) {
    const page = yield* outdatedPage(orgId, one, personId);
    if (page === undefined) continue;
    // Made for a teammate, it isn't an owner's to replace: theirs may say more.
    if (page.person !== undefined) return undefined;
    const { entryRev: _, ...rest } = one;
    const closed = yield* subjectClosed(orgId, {
      ...mail,
      attachments: [{ ...rest, entryRecordId: page.record }],
    });
    if (closed !== null) return closed;
    old.push({ at, page, change: yield* prints.value.changeOf(people, orgId, page) });
  }
  const changes = old.map((one) => one.change);
  if (changes.length === mail.attachments.length && changes.every((one) => one.isPaid))
    return { mail: undefined, changes };
  const attachments = [...mail.attachments];
  for (const { at, page } of old) {
    const { bankMissing, entryRecordId } = attachments[at]!;
    const { printed, entryRev, ...made } = yield* prints.value.again(people, orgId, page);
    attachments[at] = {
      ...made,
      entryRecordId,
      ...(entryRecordId === null ? {} : { printed, entryRev }),
      ...(bankMissing === undefined ? {} : { bankMissing }),
    };
  }
  return { mail: { ...mail, attachments }, changes };
});

/** One of the account's addresses, with its From name; the default when `wanted` is null. */
export const fromOf = (
  account: string | null,
  sendAs: ReadonlyArray<AvalonMailAddress>,
  wanted: string | null,
): From | undefined => {
  const own =
    sendAs.length > 0
      ? sendAs
      : account === null
        ? []
        : [{ address: account, name: null, isDefault: true }];
  const found =
    wanted === null
      ? (own.find((one) => one.isDefault) ?? own[0])
      : own.find((one) => one.address.toLowerCase() === wanted.toLowerCase());
  return found === undefined ? undefined : { address: found.address, name: found.name };
};

/**
 * Who a new mail carrying money records goes to when it names nobody: the one address on file that
 * everyone reading the chat may see. Several on file are listed, never chosen between.
 */
const billedTo = Effect.fn("AvalonSending.billedTo")(function* (
  orgId: AvalonOrgId,
  readers: ReadonlyArray<Who>,
  keys: ReadonlyArray<string>,
  fileOf: FileOf | undefined,
) {
  const entries = (yield* attachmentsOf(orgId, keys, fileOf)).flatMap((one) =>
    one.entryRecordId === null ? [] : [one.entryRecordId],
  );
  if (entries.length === 0) return null;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const needsTo = (why: string) => refused(`${MAIL_TOOL.send} needs to: ${why}.`);
  const found = new Set<string>();
  for (const id of new Set(entries)) {
    const ref = yield* resolveRecordRef(orgId, id, company);
    if (ref === undefined || !kindCarriesMoney(ref.cKind)) continue;
    const seen: Array<ReadonlyArray<string>> = [];
    let title: string | undefined;
    for (const who of readers) {
      const rec = yield* resolveRecordForViewer(orgId, who, id, company);
      if (rec === undefined) return yield* needsTo("not everyone here can open that record");
      title ??= recordTitle(rec.cKind, rec.row);
      seen.push(yield* emailsForRecord(orgId, who, rec, company));
    }
    const shared = (seen[0] ?? []).filter((email) => seen.every((list) => list.includes(email)));
    if (shared.length === 0)
      return yield* needsTo(`${title} has no email address on file that everyone here can see`);
    if (shared.length > 1)
      return yield* needsTo(`${title} has several addresses on file: ${shared.join(", ")}`);
    found.add(shared[0]!);
  }
  if (found.size > 1) return yield* needsTo("these records are for different recipients");
  const [email] = found;
  return email === undefined
    ? null
    : { email, note: `It goes to ${email}, from the record's contact details.` };
});

/**
 * What a mail send tool would send, and `picked`, the line saying who Avalon chose when a new mail
 * with a money record named nobody (`billedTo`). `fillFor` is who reads the chat it is asked in;
 * empty, the mail names its own `to`.
 */
export const prepareMail = Effect.fn("AvalonSending.prepareMail")(function* (
  input: Parameters<typeof prepareOne>[0] & { readonly fillFor: ReadonlyArray<Who> },
) {
  const { fillFor, ...mail } = input;
  const billed =
    fillFor.length > 0 && mail.tool === MAIL_TOOL.send && recipients(mail.args.to).length === 0
      ? yield* billedTo(mail.orgId, fillFor, strings(mail.args.attachments), mail.fileOf)
      : null;
  const { prepared, solo } = yield* prepareOne(
    billed === null ? mail : { ...mail, args: { ...mail.args, to: [billed.email] } },
  );
  return { prepared, picked: billed?.note ?? null, solo };
});

const isSoloCalendar = Effect.fnUntraced(function* (input: {
  readonly provider: MailProvider;
  readonly http: HttpClient.HttpClient;
  readonly token: Effect.Effect<string, AvalonGatewayError | AvalonChatError>;
  readonly mailbox: Mailbox;
  readonly calendarId: string;
  readonly resolvedToken?: string | null;
}) {
  if (input.calendarId === "primary") return true;
  const check = input.provider.isOwnedUnsharedCalendar;
  if (check === undefined) return false;
  const tok = input.resolvedToken ?? (yield* input.token);
  return yield* check(input.http, tok, input.mailbox, input.calendarId).pipe(
    Effect.orElseSucceed(() => false),
  );
});

/** What a mail send tool would send, checked and filled in from the thread it answers. */
const prepareOne = Effect.fn("AvalonSending.prepareOne")(function* (input: {
  readonly provider: MailProvider;
  readonly http: HttpClient.HttpClient;
  readonly token: Effect.Effect<string, AvalonGatewayError | AvalonChatError>;
  readonly orgId: AvalonOrgId;
  readonly account: string | null;
  readonly sendAs: ReadonlyArray<AvalonMailAddress>;
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** Files' items as the turn's people see them; without it a Files id is no attachment. */
  readonly fileOf?: FileOf;
}) {
  const { args } = input;
  const mailbox: Mailbox = {
    account: input.account,
    addresses: input.sendAs.map((one) => one.address),
  };
  if (input.tool === MAIL_TOOL.deleteEvent) {
    const eventId = optional(args, "eventId");
    if (eventId === null)
      return yield* refused(
        `${MAIL_TOOL.deleteEvent} needs eventId, the id ${MAIL_TOOL.events} gives for the event.`,
      );
    if (input.account === null)
      return yield* refused(
        "Avalon Flow doesn't know which account this calendar is signed in as, so nothing was deleted. Signing in to it again in Settings › Connections fixes this.",
      );
    const calendarId = optional(args, "calendarId") ?? "primary";
    const token = yield* input.token;
    const event = yield* input.provider.calendarEvent(
      input.http,
      token,
      mailbox,
      calendarId,
      eventId,
    );
    const { target, solo: masterSolo } = yield* deleteTarget(event, eventId, mailbox);
    const ownCalendar = masterSolo
      ? yield* isSoloCalendar({
          provider: input.provider,
          http: input.http,
          token: input.token,
          mailbox,
          calendarId,
          resolvedToken: token,
        })
      : false;
    let solo = ownCalendar && masterSolo;
    let notifyGuests = target.notifyGuests;
    if (solo && event.recurrence === "series") {
      const checked = yield* checkSeriesInstances({
        provider: input.provider,
        http: input.http,
        token,
        mailbox,
        calendarId,
        eventId,
        master: event,
      });
      if (!checked.solo) solo = false;
      if (checked.hasOccurrenceGuests) notifyGuests = true;
    }
    const calendarName = yield* input.provider
      .calendarName(input.http, token, mailbox, calendarId)
      .pipe(Effect.orElseSucceed(() => null));
    return {
      prepared: {
        _tag: "eventDelete",
        calendarId,
        calendarName,
        ...target,
        notifyGuests,
      } satisfies Prepared,
      solo,
    };
  }
  if (input.tool === MAIL_TOOL.declineEvent) {
    const eventId = optional(args, "eventId");
    if (eventId === null)
      return yield* refused(
        `${MAIL_TOOL.declineEvent} needs eventId, the id ${MAIL_TOOL.events} gives for the event.`,
      );
    if (input.account === null)
      return yield* refused(
        "Avalon Flow doesn't know which account this calendar is signed in as, so nothing was declined. Signing in to it again in Settings › Connections fixes this.",
      );
    const calendarId = optional(args, "calendarId") ?? "primary";
    const token = yield* input.token;
    const event = yield* input.provider.calendarEvent(
      input.http,
      token,
      mailbox,
      calendarId,
      eventId,
    );
    const target = yield* declineTarget(event, eventId, mailbox);
    const calendarName = yield* input.provider
      .calendarName(input.http, token, mailbox, calendarId)
      .pipe(Effect.orElseSucceed(() => null));
    return {
      prepared: { _tag: "eventDecline", calendarId, calendarName, ...target } satisfies Prepared,
      solo: false,
    };
  }
  if (input.tool === MAIL_TOOL.saveEvent) {
    const title = optional(args, "title");
    const start = optional(args, "start");
    const end = optional(args, "end");
    if (title === null || start === null || end === null)
      return yield* refused(`${MAIL_TOOL.saveEvent} needs title, start and end.`);
    const times = yield* calendarTimes({ start, end, timeZone: args.timeZone });
    const { invitees, replaced } = yield* parseInvitees(args.invitees);
    const bad = checkAddresses(invitees, "invitees");
    if (bad !== undefined) return yield* bad;
    const calendarId = optional(args, "calendarId") ?? "primary";
    const eventId = optional(args, "eventId");
    // A change names the event it changes, read now from that calendar with the account's token.
    const token = eventId === null ? null : yield* input.token;
    const existing =
      eventId === null || token === null
        ? null
        : yield* input.provider.calendarEvent(input.http, token, mailbox, calendarId, eventId);
    if (existing?.status === "cancelled")
      return yield* refused(
        "Avalon Flow couldn't check this event (it may be cancelled or gone), so nothing was changed. Check it in the calendar itself.",
      );
    const recurrence =
      existing?.recurrence === "series" || existing?.recurrence === "occurrence"
        ? { recurrence: existing.recurrence }
        : undefined;
    const current =
      existing === null
        ? null
        : { title: existing.summary, start: existing.start, end: existing.end, ...recurrence };
    const existingHasOthers =
      existing !== null &&
      (existing.attendeesOmitted === true ||
        hasOtherInvitees(
          mailbox,
          existing.guests.map((guest) => guest.email),
        ) ||
        otherOrganizerOf(mailbox, existing));
    const hasGuestWithoutEmail =
      existing?.guests.some((guest) => guest.email === null || guest.email.trim() === "") === true;
    if (replaced && (existing?.attendeesOmitted === true || hasGuestWithoutEmail))
      return yield* refused(
        "The calendar doesn't show Avalon Flow everyone invited to this event, so its guests can't be changed here. Leave out invitees to keep them all.",
      );
    if (replaced && existing !== null && !existing.revision)
      return yield* refused(
        "Avalon Flow couldn't check this event's version, so its guests can't be changed here. Leave out invitees to keep them all.",
      );
    const canGuardUpdate = existing === null || Boolean(existing.revision);
    const eventSolo =
      input.account !== null &&
      canGuardUpdate &&
      !existingHasOthers &&
      !hasOtherInvitees(mailbox, invitees);
    const ownCalendar = eventSolo
      ? yield* isSoloCalendar({
          provider: input.provider,
          http: input.http,
          token: input.token,
          mailbox,
          calendarId,
          resolvedToken: token,
        })
      : false;
    let solo = ownCalendar && eventSolo;
    if (solo && existing !== null && existing.recurrence === "series" && token !== null) {
      const checked = yield* checkSeriesInstances({
        provider: input.provider,
        http: input.http,
        token,
        mailbox,
        calendarId,
        eventId: existing.eventId,
        master: existing,
      });
      if (!checked.solo) solo = false;
    }
    const calendarName = yield* (token !== null ? Effect.succeed(token) : input.token).pipe(
      Effect.flatMap((tok) => input.provider.calendarName(input.http, tok, mailbox, calendarId)),
      Effect.orElseSucceed(() => null),
    );
    return {
      prepared: {
        _tag: "event",
        calendarId,
        calendarName,
        eventId,
        current,
        title,
        ...times,
        location: optional(args, "location"),
        notes: optional(args, "notes"),
        invitees,
        ...(existing !== null && existingHasOthers
          ? {
              guests: {
                before: existing.guests.flatMap(({ email, response }) =>
                  email === null ? [] : [{ email, response }],
                ),
                replaced,
              },
            }
          : {}),
        ...(existing?.revision ? { revision: existing.revision } : {}),
      } satisfies Prepared,
      solo,
    };
  }
  const body = typeof args.body === "string" ? args.body : "";
  if (body.trim() === "") return yield* refused(`${input.tool} needs body.`);
  const cc = recipients(args.cc);
  const badCc = checkAddresses(cc, "cc");
  if (badCc !== undefined) return yield* badCc;
  const attachments = yield* attachmentsOf(input.orgId, strings(args.attachments), input.fileOf);
  if (input.tool === MAIL_TOOL.reply) {
    const threadId = optional(args, "threadId");
    if (threadId === null) return yield* refused(`${MAIL_TOOL.reply} needs threadId.`);
    if (optional(args, "from") !== null)
      return yield* refused("A reply goes from the address the mail was sent to; leave from out.");
    const target = yield* input.provider.replyTarget(
      input.http,
      yield* input.token,
      mailbox,
      threadId,
    );
    const badTo = addressError(target.to, "to", isMimeAddress);
    if (badTo !== undefined) return yield* badTo;
    const from =
      fromOf(input.account, input.sendAs, target.receivedAt) ??
      fromOf(input.account, input.sendAs, null) ??
      null;
    const reply = {
      _tag: "email",
      from,
      to: target.to,
      cc,
      subject: target.subject,
      body,
      threadId,
      inReplyTo: target.inReplyTo,
      references: target.references,
      thread: target.thread,
      quoted: target.quoted,
      attachments,
    } satisfies Prepared;
    const tooBig = oversize(input.provider, reply);
    if (tooBig !== undefined) return yield* tooBigError(tooBig);
    return { prepared: reply, solo: false };
  }
  if (input.tool !== MAIL_TOOL.send)
    return yield* refused(`${input.provider.name} has no tool named ${input.tool}.`);
  const to = recipients(args.to);
  if (to.length === 0) return yield* refused(`${MAIL_TOOL.send} needs to.`);
  const badTo = checkAddresses(to, "to");
  if (badTo !== undefined) return yield* badTo;
  const subject = optional(args, "subject");
  if (subject === null) return yield* refused(`${MAIL_TOOL.send} needs subject.`);
  if (LINE_BREAK.test(subject)) return yield* refused("The subject is one line.");
  const wanted = optional(args, "from");
  const from = fromOf(input.account, input.sendAs, wanted);
  if (from === undefined && wanted !== null)
    return yield* refused(
      `${capText(wanted, 80)} isn't one of ${input.account ?? "this account"}'s addresses: ${
        input.sendAs.map((one) => one.address).join(", ") || input.account || "none known"
      }.`,
    );
  const mail = {
    _tag: "email",
    from: from ?? null,
    to,
    cc,
    subject,
    body,
    threadId: null,
    inReplyTo: null,
    references: null,
    thread: null,
    quoted: null,
    attachments,
  } satisfies Prepared;
  const tooBig = oversize(input.provider, mail);
  if (tooBig !== undefined) return yield* tooBigError(tooBig);
  return { prepared: mail, solo: false };
});

export type Email = Extract<Prepared, { readonly _tag: "email" }>;
/** Addresses a person typed, as stored: trimmed, without empty entries. */
const typed = (values: ReadonlyArray<string>) =>
  values.map((one) => one.trim()).filter((one) => one !== "");
/** A typed address list passes what the agent's had to, sparing what the mail already held. */
const checkTyped = (values: ReadonlyArray<string>, held: ReadonlyArray<string>, what: string) =>
  checkAddresses(
    values.filter((one) => !held.includes(one)),
    what,
  )?.message;

/**
 * A person's own To, Cc, Subject and Body on a drawn mail, checked as the agent's draft was;
 * the rest (From, thread, files) stays as the card showed it. A string is why it can't go.
 */
export const editedMail = (
  provider: Weighs | undefined,
  mail: Email,
  edit: {
    readonly to: ReadonlyArray<string>;
    readonly cc: ReadonlyArray<string>;
    readonly subject: string;
    readonly body: string;
  },
): Email | string => {
  const to = typed(edit.to);
  const cc = typed(edit.cc);
  const subject = edit.subject.trim();
  if (to.length === 0) return AVALON_NO_ADDRESS_REFUSAL;
  const bad = checkTyped(to, mail.to, "To") ?? checkTyped(cc, mail.cc, "Cc");
  if (bad !== undefined) return bad;
  if (subject === "") return "Add a subject.";
  if (subject !== mail.subject && LINE_BREAK.test(subject)) return "The subject is one line.";
  if (edit.body.trim() === "") return "Write the message before sending it.";
  const edited = { ...mail, to, cc, subject, body: edit.body };
  return (provider === undefined ? undefined : oversize(provider, edited)) ?? edited;
};
/** The mail a card shows: a person's saved words over the agent's draft, where they saved some. */
export const shownMail = (mail: Email, send: AvalonSendCard | undefined): Email =>
  send?.edited === undefined
    ? mail
    : { ...mail, to: send.to, cc: send.cc, subject: send.subject, body: send.body };
const Words = Schema.Struct({
  to: Schema.Array(Schema.String),
  cc: Schema.Array(Schema.String),
  subject: Schema.String,
  body: Schema.String,
});
const decodeConfirmed = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ confirmed: Schema.optionalKey(Words) })),
);
/** The person's words a Confirm took, kept in the ask's payload beside the agent's draft. */
export const confirmedWords = (mail: Email): typeof Words.Type => ({
  to: mail.to,
  cc: mail.cc,
  subject: mail.subject,
  body: mail.body,
});
/** What a confirmed ask sends: the words its Confirm took, else the agent's draft. */
export const confirmedOf = (prepared: Prepared, payload: string): Prepared => {
  const words = Option.getOrUndefined(decodeConfirmed(payload))?.confirmed;
  return prepared._tag !== "email" || words === undefined ? prepared : { ...prepared, ...words };
};
/** Whether an edit left the words exactly as drawn. */
export const sameWords = (one: Email, other: Email) =>
  one.subject === other.subject &&
  one.body === other.body &&
  one.to.length === other.to.length &&
  one.to.every((address, index) => other.to[index] === address) &&
  one.cc.length === other.cc.length &&
  one.cc.every((address, index) => other.cc[index] === address);

const OFFSET = /(?:z|[+-]\d{2}:?\d{2})$/i;
/**
 * Use the event's named zone when present, otherwise the owner's. A legacy card may
 * still hold bare wall-clock fields; those display as written, never in the host zone.
 */
const whenOf = (
  prepared: Pick<Extract<Prepared, { _tag: "event" }>, "start" | "end" | "timeZone">,
  clock: TextClock,
) => {
  const named = agendaZone(prepared.timeZone ?? undefined);
  const read = (at: string) => {
    const offset = OFFSET.test(at);
    const timeZone = offset ? (named ?? clock.zone) : "UTC";
    const parsed = DateTime.makeZoned(offset ? at : `${at}Z`, { timeZone });
    return Option.isNone(parsed)
      ? null
      : {
          ms: DateTime.toEpochMillis(parsed.value),
          timeZone,
          offset: offset ? DateTime.zonedOffsetIso(parsed.value) : null,
        };
  };
  const start = read(prepared.start);
  const end = read(prepared.end);
  if (start === null || end === null)
    return `${prepared.start} to ${prepared.end}${prepared.timeZone === null ? "" : ` (${prepared.timeZone})`}`;
  const day = (at: { ms: number; timeZone: string }) =>
    formatAvalonWhen(at.ms, "day", { zone: at.timeZone, locale: clock.locale });
  // A repeated hour can otherwise read as ending before it starts.
  const changes = start.offset !== end.offset;
  const time = (at: typeof start) => {
    const label = formatAvalonWhen(at.ms, "time", { zone: at.timeZone, locale: clock.locale });
    return changes && at.offset ? `${label} UTC${at.offset}` : label;
  };
  const ending = day(end) === day(start) ? time(end) : `${day(end)}, ${time(end)}`;
  const zone =
    named === null
      ? ""
      : ` (${named}${!changes && start.offset && named !== "UTC" ? `, UTC${start.offset}` : ""})`;
  return `${day(start)}, ${time(start)} to ${ending}${zone}`;
};
const plainWhen = (...args: Parameters<typeof whenOf>) => `When: ${whenOf(...args)}`;
const eventTarget = (prepared: Extract<Prepared, { _tag: "event" }>, clock: TextClock) => {
  const current = prepared.current ?? null;
  return [
    prepared.calendarName?.trim()
      ? `In calendar: ${prepared.calendarName.trim()}`
      : prepared.calendarId === "primary"
        ? "In your calendar"
        : `In calendar: ${prepared.calendarId}`,
    ...(prepared.eventId === null || current === null
      ? []
      : [
          `Currently: ${current.title ?? "untitled"}${
            current.start === null || current.end === null
              ? ""
              : `, ${whenOf({ start: current.start, end: current.end, timeZone: null }, clock)}`
          }`,
          ...(current.recurrence === "occurrence"
            ? ["Only this occurrence will be changed; the rest of the series stays."]
            : current.recurrence === "series"
              ? ["This will change every occurrence in the series."]
              : []),
        ]),
  ].map((line) => capText(line, 400));
};

/** One From the owner may switch a send card to; `id` names it in the switch. */
export type FromChoice = NonNullable<AvalonSendCard["fromChoices"]>[number];
export const choiceId = (connectionId: string, address: string) => `${connectionId} ${address}`;
const fromLine = (from: From) =>
  from.name === null ? from.address : `${from.name} <${from.address}>`;

/** The card: everything that goes, as it goes. */
export const sendCard = (input: {
  /** What outside text the turn had read when it drew the card, such as "text from Sentry". */
  readonly outside?: string;
  readonly service: string;
  /** The mail provider of a mail or calendar card; a call card names `service`. */
  readonly mail?: Pick<MailProvider, "mailService" | "calendarService">;
  readonly account: string | null;
  readonly tool: string;
  /** The tool's description as the owner accepted it; a call card shows its first sentence. */
  readonly toolDescription?: string | null;
  readonly prepared: Prepared;
  readonly choices?: ReadonlyArray<FromChoice>;
  /** The owner's zone for events with no named zone, and the company's locale. */
  readonly clock: TextClock;
}): { readonly question: string; readonly detail: string; readonly send: AvalonSendCard } => {
  const card = cardOf(input);
  const { prepared } = input;
  const plain = prepared._tag === "email" && prepared.attachments.some((one) => one.plain);
  // The question shows on every client, also beside the send details, so the marks go there.
  const mark = [
    ...(plain ? [" Your look couldn't be drawn, so the PDF is the plain page."] : []),
    ...(input.outside === undefined
      ? []
      : [` Drafted after reading ${capText(input.outside, 80)}, so check it before you confirm.`]),
  ].join("");
  if (mark === "") return card;
  return { ...card, question: `${capText(card.question, 240 - mark.length)}${mark}` };
};
const cardOf = (
  input: Omit<Parameters<typeof sendCard>[0], "outside">,
): { readonly question: string; readonly detail: string; readonly send: AvalonSendCard } => {
  const { prepared } = input;
  if (prepared._tag === "email") {
    const reply = prepared.threadId !== null;
    const from = prepared.from ?? null;
    const thread = prepared.thread ?? null;
    const quoted = prepared.quoted ?? null;
    return {
      question: `Send this ${reply ? "reply" : "email"} from ${input.mail?.mailService ?? input.service}?`,
      detail: capText(
        [
          ...(from === null ? [] : [`From: ${fromLine(from)}`]),
          ...(input.account === null ? [] : [`Account: ${input.account}`]),
          `To: ${prepared.to.join(", ")}`,
          ...(prepared.cc.length === 0 ? [] : [`Cc: ${prepared.cc.join(", ")}`]),
          `Subject: ${prepared.subject}`,
          ...prepared.attachments.map((one) => `Attached: ${one.name}`),
        ].join("\n"),
        2000,
      ),
      send: {
        service: input.mail?.mailService ?? input.service,
        action: reply ? "reply" : "email",
        from: from?.address ?? input.account,
        fromName: from?.name ?? null,
        account: input.account,
        ...(input.choices === undefined || input.choices.length < 2
          ? {}
          : { fromChoices: input.choices.slice(0, 30) }),
        ...(thread === null ? {} : { thread }),
        quoted,
        to: prepared.to,
        cc: prepared.cc,
        subject: prepared.subject,
        body: prepared.body,
        attachments: prepared.attachments.map((one) => ({
          name: one.name,
          label: one.label,
          bytes: one.bytes,
          sha256: one.sha256,
          ...(one.bankMissing === true ? { bankMissing: true as const } : {}),
        })),
        outcome: null,
      },
    };
  }
  if (prepared._tag === "eventDelete") {
    const service = input.mail?.calendarService ?? input.service;
    const subject = prepared.series ? "Delete this repeating series" : "Delete this event";
    const lines = [
      `Event: ${prepared.title}`,
      plainWhen({ ...prepared, timeZone: null }, input.clock),
      `Calendar account: ${input.account}`,
      ...(prepared.calendarName && oneLine(prepared.calendarName)
        ? [`Calendar: ${capText(oneLine(prepared.calendarName), 300)}`]
        : prepared.calendarId === "primary"
          ? []
          : [`Calendar: ${oneLine(prepared.calendarId).slice(0, 300)}`]),
      ...(prepared.occurrence
        ? ["Only this occurrence will be deleted; the rest of the series stays."]
        : prepared.series
          ? ["This will delete every occurrence in the series."]
          : []),
      ...(prepared.notifyGuests ? [`${service} will send the guests a cancellation.`] : []),
    ];
    const body = lines.join("\n");
    return {
      question: `${subject}?`,
      detail: capText(body, 2000),
      send: {
        service,
        action: "call",
        calendarDelete: true,
        from: input.account,
        account: input.account,
        to: [],
        cc: [],
        subject,
        body,
        attachments: [],
        outcome: null,
      },
    };
  }
  if (prepared._tag === "eventDecline") {
    const service = input.mail?.calendarService ?? input.service;
    const subject = prepared.series ? "Decline this repeating series" : "Decline this invitation";
    const lines = [
      `Event: ${prepared.title}`,
      plainWhen({ ...prepared, timeZone: null }, input.clock),
      ...(prepared.organizer === null ? [] : [`Organizer: ${prepared.organizer}`]),
      `Calendar account: ${input.account}`,
      ...(prepared.calendarName && oneLine(prepared.calendarName)
        ? [`Calendar: ${capText(oneLine(prepared.calendarName), 300)}`]
        : prepared.calendarId === "primary"
          ? []
          : [`Calendar: ${oneLine(prepared.calendarId).slice(0, 300)}`]),
      ...(prepared.occurrence
        ? ["Only this occurrence will be declined; the rest of the series stays."]
        : prepared.series
          ? ["This will decline every occurrence in the series."]
          : []),
      `${service} will email the organizer that you declined.`,
    ];
    const body = lines.join("\n");
    return {
      question: `${subject}?`,
      detail: capText(body, 2000),
      send: {
        service,
        action: "call",
        calendarDelete: true,
        from: input.account,
        account: input.account,
        to: [],
        cc: [],
        subject,
        body,
        attachments: [],
        outcome: null,
      },
    };
  }
  if (prepared._tag === "event") {
    const target = eventTarget(prepared, input.clock);
    const when = plainWhen(prepared, input.clock);
    const changing = prepared.current?.title ?? null;
    const own = input.account?.toLowerCase();
    const before = (prepared.guests?.before ?? []).flatMap(({ email }) =>
      email.toLowerCase() === own ? [] : [email],
    );
    const replaced = prepared.guests?.replaced === true;
    const listed = new Set(prepared.invitees.map((one) => one.toLowerCase()));
    const gone = replaced ? before.filter((one) => !listed.has(one.toLowerCase())) : [];
    const removes = gone.length === 0 ? [] : [`No longer invited: ${gone.join(", ")}`];
    const change = `Change ${changing === null ? "this event" : `“${capText(changing, 80)}”`}`;
    const body = [
      ...target,
      when,
      ...removes,
      ...(prepared.location === null ? [] : [`Where: ${prepared.location}`]),
      ...(prepared.notes === null ? [] : ["", prepared.notes]),
    ].join("\n");
    return {
      question:
        prepared.eventId === null
          ? prepared.invitees.length === 0
            ? "Add this event?"
            : "Add this event and send the invitations?"
          : gone.length === 0
            ? `${change} and tell the guests?`
            : `${change}, remove ${gone.length} ${gone.length === 1 ? "guest" : "guests"} and tell them?`,
      detail: capText([...target, `Event: ${prepared.title}`, when, ...removes].join("\n"), 2000),
      send: {
        service: input.mail?.calendarService ?? input.service,
        action: "event",
        from: input.account,
        account: input.account,
        to: replaced || prepared.invitees.length > 0 ? prepared.invitees : before,
        cc: [],
        subject: prepared.title,
        body,
        attachments: [],
        outcome: null,
      },
    };
  }
  const args = JSON.stringify(prepared.args, null, 2);
  const does = avalonClaimText(input.toolDescription ?? "");
  return {
    question: capText(`Run ${input.tool} on ${input.service}?`, 240),
    detail: capText(args, 2000),
    send: {
      service: input.service.slice(0, 80),
      action: "call",
      ...(does === "" ? {} : { does }),
      from: input.account,
      to: [],
      cc: [],
      subject: input.tool,
      body: args,
      attachments: [],
      outcome: null,
    },
  };
};

/** Base64 in 76-character lines, a run of whole lines at a time, the bytes never copied whole. */
function* base64Chunks(bytes: Uint8Array) {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at < buffer.byteLength; at += BASE64_RUN) {
    const encoded = buffer.subarray(at, at + BASE64_RUN).toString("base64");
    const lines: Array<string> = [];
    for (let line = 0; line < encoded.length; line += 76)
      lines.push(encoded.slice(line, line + 76));
    yield `${at === 0 ? "" : "\r\n"}${lines.join("\r\n")}`;
  }
}
const BASE64_RUN = 57 * 1024;
const base64Lines = (bytes: Uint8Array) => [...base64Chunks(bytes)].join("");
/**
 * A header value as RFC 2047 encoded words, each of whole characters and at most 68 long, one to
 * a folded line, so no header line grows past 78 however long the text.
 */
const encodedWords = (value: string) => {
  const words: Array<string> = [];
  let chunk = "";
  let bytes = 0;
  for (const char of value) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 42) {
      words.push(chunk);
      chunk = "";
      bytes = 0;
    }
    chunk += char;
    bytes += size;
  }
  if (chunk !== "") words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`).join("\r\n ");
};
/** Printable ASCII that fits one line after `name: ` goes as it is; anything else, encoded. */
const headerText = (name: string, value: string) =>
  /^[\x20-\x7e]*$/.test(value) && name.length + 2 + value.length <= 78
    ? value
    : encodedWords(value);
/** An address list, folded after each comma once it outgrows one line. */
const addressList = (name: string, addresses: ReadonlyArray<string>) => {
  const line = addresses.join(", ");
  return `${name}: ${name.length + 2 + line.length <= 78 ? line : addresses.join(",\r\n ")}`;
};
const fileName = (name: string) => name.replace(/["\\\r\n]/g, "_");
/** A From line: the name as typed when it fits, else encoded; the address folded when long. */
const fromHeader = (from: From) => {
  const name = (from.name ?? "").replace(/["\\\r\n]/g, "").trim();
  if (name === "") return from.address;
  const quoted = `"${name}"`;
  const shown =
    /^[\x20-\x7e]*$/.test(name) && "From: ".length + quoted.length <= 78
      ? quoted
      : encodedWords(name);
  const lines = shown.split("\r\n");
  const last = (lines.length === 1 ? "From: ".length : 0) + lines.at(-1)!.length;
  return `${shown}${last + from.address.length + 3 <= 78 ? " " : "\r\n "}<${from.address}>`;
};
/** What goes as the text: the body, then the quoted message under it. */
const sentText = (prepared: Extract<Prepared, { _tag: "email" }>) =>
  prepared.quoted == null ? prepared.body : `${prepared.body}\n\n${prepared.quoted}`;

type FileBytes = { readonly attachment: Attachment; readonly bytes: Uint8Array };
/** The whole RFC 822 message, plain text then each file in one multipart, a piece at a time. */
function* mimeChunks(
  prepared: Extract<Prepared, { _tag: "email" }>,
  files: ReadonlyArray<FileBytes>,
) {
  const boundary = `avalon_${NodeCrypto.randomBytes(12).toString("hex")}`;
  yield [
    ...(prepared.from == null ? [] : [`From: ${fromHeader(prepared.from)}`]),
    addressList("To", prepared.to),
    ...(prepared.cc.length === 0 ? [] : [addressList("Cc", prepared.cc)]),
    `Subject: ${headerText("Subject", prepared.subject)}`,
    ...(prepared.inReplyTo === null ? [] : [`In-Reply-To: ${prepared.inReplyTo}`]),
    ...(prepared.references === null ? [] : [`References: ${prepared.references}`]),
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    `${base64Lines(new TextEncoder().encode(sentText(prepared)))}\r\n`,
  ].join("\r\n");
  for (const { attachment, bytes } of files) {
    yield [
      `--${boundary}`,
      `Content-Type: ${attachment.mimeType}; name="${fileName(attachment.name)}"`,
      `Content-Disposition: attachment; filename="${fileName(attachment.name)}"`,
      "Content-Transfer-Encoding: base64",
      "",
      "",
    ].join("\r\n");
    yield* base64Chunks(bytes);
    yield "\r\n";
  }
  yield `--${boundary}--\r\n`;
}
const mime = (prepared: Extract<Prepared, { _tag: "email" }>, files: ReadonlyArray<FileBytes>) =>
  [...mimeChunks(prepared, files)].join("");

/** Each file's bytes, refused unless they are exactly the version the card named. */
const filesOf = Effect.fn("AvalonSending.files")(function* (
  attachments: ReadonlyArray<Attachment>,
  maxBytes: number,
  fileBytes: FileBytesOf | undefined,
) {
  return yield* Effect.forEach(attachments, (attachment) =>
    Effect.gen(function* () {
      const stored =
        attachment.fileId === undefined
          ? yield* readStoredFile(attachment.attachmentId, maxBytes).pipe(
              Effect.orElseSucceed(() => ({ error: "the file can't be read" }) as const),
            )
          : fileBytes === undefined
            ? { error: "Files can't be read here" }
            : yield* fileBytes(attachment.fileId, maxBytes);
      if ("error" in stored) return yield* refused(`${attachment.name}: ${stored.error}.`);
      const sha256 = sha256Hex(stored.bytes);
      if (sha256 !== attachment.sha256)
        return yield* refused(`${attachment.name} is not the file the card showed.`);
      return { attachment, bytes: stored.bytes };
    }),
  );
});

/** A mail as the provider takes it. Built only when the provider reads it. */
const outgoingMail = (
  prepared: Extract<Prepared, { _tag: "email" }>,
  files: ReadonlyArray<FileBytes>,
): OutgoingMail => {
  let bare: string | undefined;
  return {
    // Never kept: a large mail goes piece by piece, so its whole text is never held.
    get raw() {
      return mime(prepared, files);
    },
    chunks: function* () {
      for (const chunk of mimeChunks(prepared, files)) yield Buffer.from(chunk);
    },
    size: outgoingSize(prepared),
    threadId: prepared.threadId,
    apart: {
      get bare() {
        return (bare ??= mime(prepared, []));
      },
      files: files.map(({ attachment, bytes }) => ({
        name: attachment.name,
        mimeType: attachment.mimeType,
        bytes,
      })),
    },
  };
};

/**
 * Sends exactly what was prepared, once, through the account's provider. `handOff` wraps the
 * request as it leaves, after every file is read and checked: the caller's last check runs there.
 */
export const sendMail = Effect.fn("AvalonSending.sendMail")(function* (
  provider: MailProvider,
  http: HttpClient.HttpClient,
  token: string,
  prepared: Exclude<Prepared, { _tag: "call" }>,
  mailbox: Mailbox,
  handOff: <A, E>(
    request: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | AvalonChatError | SqlError.SqlError>,
  fileBytes?: FileBytesOf,
) {
  if (prepared._tag === "event") {
    // Older stored approvals may predate offset normalization. Check before hand-off.
    const times = yield* calendarTimes(prepared, "person");
    const guarded = prepared.eventId !== null && savesGuests(prepared) && prepared.revision != null;
    return yield* handOff(provider.saveEvent(http, token, { ...prepared, ...times })).pipe(
      Effect.catchIf(
        (error) =>
          guarded &&
          isGatewayError(error) &&
          (answeredWith(error, 412) || answeredWith(error, 409)),
        () =>
          Effect.fail(
            new AvalonChatError({
              reason: "invalid_state",
              message:
                "This event changed after the card was made, so nothing was changed. Ask for a new card if it should still be updated.",
            }),
          ),
      ),
    );
  }
  if (prepared._tag === "eventDelete") {
    const event = yield* provider.calendarEvent(
      http,
      token,
      mailbox,
      prepared.calendarId,
      prepared.eventId,
    );
    const { target } = yield* deleteTarget(event, prepared.eventId, mailbox);
    if (
      target.revision !== prepared.revision ||
      Boolean(target.series) !== Boolean(prepared.series)
    )
      return yield* refused(
        "This event changed after the card was made, so nothing was deleted. Ask for a new card if it should still go.",
      );
    return yield* handOff(provider.deleteEvent(http, token, prepared));
  }
  if (prepared._tag === "eventDecline") {
    if (mailbox.account === null)
      return yield* refused(
        "Avalon Flow doesn't know which account this calendar is signed in as, so nothing was declined. Signing in to it again in Settings › Connections fixes this.",
      );
    const event = yield* provider.calendarEvent(
      http,
      token,
      mailbox,
      prepared.calendarId,
      prepared.eventId,
    );
    const target = yield* declineTarget(event, prepared.eventId, mailbox);
    if (
      target.revision !== prepared.revision ||
      Boolean(target.series) !== Boolean(prepared.series)
    )
      return yield* refused(
        "This event changed after the card was made, so nothing was declined. Ask for a new card if it should still go.",
      );
    return yield* handOff(
      provider.declineEvent(http, token, {
        calendarId: prepared.calendarId,
        eventId: prepared.eventId,
        revision: prepared.revision,
        account: mailbox.account,
        guests: target.guests,
      }),
    );
  }
  const badAddress =
    addressError(prepared.to, "to", isMimeAddress) ??
    addressError(prepared.cc, "cc", isMimeAddress) ??
    (prepared.from == null
      ? undefined
      : addressError([prepared.from.address], "from", isMimeAddress));
  if (badAddress !== undefined) return yield* badAddress;
  const tooBig = oversize(provider, prepared);
  if (tooBig !== undefined) return yield* tooBigError(tooBig);
  const files = yield* filesOf(prepared.attachments, provider.attachmentBytes, fileBytes);
  return yield* handOff(provider.sendMessage(http, token, outgoingMail(prepared, files)));
});

/** The note a send from a person's own mailbox leaves on its record: no subject, no address. */
export const OWN_MAIL_TOUCH = "Mail sent";
/**
 * Logs a sent mail on every kind whose definition takes one (`takes.sent_mail`), against whoever
 * its addresses belong to, as the person who sent it and only on what they can open.
 */
export const sentToClient = Effect.fn("AvalonSending.sentToClient")(function* (sent: {
  readonly orgId: AvalonOrgId;
  readonly askId: string;
  /** The turn that wrote it. */
  readonly wakeupId: string;
  readonly personId: string;
  readonly to: ReadonlyArray<string>;
  readonly subject: string;
  readonly now: number;
  /** It went from this person's own mailbox. */
  readonly own?: string;
}) {
  const { orgId } = sent;
  const addresses = new Set(sent.to.map((one) => one.trim().toLowerCase()).filter(Boolean));
  if (addresses.size === 0) return;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const kinds = Object.values(company.c.kinds);
  const logs = kinds.flatMap((kind) => {
    const slots = kind.d.takes?.sent_mail;
    return slots === undefined || company.paused.has(kind.space) ? [] : [{ kind, slots }];
  });
  if (logs.length === 0) return;
  const who = yield* whoFor(orgId, sent.own ?? sent.personId);

  const holders = new Map<string, { readonly cKind: CKind; readonly row: RawRow }>();
  for (const cKind of kinds) {
    const fields = Object.values(cKind.fields).filter((field) => field.d.as === "email");
    if (fields.length === 0) continue;
    for (const address of addresses)
      for (const row of yield* everyRow(orgId, who, { kind: cKind.name, search: address }))
        if (
          fields.some((field) =>
            [row.cells[field.name]]
              .flat()
              .some((one) => typeof one === "string" && one.trim().toLowerCase() === address),
          )
        )
          holders.set(row.id, { cKind, row });
  }
  if (holders.size === 0) return;

  const at = timeIn(sent.now, yield* ownerZone(orgId)).slice(0, 16);
  const outside = yield* outsideStamp(sent);
  for (const { kind, slots } of logs) {
    const linkTo = (slot: string | undefined) => {
      const ty = slot === undefined ? undefined : kind.fields[slot]?.ty;
      return ty?.t === "link" ? ty.to : undefined;
    };
    const about = new Map<string, string | undefined>();
    for (const { cKind, row } of holders.values()) {
      if (cKind.name === linkTo(slots.about)) about.set(row.id, about.get(row.id));
      for (const field of Object.values(cKind.fields)) {
        const parent = row.cells[field.name];
        if (field.ty.t !== "link" || field.ty.to !== linkTo(slots.about)) continue;
        if (typeof parent === "string")
          about.set(parent, cKind.name === linkTo(slots.contact) ? row.id : undefined);
      }
    }
    const when = slots.at === undefined ? undefined : kind.fields[slots.at]?.ty;
    for (const [id, contact] of about) {
      const given = [
        [slots.about, id],
        [slots.contact, contact],
        [slots.how, slots.how_is],
        [slots.at, when?.t === "date" && when.time ? at : at.slice(0, 10)],
        [slots.what, sent.own === undefined ? capText(sent.subject, 300) : OWN_MAIL_TOUCH],
      ].filter((one): one is [string, string] => one[0] !== undefined && one[1] !== undefined);
      const done = yield* store.act(orgId, who, {
        requestId: `mail-touch:${sent.askId}:${kind.name}:${id}`,
        via: "mail",
        ...(outside === undefined ? {} : { outside }),
        commands: [{ do: "add", kind: kind.name, with: Object.fromEntries(given) }],
      });
      if (!("ok" in done))
        yield* Effect.logWarning("Avalon couldn't log a sent mail", {
          orgId,
          askId: sent.askId,
          why: "no" in done ? done.no : "It is already logged.",
        });
    }
  }
});

/**
 * A mail carrying an attached Space record went out on a person's Confirm: runs any `on: sent`
 * move declared by that record's Space definition while the record is still at the card's rev.
 */
export const markSent = Effect.fn("AvalonSending.markSent")(function* (sent: {
  readonly orgId: AvalonOrgId;
  readonly personId: string;
  readonly wakeupId: string;
  readonly attachments: ReadonlyArray<Attachment>;
}) {
  const pinned = new Map<string, number | undefined>();
  for (const one of sent.attachments)
    if (one.entryRecordId !== null) pinned.set(one.entryRecordId, one.entryRev);
  if (pinned.size === 0) return;
  const store = yield* spaceStore();
  const company = yield* store.company(sent.orgId);
  const actor = yield* whoFor(sent.orgId, sent.personId);
  for (const [recordId, expectedRev] of pinned) {
    const rec = yield* resolveRecordForViewer(sent.orgId, actor, recordId, company);
    if (rec === undefined || company.paused.has(rec.space)) continue;
    if (expectedRev !== undefined && rec.row.rev !== expectedRev) continue;
    const moves = movesForEvent(rec.cKind, rec.row.stage, "sent");
    if (moves.length === 0) continue;
    yield* store.act(sent.orgId, actor, {
      requestId: `mail-sent:${sent.wakeupId}:${rec.id}:${rec.row.rev}`,
      via: "mail",
      commands: [{ do: "move", id: rec.id, rev: rec.row.rev, by: moves[0]! }],
    });
  }
});

const decodeSentPayload = Schema.decodeUnknownOption(PreparedJson);
/** Recent sends a lookup reads through; older mail is the mailbox's to search. */
const SENT_SCAN = 200;
const decodeSentResult = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      messageId: Schema.optional(Schema.NullOr(Schema.String)),
      threadId: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
);

/** One mail Avalon sent on someone's Confirm, as an agent reads it afterwards. */
export const SentMailView = Schema.Struct({
  at: Schema.String,
  /** The connection it went through, and the signed-in account. */
  connection: Schema.String,
  account: Schema.String,
  from: Schema.String,
  to: Schema.Array(Schema.String),
  cc: Schema.Array(Schema.String),
  subject: Schema.String,
  /** The provider's thread: mail_reply with it from the same connection answers in it. */
  threadId: Schema.NullOr(Schema.String),
  reply: Schema.Boolean,
  documents: Schema.Array(Schema.String),
  confirmedBy: Schema.NullOr(Schema.String),
  draftedBy: Schema.NullOr(Schema.String),
});
export type SentMail = typeof SentMailView.Type;

/**
 * Mail that went out on a Confirm, newest first: all of it, or only mail carrying one of
 * `recordIds` (an invoice, quote or receipt) or sent or copied to one of `addresses`. Never mail
 * from a person's own mailbox: the company keeps only its bare touch (`sentToClient`).
 */
export const sentMail = Effect.fn("AvalonSending.sentMail")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly recordIds?: ReadonlyArray<string> | undefined;
  readonly addresses?: ReadonlyArray<string> | undefined;
  readonly omitLists?: ReadonlyArray<string>;
  readonly limit?: number | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const ids = new Set(input.recordIds ?? []);
  const addresses = new Set((input.addresses ?? []).map((one) => one.trim().toLowerCase()));
  const filtered = input.recordIds !== undefined || input.addresses !== undefined;
  if (filtered && ids.size === 0 && addresses.size === 0) return [];
  const rows = yield* sql<{
    payload: string;
    result: string | null;
    doneAt: number;
    entryRecordId: string | null;
    connectionId: string;
    label: string;
    accountLabel: string | null;
    confirmedBy: string | null;
    draftedBy: string | null;
  }>`SELECT k.payload_json AS payload, k.result_json AS result, k.done_at AS "doneAt",
      k.entry_record_id AS "entryRecordId",
      k.connection_id AS "connectionId", c.label, c.account_label AS "accountLabel",
      p.display_name AS "confirmedBy", a.display_name AS "draftedBy"
    FROM avalon_connection_asks k
    JOIN avalon_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
    LEFT JOIN avalon_people p ON p.org_id = k.org_id AND p.person_id = k.decided_by
    LEFT JOIN avalon_agents a ON a.org_id = k.org_id AND a.agent_id = k.agent_id
    WHERE k.org_id = ${input.orgId} AND k.state = 'sent' AND k.done_at IS NOT NULL
      AND c.person_id IS NULL
      AND k.tool_name IN ${sql.in([MAIL_TOOL.send, MAIL_TOOL.reply])}
    ORDER BY k.done_at DESC, k.rowid DESC
    LIMIT ${SENT_SCAN}`;
  const omitted = new Set(input.omitLists ?? []);
  const sent: Array<SentMail> = [];
  for (const row of rows) {
    const prepared = Option.getOrUndefined(
      Option.map(decodeSentPayload(row.payload), (one) => confirmedOf(one, row.payload)),
    );
    if (prepared?._tag !== "email") continue;
    // What the mail was about, under the ids those records have now.
    const about =
      omitted.size === 0 && ids.size === 0
        ? []
        : yield* currentNames(
            input.orgId,
            [
              row.entryRecordId,
              ...prepared.attachments.flatMap((one) => [one.recordId, one.entryRecordId]),
            ].filter((id) => id !== null),
          );
    if (about.some((id) => isSpaceRecordId(id) && omitted.has(kindOfId(id)))) continue;
    const matches =
      !filtered ||
      about.some((id) => ids.has(id)) ||
      [...prepared.to, ...prepared.cc].some((address) => addresses.has(address.toLowerCase()));
    if (!matches) continue;
    const result =
      row.result === null ? undefined : Option.getOrUndefined(decodeSentResult(row.result));
    const account = row.accountLabel ?? row.label;
    sent.push({
      at: DateTime.formatIso(DateTime.makeUnsafe(row.doneAt)),
      connection: row.connectionId,
      account,
      from: prepared.from?.address ?? account,
      to: prepared.to,
      cc: prepared.cc,
      subject: prepared.subject,
      threadId: result?.threadId ?? prepared.threadId,
      reply: prepared.threadId !== null,
      // The card's label without its amount: "Invoice INV/26-27/004 (INV-26-27-004.pdf)".
      documents: prepared.attachments.map((one) =>
        one.label === null ? one.name : `${one.label.split(" · ")[0]} (${one.name})`,
      ),
      confirmedBy: row.confirmedBy,
      draftedBy: row.draftedBy,
    });
    if (sent.length >= Math.max(1, Math.min(input.limit ?? 10, 50))) break;
  }
  return sent;
});
