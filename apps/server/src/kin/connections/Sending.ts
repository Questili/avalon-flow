import { sha256Hex } from "../shortHash.ts";
// oxlint-disable effecttsgo/node-builtin-import -- a stored file's hash, and a MIME boundary.
import * as NodeCrypto from "node:crypto";

import {
  type KinChatError,
  KinDocFile,
  KinFileId,
  type KinMailAddress,
  type KinOrgId,
  KinPersonId,
  type KinSendCard,
  formatKinWhen,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { kinClaimText } from "@t3tools/shared/kinShownText";
import { capText, oneLine } from "../text.ts";
import { chatReaders, keysIn, numbersIn } from "../chat/messageLinks.ts";
import { readStoredFile } from "../gendocs/brand.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import * as KinShell from "../shell/KinShell.ts";
import { registerSectionColumns, sectionOfRegister } from "../shell/sections.ts";
import { readProfile, type TextClock } from "../work/companyProfile.ts";
import type { KinRecords } from "../work/KinRecords.ts";
import { clientContacts } from "../work/billingContact.ts";
import { billedParty, billingClientFromProject } from "../work/billTo.ts";
import { formatMoney } from "../work/money.ts";
import { listDef, stateLabel } from "../work/registers.ts";
import { seenBy } from "../work/teamView.ts";
import { logTouch } from "../work/touches.ts";
import { KinGatewayError } from "./McpGateway.ts";
import { calendarTimes } from "./calendarTimes.ts";
import { agendaZone } from "./MailTools.ts";
import {
  hasOtherInvitees,
  isPrimaryAccount,
  MAIL_TOOL,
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
  /** A file in Files: its bytes come through Files at the send, never by `attachmentId`. */
  fileId: Schema.optionalKey(Schema.String),
});
export type Attachment = typeof Attachment.Type;
/** A file in Files as the mail carries it, by id (`MailFiles` in `files/mailFiles.ts`). */
export type FileOf = (
  id: string,
) => Effect.Effect<Attachment, KinChatError | KinGatewayError | SqlError.SqlError>;
/** A Files attachment's bytes for the send, read only up to `cap`, else what stopped them. */
export type FileBytesOf = (
  fileId: string,
  cap: number,
) => Effect.Effect<{ readonly bytes: Uint8Array } | { readonly error: string }>;
const isFileId = Schema.is(KinFileId);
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
    /** Checked event revision for conditional solo updates (`If-Match`). */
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

const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(KinDocFile));
const refused = (message: string) => new KinGatewayError({ reason: "protocol", message });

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

const docLabels: Readonly<Record<string, string>> = {
  invoices: "Invoice",
  quotes: "Quote",
  receipts: "Receipt",
  credit_notes: "Credit note",
};

/**
 * One of Kin's files by key: a doc, or an entry's latest made document. Read from the stored
 * version, with what the card says of it: "Invoice INV/26-27/004 · ₹1,18,000.00".
 */
export const attachmentOf = Effect.fn("KinSending.attachment")(function* (
  orgId: KinOrgId,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [foundDoc] = yield* sql<{ recordId: string }>`SELECT record_id AS "recordId"
    FROM kin_docs WHERE org_id = ${orgId} AND key = ${key} ORDER BY record_id LIMIT 1`;
  const found =
    foundDoc !== undefined
      ? { recordId: foundDoc.recordId, registerId: "docs" }
      : (yield* sql<{ recordId: string; registerId: string }>`SELECT record_id AS
          "recordId", register_id AS "registerId" FROM kin_records
        WHERE org_id = ${orgId} AND key = ${key} ORDER BY record_id LIMIT 1`)[0];
  if (found === undefined)
    return yield* refused(`Avalon Flow has no file or entry ${key.slice(0, 40)}.`);
  const docId =
    found.registerId === "docs"
      ? found.recordId
      : (yield* sql<{ docId: string }>`SELECT v.record_id AS "docId" FROM kin_doc_jobs j
            JOIN kin_doc_versions v ON v.org_id = j.org_id AND v.worker_id = j.worker_id
            WHERE j.org_id = ${orgId} AND j.entry_record_id = ${found.recordId}
              AND v.body_kind = 'file'
            ORDER BY v.created_at DESC, v.version DESC LIMIT 1`)[0]?.docId;
  if (docId === undefined)
    return yield* refused(`${key.slice(0, 40)} has no made document yet; make it first.`);
  const [version] = yield* sql<{
    key: string;
    version: number;
    fileJson: string | null;
    entryId: string | null;
  }>`SELECT d.key, v.version, v.file_json AS "fileJson",
      (SELECT j.entry_record_id FROM kin_doc_jobs j
        WHERE j.org_id = v.org_id AND j.worker_id = v.worker_id) AS "entryId"
    FROM kin_doc_versions v JOIN kin_docs d ON d.org_id = v.org_id AND d.record_id = v.record_id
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
  const [entry] =
    version.entryId === null
      ? []
      : yield* sql<{
          registerId: string;
          amountMinor: number | null;
          currency: string | null;
          rev: number;
        }>`SELECT register_id AS "registerId", amount_minor AS "amountMinor", currency, rev
          FROM kin_records WHERE org_id = ${orgId} AND record_id = ${version.entryId}`;
  const noun = entry === undefined ? undefined : docLabels[entry.registerId];
  const label =
    noun === undefined
      ? null
      : [
          `${noun}${file.number === null ? "" : ` ${file.number}`}${file.draft ? " (draft)" : ""}`,
          entry?.amountMinor == null || entry.currency === null
            ? undefined
            : formatMoney({ minor: entry.amountMinor, currency: entry.currency }),
        ]
          .filter((part) => part !== undefined)
          .join(" · ");
  const bank = entry?.registerId === "invoices" ? (yield* readProfile(orgId)).bank : undefined;
  return {
    key: version.key,
    recordId: docId,
    version: version.version,
    attachmentId: file.attachmentId,
    sha256: file.sha256,
    name: file.name,
    mimeType: file.mimeType,
    bytes: file.bytes,
    label,
    entryRecordId: version.entryId,
    ...(entry === undefined ? {} : { entryRev: entry.rev }),
    ...(bank !== undefined && bank.accountNumber === null && bank.upi === null
      ? { bankMissing: true as const }
      : {}),
  } satisfies Attachment;
});

const attachmentsOf = Effect.fn("KinSending.attachments")(function* (
  orgId: KinOrgId,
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
/** The MIME message's size as Kin builds it, files included, and the same with no files. */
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
  new KinGatewayError({ reason: "protocol", message, status: 413 });
/** Whether a failure is a mail too big for its provider: ours before it left, or the provider's 413. */
const isGatewayError = Schema.is(KinGatewayError);
export const isTooBig = (error: unknown) => isGatewayError(error) && error.status === 413;

const MONEY_LINKED = new Set(["invoices", "quotes"]);

const reachesEntryClient = Effect.fn("KinSending.reachesEntryClient")(function* (
  orgId: KinOrgId,
  entry: { readonly recordId: string; readonly registerId: string },
  recipients: ReadonlyArray<string>,
) {
  if (!MONEY_LINKED.has(entry.registerId)) return true;
  const addresses = [
    ...new Set(recipients.map((one) => one.trim().toLowerCase()).filter((one) => one !== "")),
  ];
  if (addresses.length === 0) return false;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    clientId: string | null;
    registerId: string;
    fieldsJson: string;
    clientEmail: string | null;
  }>`SELECT ${billingClientFromProject(sql, sql`p.party_id`)} AS "clientId",
      r.register_id AS "registerId", r.fields_json AS "fieldsJson",
      NULLIF(trim(COALESCE(json_extract(cl.fields_json, '$.email'), '')), '') AS "clientEmail"
    FROM kin_records r
    LEFT JOIN kin_records p ON p.org_id = r.org_id AND p.record_id = r.project_id
    LEFT JOIN kin_records cl ON cl.org_id = r.org_id
      AND cl.record_id = ${billingClientFromProject(sql, sql`p.party_id`)}
      AND cl.register_id = 'clients'
    WHERE r.org_id = ${orgId} AND r.record_id = ${entry.recordId}`;
  if (row === undefined) return false;
  if (row.clientId !== null) {
    if (row.clientEmail !== null && addresses.includes(row.clientEmail.toLowerCase())) return true;
    const found = yield* sql<{ ok: number }>`SELECT 1 AS ok
      FROM kin_records c
      WHERE c.org_id = ${orgId} AND c.register_id = 'contacts' AND c.party_id = ${row.clientId}
        AND c.state NOT IN ('done', 'dropped')
        AND (lower(trim(json_extract(c.fields_json, '$.email'))) IN ${sql.in(addresses)}
          OR (json_type(c.fields_json, '$.emails') = 'array'
            AND EXISTS (SELECT 1 FROM json_each(c.fields_json, '$.emails') e
              WHERE lower(trim(e.value)) IN ${sql.in(addresses)})))
      LIMIT 1`;
    return found.length > 0;
  }
  const email = billedParty(row, undefined)?.email?.trim().toLowerCase();
  return email !== undefined && addresses.includes(email);
});

/**
 * The entry a mail with no document of its own is about, among entries everyone in the chat may
 * see: agent words (excluding reply subjects) → reply's thread → waking human words (`work` only)
 * → same-chat pulse (sole fact for invoices/quotes); invoices/quotes must reach the client.
 */
export const namedEntry = Effect.fn("KinSending.namedEntry")(function* (
  turn: { readonly orgId: KinOrgId; readonly wakeupId: string; readonly chatId: string },
  input: {
    readonly connectionId?: string | undefined;
    readonly threadId?: string | null | undefined;
    readonly words: ReadonlyArray<string>;
    readonly recipients: ReadonlyArray<string>;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  let cachedViewer: Effect.Success<ReturnType<typeof chatReaders>> | undefined;
  const viewerOf = Effect.fnUntraced(function* () {
    return (cachedViewer ??= yield* chatReaders(turn.orgId, turn.chatId));
  });
  const keep = Effect.fnUntraced(function* (entry: {
    readonly recordId: string;
    readonly registerId: string;
  }) {
    return (yield* reachesEntryClient(turn.orgId, entry, input.recipients)) ? entry.recordId : null;
  });

  const wordKeys = [...new Set(input.words.flatMap(keysIn))];
  const wordNumbers = [...new Set(input.words.flatMap(numbersIn).map((one) => one.toLowerCase()))];
  if (wordKeys.length > 0 || wordNumbers.length > 0) {
    const viewer = yield* viewerOf();
    const matched = yield* sql<{ recordId: string; registerId: string }>`SELECT
        r.record_id AS "recordId", r.register_id AS "registerId"
      FROM kin_records r
      WHERE r.org_id = ${turn.orgId}
        AND r.register_id IN ('work', 'invoices', 'quotes')
        AND r.state NOT IN ('done', 'dropped')
        AND (
          ${wordKeys.length > 0 ? sql`r.key IN ${sql.in(wordKeys)}` : sql`0`}
          OR ${
            wordNumbers.length > 0
              ? sql`(r.register_id IN ('invoices', 'quotes')
                  AND json_type(r.fields_json, '$.number') = 'text'
                  AND lower(trim(json_extract(r.fields_json, '$.number'))) IN ${sql.in(wordNumbers)})`
              : sql`0`
          }
        )
        AND ${seenBy(sql, viewer)}
      ORDER BY r.record_id LIMIT 2`;
    if (matched.length === 1) return yield* keep(matched[0]!);
    if (matched.length > 1) return null;
  }

  if (input.threadId != null && input.connectionId !== undefined) {
    const viewer = yield* viewerOf();
    const linked = yield* sql<{ recordId: string; registerId: string }>`
      WITH thread_entries AS (
        SELECT COALESCE(
          k.entry_record_id,
          (SELECT json_extract(f.value, '$.entryRecordId')
            FROM json_each(k.payload_json, '$.attachments') f
            WHERE json_extract(f.value, '$.entryRecordId') IS NOT NULL
            LIMIT 1)
        ) AS "recordId"
        FROM kin_connection_asks k
        WHERE k.org_id = ${turn.orgId} AND k.connection_id = ${input.connectionId}
          AND k.state = 'sent' AND k.done_at IS NOT NULL
          AND k.tool_name IN ${sql.in([MAIL_TOOL.send, MAIL_TOOL.reply])}
          AND ((json_valid(k.result_json) AND json_extract(k.result_json, '$.threadId') = ${input.threadId})
            OR json_extract(k.payload_json, '$.threadId') = ${input.threadId})
      )
      SELECT DISTINCT r.record_id AS "recordId", r.register_id AS "registerId"
      FROM thread_entries t
      JOIN kin_records r ON r.org_id = ${turn.orgId} AND r.record_id = t."recordId"
      WHERE t."recordId" IS NOT NULL AND ${seenBy(sql, viewer)}
      ORDER BY r.record_id LIMIT 2`;
    if (linked.length === 1) return yield* keep(linked[0]!);
    if (linked.length > 1) return null;
  }

  // Waking human messages link `work` tasks only (never invoices or quotes).
  const asked = yield* sql<{ body: string }>`SELECT m.body FROM kin_events e
    JOIN kin_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'chat.message'
      AND m.chat_id = ${turn.chatId} AND m.author_kind = 'human' AND m.status = 'posted'
    ORDER BY m.seq`;
  const askedKeys = [...new Set(asked.flatMap((one) => keysIn(one.body)))];
  if (askedKeys.length > 0) {
    const viewer = yield* viewerOf();
    const tasks = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId"
      FROM kin_records r
      WHERE r.org_id = ${turn.orgId} AND r.register_id = 'work'
        AND r.key IN ${sql.in(askedKeys)}
        AND r.state NOT IN ('done', 'dropped') AND ${seenBy(sql, viewer)}
      ORDER BY r.record_id LIMIT 2`;
    return tasks.length === 1 ? tasks[0]!.recordId : null;
  }

  if (wordKeys.length > 0 || wordNumbers.length > 0) return null;
  const pulseFacts = yield* sql<{ factKey: string; recordId: string | null }>`SELECT
      k.value AS "factKey", f.subject_record_id AS "recordId"
    FROM kin_events e, json_each(e.json, '$.factKeys') k
    LEFT JOIN kin_pulse_facts f ON f.org_id = e.org_id AND f.fact_key = k.value
    WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'pulse'
      AND json_extract(e.json, '$.chatId') = ${turn.chatId}
    ORDER BY f.subject_record_id`;
  const woken = [
    ...new Set(pulseFacts.flatMap((row) => (row.recordId === null ? [] : [row.recordId]))),
  ];
  if (woken.length === 0) return null;
  const soleFact = pulseFacts.length === 1;
  const viewer = yield* viewerOf();
  const entries = yield* sql<{ recordId: string; registerId: string }>`SELECT
      r.record_id AS "recordId", r.register_id AS "registerId"
    FROM kin_records r
    WHERE r.org_id = ${turn.orgId}
      AND r.register_id IN ${sql.in(soleFact ? ["work", "invoices", "quotes"] : ["work"])}
      AND r.record_id IN ${sql.in(woken)}
      AND r.state NOT IN ('done', 'dropped') AND ${seenBy(sql, viewer)}
    ORDER BY r.record_id LIMIT 2`;
  return entries.length === 1 ? yield* keep(entries[0]!) : null;
});

/** Whether every attached file is still the version the card showed. */
export const attachmentsCurrent = Effect.fn("KinSending.current")(function* (
  orgId: KinOrgId,
  prepared: Prepared,
) {
  if (prepared._tag !== "email") return true;
  for (const shown of prepared.attachments) {
    // Read through Files, for whoever confirms (`mailFilesBlocked`).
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

export const subjectOff = Effect.fn("KinSending.subjectOff")(function* (
  orgId: KinOrgId,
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
  const sql = yield* SqlClient.SqlClient;
  const entries = yield* sql<Parameters<typeof sectionOfRegister>[0]>`SELECT DISTINCT
    ${registerSectionColumns(sql)} FROM kin_records r
    LEFT JOIN kin_registers g ON g.org_id = r.org_id AND g.register_id = r.register_id
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(ids)} ORDER BY id`;
  const shell = yield* KinShell.get(orgId);
  for (const entry of entries) {
    const section = sectionOfRegister(entry);
    if (section !== null && !KinShell.sectionOn(shell, section))
      return `${KinShell.sectionName(shell, section)} is turned off for this company, so this wasn't sent. Turn it on in Settings › Sections and confirm again.`;
  }
  return null;
});

/**
 * Why the mail may not go any more because a file it carries, or that file's entry, was closed
 * since its card: a void invoice, quote or receipt, an archived doc, a dropped entry of any list.
 * `null` when none is. Done (paid, accepted, filed) still goes: a copy of a paid invoice is fair.
 */
export const subjectClosed = Effect.fn("KinSending.subjectClosed")(function* (
  orgId: KinOrgId,
  prepared: Prepared,
) {
  const ids = new Set(
    (prepared._tag === "email"
      ? prepared.attachments.flatMap((one) => [one.recordId, one.entryRecordId])
      : []
    ).filter((id) => id !== null),
  );
  if (ids.size === 0) return null;
  const sql = yield* SqlClient.SqlClient;
  const [closed] = yield* sql<{ key: string; registerId: string; state: string }>`SELECT key,
      registerId, state FROM (
      SELECT key, register_id AS registerId, state, 0 AS is_doc, record_id FROM kin_records
      WHERE org_id = ${orgId} AND record_id IN ${sql.in([...ids])} AND state = 'dropped'
      UNION ALL
      SELECT key, 'docs' AS registerId, state, 1 AS is_doc, record_id FROM kin_docs
      WHERE org_id = ${orgId} AND record_id IN ${sql.in([...ids])} AND state = 'dropped'
    )
    ORDER BY is_doc, record_id LIMIT 1`;
  if (closed === undefined) return null;
  const def = yield* listDef(orgId, closed.registerId);
  const noun = def?.noun ?? "entry";
  const state = def === undefined ? "closed" : stateLabel(def, closed.state).toLowerCase();
  return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} ${closed.key} is ${state} now, so nothing was sent.`;
});

/** One of the account's addresses, with its From name; the default when `wanted` is null. */
export const fromOf = (
  account: string | null,
  sendAs: ReadonlyArray<KinMailAddress>,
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
 * Who a new mail carrying invoices or receipts goes to when it names nobody: the name an invoice
 * bills by, with its email; else its client's billing contact, else that client's first contact
 * with an email. Also the line that says which. `null` when it carries none.
 */
const billedTo = Effect.fn("KinSending.billedTo")(function* (
  orgId: KinOrgId,
  keys: ReadonlyArray<string>,
  fileOf: FileOf | undefined,
) {
  const entries = (yield* attachmentsOf(orgId, keys, fileOf)).flatMap((one) =>
    one.entryRecordId === null ? [] : [one.entryRecordId],
  );
  if (entries.length === 0) return null;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    partyId: string | null;
    client: string | null;
    registerId: string;
    fieldsJson: string | null;
  }>`
    SELECT DISTINCT c.record_id AS "partyId", c.title AS client, r.register_id AS "registerId",
      CASE WHEN c.record_id IS NULL AND r.register_id = 'invoices' THEN r.fields_json END
        AS "fieldsJson"
    FROM kin_records r
    LEFT JOIN kin_records p ON p.org_id = r.org_id AND p.record_id = r.project_id
    LEFT JOIN kin_records c ON c.org_id = r.org_id AND c.register_id = 'clients'
      AND c.record_id = ${billingClientFromProject(sql, sql`p.party_id`)}
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(entries)}
      AND r.register_id IN ('invoices', 'receipts')
    ORDER BY c.record_id`;
  // One rule for who an entry bills (`billTo.ts`): its client record, else the name typed on it.
  const parties = new Map(
    rows.map((row) => {
      const typed =
        row.partyId === null && row.fieldsJson !== null
          ? billedParty({ registerId: row.registerId, fieldsJson: row.fieldsJson }, undefined)
          : undefined;
      const key =
        row.partyId !== null
          ? `client:${row.partyId}`
          : typed === undefined
            ? "none"
            : `named:${(typed.email ?? typed.name).toLowerCase()}`;
      return [key, { ...row, typed }] as const;
    }),
  );
  const [party, ...more] = parties.values();
  if (party === undefined) return null;
  const needsTo = (why: string) => refused(`${MAIL_TOOL.send} needs to: ${why}.`);
  if (more.length > 0)
    return yield* needsTo(
      parties.has("none") ? "one of these has no client" : "these are for different clients",
    );
  if (party.typed !== undefined)
    return party.typed.email === null
      ? yield* needsTo(`it bills ${party.typed.name} by name, with no email`)
      : {
          email: party.typed.email,
          note: `It goes to ${party.typed.name} (${party.typed.email}), who it bills.`,
        };
  if (party.partyId === null) return yield* needsTo("it has no client");
  const client = party.client ?? "its client";
  const found = (yield* clientContacts(orgId, [party.partyId])).get(party.partyId);
  // A marked billing contact is who it goes to, or nobody: never someone else on the mark's say.
  const billing = found?.billing;
  if (billing !== undefined)
    return billing.email === null
      ? yield* needsTo(`${billing.name} is ${client}'s billing contact and has no email`)
      : {
          email: billing.email,
          note: `It goes to ${billing.name} (${billing.email}), ${client}'s billing contact.`,
        };
  const first = found?.first;
  if (first === undefined) return yield* needsTo(`${client} has no contact with an email`);
  return {
    email: first.email,
    note: `${client} has no billing contact, so it goes to ${first.name} (${first.email}), its first contact with an email.`,
  };
});

/**
 * What a mail send tool would send, and `picked`, the line saying who Kin chose when a new mail
 * with an invoice or receipt named nobody (`billedTo`). `fillRecipient` is false where the sender
 * may not read a client's contact emails: the mail then names its own `to`, as any other mail.
 */
export const prepareMail = Effect.fn("KinSending.prepareMail")(function* (
  input: Parameters<typeof prepareOne>[0] & { readonly fillRecipient: boolean },
) {
  const { fillRecipient, ...mail } = input;
  const billed =
    fillRecipient && mail.tool === MAIL_TOOL.send && recipients(mail.args.to).length === 0
      ? yield* billedTo(mail.orgId, strings(mail.args.attachments), mail.fileOf)
      : null;
  const { prepared, solo } = yield* prepareOne(
    billed === null ? mail : { ...mail, args: { ...mail.args, to: [billed.email] } },
  );
  return { prepared, picked: billed?.note ?? null, solo };
});

const isSoloCalendar = Effect.fnUntraced(function* (input: {
  readonly provider: MailProvider;
  readonly http: HttpClient.HttpClient;
  readonly token: Effect.Effect<string, KinGatewayError | KinChatError>;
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
const prepareOne = Effect.fn("KinSending.prepareOne")(function* (input: {
  readonly provider: MailProvider;
  readonly http: HttpClient.HttpClient;
  readonly token: Effect.Effect<string, KinGatewayError | KinChatError>;
  readonly orgId: KinOrgId;
  readonly account: string | null;
  readonly sendAs: ReadonlyArray<KinMailAddress>;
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
    const invitees = strings(args.invitees);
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
    const current =
      existing === null
        ? null
        : { title: existing.summary, start: existing.start, end: existing.end };
    const existingHasOthers =
      existing !== null &&
      (existing.attendeesOmitted === true ||
        hasOtherInvitees(
          mailbox,
          existing.guests.map((guest) => guest.email),
        ) ||
        otherOrganizerOf(mailbox, existing));
    const canGuardUpdate =
      existing === null || (Boolean(existing.revision) && existing.status !== "cancelled");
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
  if (to.length === 0) return "Add at least one address in To.";
  const bad = checkTyped(to, mail.to, "To") ?? checkTyped(cc, mail.cc, "Cc");
  if (bad !== undefined) return bad;
  if (subject === "") return "Add a subject.";
  if (subject !== mail.subject && LINE_BREAK.test(subject)) return "The subject is one line.";
  if (edit.body.trim() === "") return "Write the message before sending it.";
  const edited = { ...mail, to, cc, subject, body: edit.body };
  return (provider === undefined ? undefined : oversize(provider, edited)) ?? edited;
};
/** The mail a card shows: a person's saved words over the agent's draft, where they saved some. */
export const shownMail = (mail: Email, send: KinSendCard | undefined): Email =>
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
    formatKinWhen(at.ms, "day", { zone: at.timeZone, locale: clock.locale });
  // A repeated hour can otherwise read as ending before it starts.
  const changes = start.offset !== end.offset;
  const time = (at: typeof start) => {
    const label = formatKinWhen(at.ms, "time", { zone: at.timeZone, locale: clock.locale });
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
        ]),
  ].map((line) => capText(line, 400));
};

/** One From the owner may switch a send card to; `id` names it in the switch. */
export type FromChoice = NonNullable<KinSendCard["fromChoices"]>[number];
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
}): { readonly question: string; readonly detail: string; readonly send: KinSendCard } => {
  const card = cardOf(input);
  if (input.outside === undefined) return card;
  // The question shows on every client, also beside the send details, so the mark goes there.
  const mark = ` Drafted after reading ${capText(input.outside, 80)}, so check it before you confirm.`;
  return { ...card, question: `${capText(card.question, 240 - mark.length)}${mark}` };
};
const cardOf = (
  input: Omit<Parameters<typeof sendCard>[0], "outside">,
): { readonly question: string; readonly detail: string; readonly send: KinSendCard } => {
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
    const body = [
      ...target,
      when,
      ...(prepared.location === null ? [] : [`Where: ${prepared.location}`]),
      ...(prepared.notes === null ? [] : ["", prepared.notes]),
    ].join("\n");
    return {
      question:
        prepared.eventId === null
          ? "Add this event and send the invitations?"
          : changing === null
            ? "Change this event and tell the guests?"
            : `Change “${capText(changing, 80)}” and tell the guests?`,
      detail: capText([...target, `Event: ${prepared.title}`, when].join("\n"), 2000),
      send: {
        service: input.mail?.calendarService ?? input.service,
        action: "event",
        from: input.account,
        account: input.account,
        to: prepared.invitees,
        cc: [],
        subject: prepared.title,
        body,
        attachments: [],
        outcome: null,
      },
    };
  }
  const args = JSON.stringify(prepared.args, null, 2);
  const does = kinClaimText(input.toolDescription ?? "");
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
  const boundary = `kin_${NodeCrypto.randomBytes(12).toString("hex")}`;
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
const filesOf = Effect.fn("KinSending.files")(function* (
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
export const sendMail = Effect.fn("KinSending.sendMail")(function* (
  provider: MailProvider,
  http: HttpClient.HttpClient,
  token: string,
  prepared: Exclude<Prepared, { _tag: "call" }>,
  mailbox: Mailbox,
  handOff: <A, E>(
    request: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | KinChatError | SqlError.SqlError>,
  fileBytes?: FileBytesOf,
) {
  if (prepared._tag === "event") {
    // Older stored approvals may predate offset normalization. Check before hand-off.
    const times = yield* calendarTimes(prepared, "person");
    return yield* handOff(provider.saveEvent(http, token, { ...prepared, ...times }));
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

/**
 * A sent mail is a contact with each client whose contact it went to: one email touch per client,
 * by the owner who confirmed it, with the subject as its note. A retry finds the same touch. From
 * a person's own mailbox (`own`) the touch is theirs and bare: that a mail went, and its task.
 */
/** The note a send from a person's own mailbox leaves on its client: no subject, no address. */
export const OWN_MAIL_TOUCH = "Mail sent";
export const sentToClient = Effect.fn("KinSending.sentToClient")(function* (sent: {
  readonly orgId: KinOrgId;
  readonly askId: string;
  readonly agentId: string;
  readonly personId: string;
  readonly to: ReadonlyArray<string>;
  readonly subject: string;
  readonly now: number;
  readonly own?: { readonly personId: string; readonly task: string | null };
}) {
  const sql = yield* SqlClient.SqlClient;
  const addresses = [...new Set(sent.to.map((one) => one.toLowerCase()))];
  if (addresses.length === 0) return;
  const clients = yield* sql<{ partyId: string }>`SELECT DISTINCT c.record_id AS "partyId"
    FROM kin_records r JOIN kin_records c ON c.org_id = r.org_id AND c.record_id = r.party_id
      AND c.register_id = 'clients'
    WHERE r.org_id = ${sent.orgId} AND r.register_id = 'contacts'
      AND (lower(json_extract(r.fields_json, '$.email')) IN ${sql.in(addresses)}
        OR EXISTS (SELECT 1 FROM json_each(r.fields_json, '$.emails') e
          WHERE lower(e.value) IN ${sql.in(addresses)}))
    ORDER BY c.record_id`;
  for (const { partyId } of clients)
    yield* logTouch(sent.orgId, {
      partyId,
      kind: "email",
      at: sent.now,
      note:
        sent.own === undefined
          ? capText(sent.subject, 300)
          : sent.own.task === null
            ? OWN_MAIL_TOUCH
            : `${OWN_MAIL_TOUCH} (${sent.own.task})`,
      personId: sent.own?.personId ?? sent.personId,
      by:
        sent.own === undefined
          ? { kind: "agent", id: sent.agentId }
          : { kind: "person", id: sent.own.personId },
      originKey: `mail:${sent.askId}:${partyId}`,
      now: sent.now,
    });
});

/**
 * A mail carrying a quote or invoice went out on a person's Confirm. An agent's suggestion among
 * them is kept when the one who pressed is owner-level now and the entry is as the card showed it
 * (same revision, not dropped); then a draft quote reads sent. Numbers are left as they are.
 */
export const markQuotesSent = Effect.fn("KinSending.markQuotesSent")(function* (
  records: KinRecords["Service"],
  sent: {
    readonly orgId: KinOrgId;
    /** Who pressed Confirm (`decidedBy`): never the agent's owner by default. */
    readonly personId: string;
    readonly wakeupId: string;
    readonly attachments: ReadonlyArray<Attachment>;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const pinned = new Map<string, number | undefined>();
  for (const one of sent.attachments)
    if (one.entryRecordId !== null) pinned.set(one.entryRecordId, one.entryRev);
  if (pinned.size === 0) return;
  const entries = yield* sql<{
    key: string;
    recordId: string;
    registerId: string;
    state: string;
    rev: number;
    confirmed: number;
  }>`
    SELECT key, record_id AS "recordId", register_id AS "registerId", state, rev, confirmed
    FROM kin_records WHERE org_id = ${sent.orgId} AND register_id IN ('quotes', 'invoices')
      AND record_id IN ${sql.in([...pinned.keys()])}
    ORDER BY key`;
  const writer = {
    actor: { _tag: "person", personId: KinPersonId.make(sent.personId) },
    via: "owner",
    wakeupId: sent.wakeupId,
  } as const;
  const ownerLevelNow = yield* ownerLevel(sent.orgId, KinPersonId.make(sent.personId));
  for (const entry of entries) {
    let kept = entry.confirmed === 1;
    if (
      !kept &&
      ownerLevelNow &&
      entry.state !== "dropped" &&
      pinned.get(entry.recordId) === entry.rev
    ) {
      yield* records.update(sent.orgId, writer, entry.key, { confirmed: true });
      kept = (yield* records.get(sent.orgId, entry.key))?.confirmed === 1;
    }
    if (kept && entry.registerId === "quotes" && entry.state === "open")
      yield* records.update(sent.orgId, writer, entry.key, { state: "waiting" });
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

/** One mail Kin sent on someone's Confirm, as an agent reads it afterwards. */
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
export const sentMail = Effect.fn("KinSending.sentMail")(function* (input: {
  readonly orgId: KinOrgId;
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
    FROM kin_connection_asks k
    JOIN kin_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
    LEFT JOIN kin_people p ON p.org_id = k.org_id AND p.person_id = k.decided_by
    LEFT JOIN kin_agents a ON a.org_id = k.org_id AND a.agent_id = k.agent_id
    WHERE k.org_id = ${input.orgId} AND k.state = 'sent' AND k.done_at IS NOT NULL
      AND c.person_id IS NULL
      AND k.tool_name IN ${sql.in([MAIL_TOOL.send, MAIL_TOOL.reply])}
      ${
        input.omitLists?.length
          ? sql`AND NOT EXISTS (
        SELECT 1 FROM kin_records r WHERE r.org_id = k.org_id
          AND r.register_id IN ${sql.in(input.omitLists)}
          AND (r.record_id = k.entry_record_id OR EXISTS (
            SELECT 1 FROM json_each(k.payload_json, '$.attachments') a
            WHERE r.record_id IN (json_extract(a.value, '$.recordId'), json_extract(a.value, '$.entryRecordId'))
          ))
      )`
          : sql``
      }
    ORDER BY k.done_at DESC, k.rowid DESC
    LIMIT ${SENT_SCAN}`;
  const sent: Array<SentMail> = [];
  for (const row of rows) {
    const prepared = Option.getOrUndefined(
      Option.map(decodeSentPayload(row.payload), (one) => confirmedOf(one, row.payload)),
    );
    if (prepared?._tag !== "email") continue;
    const matches =
      !filtered ||
      (row.entryRecordId !== null && ids.has(row.entryRecordId)) ||
      prepared.attachments.some(
        (one) =>
          ids.has(one.recordId) || (one.entryRecordId !== null && ids.has(one.entryRecordId)),
      ) ||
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
