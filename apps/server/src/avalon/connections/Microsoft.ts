import { capText } from "../text.ts";
import type { AvalonMailAddress } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

import { billingHint, isCandidateBillFile } from "./MailSignals.ts";
import {
  ACTIVITY_MAIL,
  AGENDA_PAGE,
  SERIES_INSTANCE_MAX_PAGES,
  isPlainAddress,
  isPrimaryAccount,
  LEFT_DRAFT,
  MAYBE_DRAFT,
  UNSEEN_DRAFT,
  savesGuests,
  type MailAgendaEvent,
  type MailArrival,
  type MailAuthResults,
  type MailCalendarEvent,
  type MailContext,
  type MailEvent,
  type MailMessage,
  type MailVendor,
  type OutgoingFile,
  type OutgoingMail,
} from "./MailProvider.ts";
import { htmlToText } from "./MailText.ts";
import { calendarTimes } from "./calendarTimes.ts";
import { AvalonGatewayError } from "./McpGateway.ts";
import {
  agendaPages,
  agendaTime,
  agendaZone,
  answeredWith,
  attachmentBinaryLimit,
  attachmentBytes,
  attachmentJsonLimit,
  checkMailFile,
  failure,
  httpsLink,
  mailDate,
  mailFileMimeType,
  mailFileType,
  mailProvider,
  vendorExchange,
  vendorRequest,
  safeMailFileName,
} from "./MailTools.ts";
import type { AuthServer } from "./OAuth.ts";
import { DAY_MS } from "../durations.ts";
import { iso } from "../dayText.ts";

/**
 * Microsoft's sign-in for work or school accounts in any organization and personal accounts.
 * A public-client app redeems the code with PKCE alone; a Web app sends its secret with it too.
 */
const MICROSOFT_SERVER: AuthServer = {
  issuer: "https://login.microsoftonline.com/common/v2.0",
  authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
  tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  registrationEndpoint: undefined,
  issParameter: false,
  basicOnly: false,
};
// Mail.ReadWrite: a large mail goes as a draft, its files added one by one, then sent.
const MICROSOFT_SEND_SCOPES = ["Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite"];
const MICROSOFT_SCOPES = [
  "offline_access",
  "openid",
  "email",
  "User.Read",
  "Mail.Read",
  ...MICROSOFT_SEND_SCOPES,
].join(" ");
// Microsoft names Graph scopes either bare or as full URIs, in any case.
const scopeName = (scope: string) =>
  scope.replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase();
const scopesOf = (granted: string | undefined) =>
  new Set((granted ?? "").split(/\s+/).map(scopeName));
export const microsoftReadsCalendar = (granted: string | undefined) => {
  const scopes = scopesOf(granted);
  return scopes.has("calendars.read") || scopes.has("calendars.readwrite");
};
const canSend = (granted: string | undefined) => {
  const scopes = scopesOf(granted);
  return MICROSOFT_SEND_SCOPES.every((scope) => scopes.has(scope.toLowerCase()));
};

const GRAPH_ROOT = "https://graph.microsoft.com/v1.0/";
const GRAPH = `${GRAPH_ROOT}me`;

const MICROSOFT = {
  name: "Microsoft",
  refused: "The account may not allow this, or its organization blocked it.",
};

const field = (value: unknown, ...path: ReadonlyArray<string>): unknown =>
  path.reduce<unknown>(
    (at, name) => (Predicate.hasProperty(at, name) ? at[name] : undefined),
    value,
  );
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);
/** An OData string literal: single quotes doubled. */
const odata = (value: string) => `'${value.replaceAll("'", "''")}'`;

type Request = {
  readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
  readonly revision?: string;
  readonly params?: Readonly<Record<string, string | undefined>>;
  readonly json?: unknown;
  /** A MIME message as Graph takes it: base64 in a text/plain body. */
  readonly mime?: string;
  readonly prefer?: string;
  readonly limit?: ReturnType<typeof attachmentJsonLimit>;
};

/** One Graph call. */
const api = Effect.fn("AvalonMicrosoft.api")(function* (
  { http, token }: Pick<MailContext, "http" | "token">,
  url: string,
  request: Request = {},
) {
  // A page link comes back through an agent: the token only ever goes to Graph itself.
  if (!url.startsWith(GRAPH_ROOT))
    return yield* failure("protocol", "That page link isn't one Avalon Flow gave.");
  const method = request.method ?? "GET";
  let built = HttpClientRequest.make(method)(url).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.bearerToken(token),
  );
  const params = Object.entries(request.params ?? {}).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  if (params.length > 0) built = HttpClientRequest.setUrlParams(built, Object.fromEntries(params));
  if (request.prefer !== undefined)
    built = HttpClientRequest.setHeader(built, "prefer", request.prefer);
  if (request.revision !== undefined)
    built = HttpClientRequest.setHeader(built, "if-match", request.revision);
  if (request.json !== undefined) built = HttpClientRequest.bodyJsonUnsafe(built, request.json);
  if (request.mime !== undefined)
    built = HttpClientRequest.bodyText(
      built,
      Buffer.from(request.mime).toString("base64"),
      "text/plain",
    );
  return yield* vendorRequest(MICROSOFT, http, built, token, request.limit);
});

const nextPage = (page: unknown) => text(field(page, "@odata.nextLink")) ?? null;

const addressOf = (recipient: unknown) => text(field(recipient, "emailAddress", "address")) ?? null;
const nameOf = (recipient: unknown) => {
  const address = addressOf(recipient);
  const name = text(field(recipient, "emailAddress", "name"))
    ?.replace(/[\r\n"]+/g, " ")
    .trim();
  if (address === null) return name ?? null;
  return name === undefined || name === "" || name === address ? address : `${name} <${address}>`;
};
const recipients = (message: unknown, name: string) =>
  list(field(message, name)).flatMap((one) => addressOf(one) ?? []);
const recipientLine = (message: unknown, name: string) => {
  const all = list(field(message, name)).flatMap((one) => nameOf(one) ?? []);
  return all.length === 0 ? null : all.join(", ");
};
const headersNamed = (message: unknown, name: string) =>
  list(field(message, "internetMessageHeaders")).filter(
    (one) => text(field(one, "name"))?.toLowerCase() === name.toLowerCase(),
  );
const internetHeader = (message: unknown, name: string) =>
  headersNamed(message, name).flatMap((one) => text(field(one, "value")) ?? []);
const authResultsOf = (message: unknown): MailAuthResults => ({
  receiver: "microsoft",
  isDraft: field(message, "isDraft") === true,
  results: headersNamed(message, "Authentication-Results").map(
    (one) => text(field(one, "value")) ?? "",
  ),
});

const bodyText = (message: unknown) => {
  const content = text(field(message, "body", "content")) ?? "";
  return text(field(message, "body", "contentType"))?.toLowerCase() === "text"
    ? content.trim()
    : htmlToText(content);
};

const SUMMARY =
  "id,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,isRead,bodyPreview,webLink";
const AUTH_FIELDS = "internetMessageHeaders,isDraft";
const FULL = `${SUMMARY},replyTo,internetMessageId,hasAttachments,body,${AUTH_FIELDS}`;
// Graph leaves inline files out of hasAttachments; an HTML body shows them as cid: links.
const mayHaveFiles = (message: unknown) =>
  field(message, "hasAttachments") === true ||
  (text(field(message, "body", "content")) ?? "").includes("cid:");
const automationOf = (message: unknown) => ({
  listUnsubscribe: internetHeader(message, "List-Unsubscribe").length > 0,
  precedence: internetHeader(message, "Precedence")[0] ?? null,
  autoSubmitted: internetHeader(message, "Auto-Submitted")[0] ?? null,
  bulk: false,
});

const receivedOf = (message: unknown) => {
  const at = Date.parse(text(field(message, "receivedDateTime")) ?? "");
  return Number.isFinite(at) ? at : null;
};
const linkOf = (message: unknown) => {
  const id = text(field(message, "id"));
  const webLink = id ? httpsLink(text(field(message, "webLink"))) : null;
  return webLink === null ? {} : { webLink };
};
const FILE = "#microsoft.graph.fileAttachment";
const ITEM = "#microsoft.graph.itemAttachment";
const LISTED = "id,name,contentType,size,isInline";
/** A file inside a forwarded mail: Graph names it only within that mail's attachment. */
const NESTED = "#";
/**
 * A mail's attachment as the tools list it: a file, or a forwarded mail (an Outlook item), each
 * with its id; a link to a cloud file has none, since the mail holds no copy.
 */
const graphFile = (file: unknown, within?: string) => {
  const id = text(field(file, "id"));
  const size = field(file, "size");
  const kind = field(file, "@odata.type");
  const item = kind === ITEM;
  const readable = id !== undefined && (kind === FILE || (item && within === undefined));
  return {
    name: text(field(file, "name")) ?? "",
    type: item ? "message/rfc822" : mailFileMimeType(text(field(file, "contentType"))),
    bytes: typeof size === "number" ? size : null,
    ...(readable ? { attachmentId: within === undefined ? id : `${within}${NESTED}${id}` } : {}),
    ...(field(file, "isInline") === true ? { inline: true as const } : {}),
    ...(kind === "#microsoft.graph.referenceAttachment" ? { link: true as const } : {}),
  };
};
const notFound = () =>
  failure(
    "protocol",
    "Avalon Flow couldn't find that mail attachment. Read the thread again with mail_read_thread and use its messageId and attachmentId.",
  );
const attachmentOf: MailVendor["attachment"] = Effect.fn("AvalonMicrosoft.attachment")(
  function* (context, messageId, attachmentId, admit) {
    const messageUrl = `${GRAPH}/messages/${encodeURIComponent(messageId)}`;
    const [outer, inner] = attachmentId.split(NESTED, 2) as [string, string | undefined];
    const fileUrl = `${messageUrl}/attachments/${encodeURIComponent(outer)}`;
    const head = yield* api(context, fileUrl, {
      params: { $select: LISTED },
      limit: attachmentJsonLimit(),
    });
    const listed = graphFile(head);
    if (listed.link === true)
      return yield* failure(
        "protocol",
        "That attachment is a link to a file in the sender's cloud storage, not a copy in the mail. Open it from the mail, or ask the sender to attach the file.",
      );
    if (listed.attachmentId !== outer) return yield* notFound();
    const forwarded = field(head, "@odata.type") === ITEM;
    // A file too large or of a kind Avalon Flow can't take is refused before it is fetched.
    const early = forwarded
      ? undefined
      : (checkMailFile({ ...listed, type: mailFileType(listed.name) }) ??
        admit?.({ ...listed, type: mailFileType(listed.name) }));
    if (early !== undefined) return yield* early;
    const message = yield* api(context, messageUrl, {
      params: { $select: "from,receivedDateTime,conversationId,subject,body" },
      prefer: 'outlook.body-content-type="text"',
    });
    const from = addressOf(field(message, "from"));
    const sender = from !== null && isPlainAddress(from) ? from : null;
    const date = mailDate(text(field(message, "receivedDateTime")) ?? null);
    const threadId = text(field(message, "conversationId")) ?? null;
    const words = (one: unknown) => ({
      subject: text(field(one, "subject")) ?? "",
      text: bodyText(one),
    });
    // A forwarded mail comes whole with its own files (attachment-get, example 4); a file alone.
    const content = forwarded
      ? yield* api(context, fileUrl, {
          params: { $expand: "microsoft.graph.itemattachment/item" },
          limit: attachmentJsonLimit(),
        })
      : head;
    const item = field(content, "item");
    if (forwarded && field(item, "@odata.type") !== "#microsoft.graph.message")
      return yield* failure(
        "protocol",
        "That attachment is an Outlook calendar item or contact, not a mail or file. Open it in Outlook.",
      );
    const within = forwarded ? [words(message), words(item)] : [words(message)];
    if (forwarded && inner === undefined)
      return {
        name: safeMailFileName(listed.name),
        mimeType: "message/rfc822",
        bytes: new Uint8Array(),
        from: sender,
        date,
        threadId,
        within: [words(message)],
        mail: {
          from: nameOf(field(item, "from")),
          subject: text(field(item, "subject")) ?? "",
          date: text(field(item, "sentDateTime")) ?? text(field(item, "receivedDateTime")) ?? null,
          text: bodyText(item),
          attachments: list(field(item, "attachments")).map((one) => graphFile(one, outer)),
        },
      };
    const one =
      inner === undefined
        ? content
        : forwarded
          ? list(field(item, "attachments")).find((nested) => text(field(nested, "id")) === inner)
          : undefined;
    if (one === undefined || field(one, "@odata.type") !== FILE) return yield* notFound();
    const listedFile = graphFile(one);
    const file = { ...listedFile, type: mailFileType(listedFile.name) };
    const problem = checkMailFile(file) ?? admit?.(file);
    if (problem !== undefined) return yield* problem;
    const encoded = text(field(one, "contentBytes"));
    // The outer item's raw value is the whole message, not its nested file.
    if (inner !== undefined && encoded === undefined)
      return yield* failure(
        "protocol",
        "Outlook didn't include the file inside the forwarded mail. Ask for the file as a separate attachment.",
      );
    const bytes =
      encoded !== undefined
        ? yield* attachmentBytes(encoded, file, "base64")
        : yield* vendorRequest(
            MICROSOFT,
            context.http,
            HttpClientRequest.get(fileUrl + "/$value").pipe(
              HttpClientRequest.bearerToken(context.token),
            ),
            context.token,
            attachmentBinaryLimit,
          );
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0)
      return yield* failure("protocol", "That attachment is empty or could not be read.");
    return {
      name: safeMailFileName(file.name),
      mimeType: file.type,
      bytes,
      from: sender,
      date,
      threadId,
      within,
    };
  },
);

const messageOf = (message: unknown, files?: unknown): MailMessage => ({
  providerMessageId: text(field(message, "id")) ?? "",
  threadId: text(field(message, "conversationId")) ?? "",
  ...linkOf(message),
  from: nameOf(field(message, "from")),
  fromAddress: addressOf(field(message, "from")),
  to: recipients(message, "toRecipients"),
  replyTo: recipients(message, "replyTo"),
  toLine: recipientLine(message, "toRecipients"),
  ccLine: recipientLine(message, "ccRecipients"),
  deliveredTo: [...recipients(message, "toRecipients"), ...recipients(message, "ccRecipients")],
  date: text(field(message, "receivedDateTime")) ?? null,
  receivedAt: receivedOf(message),
  subject: text(field(message, "subject")) ?? "",
  preview: text(field(message, "bodyPreview")) ?? "",
  unread: field(message, "isRead") === false,
  messageId: text(field(message, "internetMessageId")) ?? null,
  references: internetHeader(message, "References")[0] ?? null,
  authResults: authResultsOf(message),
  body:
    field(message, "body") === undefined
      ? null
      : {
          text: bodyText(message),
          attachments: list(field(files, "value")).map((file) => graphFile(file)),
        },
});

/** Graph lists messages, newest first; Avalon shows conversations, each oldest message first. */
const conversations = (messages: ReadonlyArray<unknown>, max: number, watch = false) => {
  const byConversation = new Map<string, Array<MailMessage>>();
  for (const message of messages) {
    const id = text(field(message, "conversationId"));
    if (id === undefined) continue;
    const mapped = messageOf(message);
    byConversation.set(id, [
      watch ? { ...mapped, automation: automationOf(message) } : mapped,
      ...(byConversation.get(id) ?? []),
    ]);
  }
  return [...byConversation.values()].slice(0, max);
};

// Avalon asks Graph for UTC, which it writes without an offset.
const instant = (value: unknown) => {
  const dateTime = text(field(value, "dateTime"));
  if (dateTime === undefined) return null;
  const zone = text(field(value, "timeZone"));
  return zone === undefined || zone.toUpperCase() === "UTC"
    ? `${dateTime.replace(/\.\d+$/, "")}Z`
    : dateTime;
};
const recurrenceOf = (event: unknown) => {
  switch (field(event, "type")) {
    case "singleInstance":
      return "single";
    case "occurrence":
    case "exception":
      return "occurrence";
    case "seriesMaster":
      return "series";
    default:
      return null;
  }
};
const SERIES_WINDOW_PAD_MS = 366 * DAY_MS;

const seriesWindowOf = (
  event: unknown,
  startIso: string | null,
): { readonly start: string; readonly end: string } | null => {
  if (recurrenceOf(event) !== "series") return null;
  const rangeType = text(field(event, "recurrence", "range", "type"));
  if (rangeType === "noEnd" || rangeType === undefined) return null;
  const startDate = text(field(event, "recurrence", "range", "startDate"));
  const parsedStart = startDate !== undefined ? Date.parse(`${startDate}T00:00:00Z`) : Number.NaN;
  const eventStart = startIso !== null ? Date.parse(startIso) : Number.NaN;
  const startMs = Number.isFinite(parsedStart)
    ? Number.isFinite(eventStart)
      ? Math.min(parsedStart, eventStart)
      : parsedStart
    : eventStart;
  if (!Number.isFinite(startMs)) return null;
  let endMs: number | null = null;
  if (rangeType === "endDate") {
    const endDate = text(field(event, "recurrence", "range", "endDate"));
    const parsedEnd = endDate !== undefined ? Date.parse(`${endDate}T23:59:59Z`) : Number.NaN;
    if (Number.isFinite(parsedEnd)) endMs = parsedEnd;
  } else if (rangeType === "numbered") {
    const count = field(event, "recurrence", "range", "numberOfOccurrences");
    const patternType = text(field(event, "recurrence", "pattern", "type"));
    const interval = field(event, "recurrence", "pattern", "interval");
    const stepDays =
      patternType === "daily"
        ? 1
        : patternType === "weekly"
          ? 7
          : patternType === "absoluteMonthly" || patternType === "relativeMonthly"
            ? 31
            : patternType === "absoluteYearly" || patternType === "relativeYearly"
              ? 366
              : null;
    if (
      stepDays !== null &&
      typeof count === "number" &&
      Number.isInteger(count) &&
      count >= 1 &&
      count <= 500 &&
      typeof interval === "number" &&
      Number.isInteger(interval) &&
      interval >= 1 &&
      interval <= 100
    ) {
      endMs = startMs + count * interval * stepDays * DAY_MS;
    }
  }
  if (endMs === null || endMs < startMs) return null;
  return {
    start: iso(startMs - SERIES_WINDOW_PAD_MS),
    end: iso(endMs + SERIES_WINDOW_PAD_MS),
  };
};

const eventOf = (event: unknown): MailCalendarEvent => {
  const start = instant(field(event, "start"));
  const recurrence = recurrenceOf(event);
  return {
    eventId: text(field(event, "id")) ?? "",
    summary: text(field(event, "subject")) ?? null,
    start,
    end: instant(field(event, "end")),
    allDay: field(event, "isAllDay") === true,
    location: text(field(event, "location", "displayName")) || null,
    organizer: addressOf(field(event, "organizer")),
    guests: list(field(event, "attendees")).map((guest) => ({
      email: addressOf(guest),
      name: text(field(guest, "emailAddress", "name")) ?? null,
      response: text(field(guest, "status", "response")) ?? null,
    })),
    // A delta round names a deleted event by its id alone.
    status:
      field(event, "@removed") !== undefined || field(event, "isCancelled") === true
        ? "cancelled"
        : "confirmed",
    notes: bodyText(event),
    meeting: text(field(event, "onlineMeeting", "joinUrl")) ?? null,
    updated: text(field(event, "lastModifiedDateTime")) ?? null,
    recurrence,
    seriesId: text(field(event, "seriesMasterId")) ?? null,
    ...(recurrence === "series" ? { seriesWindow: seriesWindowOf(event, start) } : {}),
    revision: text(field(event, "@odata.etag")) ?? null,
    notifiesGuests: field(event, "isOrganizer") === true,
  };
};
const agendaBoundary = (value: unknown, allDay: boolean) =>
  agendaTime(
    allDay ? text(field(value, "dateTime"))?.split("T")[0] : (instant(value) ?? undefined),
    allDay,
  );

const agendaEvent = (event: unknown): ReadonlyArray<MailAgendaEvent> => {
  const id = text(field(event, "id"));
  const allDay = field(event, "isAllDay") === true;
  const start = agendaBoundary(field(event, "start"), allDay);
  if (!id || start === null || field(event, "isCancelled") === true) return [];
  const recurrence = recurrenceOf(event);
  return [
    {
      id,
      title: text(field(event, "subject")) ?? null,
      start,
      end: agendaBoundary(field(event, "end"), allDay),
      allDay,
      zone: agendaZone(text(field(event, "originalStartTimeZone"))),
      link: httpsLink(text(field(event, "webLink"))),
      repeats: recurrence === "occurrence" || recurrence === "series",
    },
  ];
};

const EVENT_FIELDS =
  "id,subject,start,end,isAllDay,location,organizer,attendees,isCancelled,bodyPreview,type,seriesMasterId";
const UTC = 'outlook.timezone="UTC"';

const calendarBase = (calendarId: string | undefined) =>
  calendarId === undefined || calendarId === "primary"
    ? GRAPH
    : `${GRAPH}/calendars/${encodeURIComponent(calendarId)}`;
/** The agent's page token is the link Graph gave; anything else starts at the first page. */
const pageOr = (pageToken: string | undefined, first: string) =>
  pageToken === undefined ? { url: first, first: true } : { url: pageToken, first: false };
const calendarPageUrl = (pageToken: string) => {
  try {
    const parsed = new URL(pageToken);
    if (
      parsed.origin !== "https://graph.microsoft.com" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      !parsed.pathname.startsWith("/v1.0/") ||
      !parsed.pathname.toLowerCase().endsWith("/calendarview")
    ) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
};

/** Reads paginated Graph collections, failing on repeated links or page-cap truncation. */
const pagedValues = Effect.fn("AvalonMicrosoft.pagedValues")(function* (
  context: Pick<MailContext, "http" | "token">,
  firstUrl: string,
  request: Request = {},
  maxPages = 10,
) {
  const items: Array<unknown> = [];
  let url: string | null = firstUrl;
  const seen = new Set<string>([firstUrl]);
  for (let page = 0; page < maxPages && url !== null; page += 1) {
    const answer = yield* api(
      context,
      url,
      page === 0 ? request : request.prefer === undefined ? {} : { prefer: request.prefer },
    );
    items.push(...list(field(answer, "value")));
    const next = nextPage(answer);
    if (next === null) return items;
    if (seen.has(next))
      return yield* failure("protocol", "Outlook repeated a page while reading mail.");
    if (page === maxPages - 1)
      return yield* failure(
        "protocol",
        "Outlook returned more pages than Avalon Flow could read in one request.",
      );
    seen.add(next);
    url = next;
  }
  return items;
});

const messageAttachments = (
  context: Pick<MailContext, "http" | "token">,
  messageUrl: string,
  select: string,
) =>
  pagedValues(context, `${messageUrl}/attachments`, {
    params: { $select: select, $top: "50" },
  }).pipe(Effect.map((value) => ({ value })));

const conversation = (context: MailContext, threadId: string, files: boolean) =>
  pagedValues(context, `${GRAPH}/messages`, {
    params: {
      $filter: `conversationId eq ${odata(threadId)}`,
      $select: FULL,
      $top: "50",
    },
    prefer: 'outlook.body-content-type="html"',
  }).pipe(
    Effect.flatMap((items) =>
      Effect.forEach(
        items.toSorted((a, b) =>
          (text(field(a, "receivedDateTime")) ?? "").localeCompare(
            text(field(b, "receivedDateTime")) ?? "",
          ),
        ),
        (message) =>
          files && mayHaveFiles(message)
            ? messageAttachments(
                context,
                `${GRAPH}/messages/${encodeURIComponent(text(field(message, "id")) ?? "")}`,
                LISTED,
              ).pipe(Effect.map((found) => messageOf(message, found)))
            : Effect.succeed(messageOf(message)),
        { concurrency: 4 },
      ),
    ),
  );

const singleMessage: MailVendor["message"] = Effect.fn("AvalonMicrosoft.message")(
  function* (context, messageId) {
    const url = `${GRAPH}/messages/${encodeURIComponent(messageId)}`;
    const message = yield* api(context, url, {
      params: { $select: FULL },
      prefer: 'outlook.body-content-type="html"',
    });
    const files = mayHaveFiles(message)
      ? yield* messageAttachments(context, url, LISTED)
      : undefined;
    return { ...messageOf(message, files), automation: automationOf(message) };
  },
  Effect.catchIf(
    (error) => answeredWith(error, 404),
    () => Effect.succeed(null),
  ),
);

/**
 * Changed, cancelled and deleted events, each occurrence of a series on its own: Graph's delta of
 * the calendar view. Only a later round names deletions, so the cursor keeps the round's link and
 * the end of its window; a round starts again near that end or when Graph forgot it (410).
 */
const DELTA_BACK = 30 * DAY_MS;
const DELTA_AHEAD = 400 * DAY_MS;
const DELTA_PAGES = 10;
const DeltaCursor = Schema.fromJsonString(
  Schema.Struct({ link: Schema.String, until: Schema.Number }),
);
const readDeltaCursor = Schema.decodeOption(DeltaCursor);
const deltaCursor = (cursor: string | null) =>
  cursor === null ? undefined : Option.getOrUndefined(readDeltaCursor(cursor));
const deltaCursorText = Schema.encodeSync(DeltaCursor);
const calendarChanges = Effect.fn("AvalonMicrosoft.calendarChanges")(function* (
  context: MailContext,
  since: number,
  cursor: string | null,
) {
  const round = Effect.fn("AvalonMicrosoft.deltaRound")(function* (
    held: { readonly link: string; readonly until: number } | undefined,
  ) {
    const until = held?.until ?? since + DELTA_AHEAD;
    let url = held?.link ?? `${GRAPH}/calendarView/delta`;
    let params: Request["params"] =
      held === undefined ? { startDateTime: iso(since - DELTA_BACK), endDateTime: iso(until) } : {};
    const events: Array<unknown> = [];
    let link = held?.link;
    for (let page = 0; page < DELTA_PAGES; page++) {
      const answer = yield* api(context, url, {
        params,
        prefer: `${UTC}, odata.maxpagesize=50`,
      });
      events.push(...list(field(answer, "value")));
      const delta = text(field(answer, "@odata.deltaLink"));
      const next = text(field(answer, "@odata.nextLink"));
      link = delta ?? next ?? link;
      if (delta !== undefined || next === undefined) break;
      if (page === DELTA_PAGES - 1)
        yield* Effect.logInfo(
          "Avalon read its most calendar pages; the next read goes on from there",
        );
      url = next;
      params = {};
    }
    return {
      events,
      cursor: link === undefined ? null : deltaCursorText({ link, until }),
    };
  });
  const held = deltaCursor(cursor);
  const found = yield* held === undefined || held.until - DELTA_BACK < since
    ? round(undefined)
    : round(held).pipe(
        Effect.catchIf(
          (error) => answeredWith(error, 410),
          () => round(undefined),
        ),
      );
  return {
    events: found.events
      .filter(
        (event) =>
          field(event, "@removed") !== undefined ||
          Date.parse(text(field(event, "lastModifiedDateTime")) ?? "") >= since,
      )
      .map(eventOf),
    cursor: found.cursor,
  };
});

/**
 * Inbox mail since `since`, oldest first, at most `ACTIVITY_MAIL` messages; a read that stops
 * there says until when it read everything.
 */
const INBOX_SINCE_PAGES = 10;

const inboxSince = Effect.fn("AvalonMicrosoft.inboxSince")(function* (
  context: MailContext,
  since: number,
) {
  const messages: Array<unknown> = [];
  let url = `${GRAPH}/mailFolders/inbox/messages`;
  let params: Request["params"] = {
    $filter: `receivedDateTime ge ${iso(since)}`,
    $orderby: "receivedDateTime asc",
    $select: `${SUMMARY},${AUTH_FIELDS}`,
    $top: "50",
  };
  let next: string | undefined;
  const seen = new Set<string>([url]);
  for (let page = 0; page < INBOX_SINCE_PAGES; page += 1) {
    const answer = yield* api(context, url, { params });
    messages.push(...list(field(answer, "value")));
    next = text(field(answer, "@odata.nextLink"));
    if (next === undefined) break;
    if (seen.has(next))
      return yield* failure("protocol", "Outlook repeated a page while reading inbox mail.");
    if (messages.length >= ACTIVITY_MAIL) break;
    if (page === INBOX_SINCE_PAGES - 1)
      return yield* failure("protocol", "Outlook sent too many pages while reading inbox mail.");
    seen.add(next);
    url = next;
    params = {};
  }
  const last = Date.parse(text(field(messages.at(-1), "receivedDateTime")) ?? "");
  return {
    threads: conversations(messages.toReversed(), Infinity, true),
    until: next === undefined || Number.isNaN(last) ? undefined : last,
  };
});

const INBOX_DELTA = `${GRAPH}/mailFolders/inbox/messages/delta`;
const DELTA_PAGE = "odata.maxpagesize=50";
const ARRIVAL_FIELDS = `id,conversationId,receivedDateTime,from,toRecipients,ccRecipients,subject,hasAttachments,internetMessageId,${AUTH_FIELDS}`;

/**
 * A new round of the Inbox's delta that starts now: Graph documents `$deltatoken=latest` only for
 * directory resources, so the first round asks for mail received after now, which is none.
 */
const inboxStart = Effect.fn("AvalonMicrosoft.inboxStart")(function* (
  context: MailContext,
  now: number,
) {
  let url = INBOX_DELTA;
  let params: Request["params"] = {
    changeType: "created",
    $select: "id",
    $filter: `receivedDateTime gt ${iso(now)}`,
  };
  for (let page = 0; page < DELTA_PAGES; page++) {
    const answer = yield* api(context, url, { params, prefer: DELTA_PAGE });
    const delta = text(field(answer, "@odata.deltaLink"));
    if (delta !== undefined) return delta;
    const next = text(field(answer, "@odata.nextLink"));
    if (next === undefined) break;
    url = next;
    params = {};
  }
  return yield* failure("protocol", "Microsoft didn't say where its mail changes start.");
});

/** One page of the Inbox's delta at a link Graph gave; 410 is Graph's own reset. */
const inboxChanges = Effect.fn("AvalonMicrosoft.inboxChanges")(function* (
  context: MailContext,
  position: string,
) {
  const page = yield* api(context, position, { prefer: DELTA_PAGE }).pipe(
    Effect.map((answer) => ({ answer, expired: false })),
    Effect.catchIf(
      (error) => answeredWith(error, 410),
      () => Effect.succeed({ answer: undefined, expired: true }),
    ),
  );
  if (page.expired) return { _tag: "expired" } as const;
  const next = text(field(page.answer, "@odata.nextLink"));
  const delta = text(field(page.answer, "@odata.deltaLink"));
  const at = next ?? delta;
  if (at === undefined)
    return yield* failure("protocol", "Microsoft sent an answer Avalon Flow couldn't read.");
  return {
    _tag: "read",
    // A removed entry left the Inbox; a moved-in one comes back as created and is judged by date.
    changes: list(field(page.answer, "value")).flatMap((entry) => {
      const messageId = text(field(entry, "id"));
      return messageId === undefined || field(entry, "@removed") !== undefined
        ? []
        : [{ messageId, threadId: text(field(entry, "conversationId")) ?? null }];
    }),
    position: at,
    more: next !== undefined,
  } as const;
});

/** Graph's delta doesn't carry `internetMessageHeaders`, so each new message is read once. */
const arrivalOf = Effect.fn("AvalonMicrosoft.arrival")(function* (
  context: MailContext,
  messageId: string,
  partHints: (arrival: MailArrival) => boolean = () => true,
) {
  const url = `${GRAPH}/messages/${encodeURIComponent(messageId)}`;
  const found = yield* api(context, url, {
    params: { $select: ARRIVAL_FIELDS },
  }).pipe(
    Effect.map((message) => ({ message, gone: false })),
    Effect.catchIf(
      (error) => answeredWith(error, 404),
      () => Effect.succeed({ message: null, gone: true }),
    ),
  );
  if (found.gone) return null;
  const { message } = found;
  const receivedAt = Date.parse(text(field(message, "receivedDateTime")) ?? "");
  const threadId = text(field(message, "conversationId"));
  if (
    text(field(message, "id")) !== messageId ||
    threadId === undefined ||
    Number.isNaN(receivedAt)
  )
    return yield* failure("protocol", "Microsoft sent an answer Avalon Flow couldn't read.");
  const from = field(message, "from");
  const fromAddress = addressOf(from);
  const arrival = {
    messageId,
    threadId,
    receivedAt,
    from: fromAddress === null ? null : nameOf(from),
    fromAddress,
    to: recipients(message, "toRecipients"),
    cc: recipients(message, "ccRecipients"),
    deliveredTo: [...recipients(message, "toRecipients"), ...recipients(message, "ccRecipients")],
    subject: text(field(message, "subject")) ?? "",
    date: text(field(message, "receivedDateTime")) ?? null,
    internetId: text(field(message, "internetMessageId")) ?? null,
    authResults: authResultsOf(message),
    ...automationOf(message),
    hasFile: field(message, "hasAttachments") === true,
  } satisfies MailArrival;
  if (!partHints(arrival)) return arrival;
  const billing = billingHint(arrival);
  if (!arrival.hasFile || billing === undefined || billing.billSubject) return arrival;
  const attachments = yield* messageAttachments(context, url, "name,contentType,isInline");
  const hasBillFile = list(field(attachments, "value")).some(
    (part) =>
      field(part, "@odata.type") === "#microsoft.graph.fileAttachment" &&
      field(part, "isInline") !== true &&
      isCandidateBillFile(text(field(part, "name")), text(field(part, "contentType")), {
        automated: billing.automated,
        subject: arrival.subject,
      }),
  );
  return hasBillFile ? { ...arrival, hasBillFile: true as const } : arrival;
});

const profile = (http: HttpClient.HttpClient, token: string) =>
  api({ http, token }, GRAPH, {
    params: { $select: "displayName,mail,userPrincipalName,proxyAddresses" },
  });
const accountOf = (me: unknown) => {
  const address = text(field(me, "mail")) ?? text(field(me, "userPrincipalName"));
  return address !== undefined && isPlainAddress(address) ? address : null;
};

/**
 * The account's From addresses: its primary one first, then the other addresses its
 * organization gave it. Personal accounts list only their own. Shared mailboxes aren't offered.
 */
const microsoftSendAs = Effect.fn("AvalonMicrosoft.sendAs")(function* (
  http: HttpClient.HttpClient,
  token: string,
) {
  const me = yield* profile(http, token);
  const name = capText(text(field(me, "displayName"))?.trim() ?? "", 200) || null;
  const own = accountOf(me);
  const proxies = list(field(me, "proxyAddresses")).flatMap((entry) => {
    const match = /^smtp:(.+)$/i.exec(text(entry) ?? "");
    const address = match?.[1]?.trim();
    // Routing addresses on onmicrosoft.com exist in every tenant but nobody writes from them.
    return address === undefined || !isPlainAddress(address) || /\.onmicrosoft\.com$/i.test(address)
      ? []
      : [{ address, isDefault: (text(entry) ?? "").startsWith("SMTP:") }];
  });
  const addresses: Array<AvalonMailAddress> = [];
  for (const one of [
    ...(own === null ? [] : [{ address: own, isDefault: true }]),
    ...proxies.toSorted((a, b) => Number(b.isDefault) - Number(a.isDefault)),
  ])
    if (!addresses.some((seen) => seen.address.toLowerCase() === one.address.toLowerCase()))
      addresses.push({ address: one.address, name, isDefault: addresses.length === 0 });
  return addresses.slice(0, 20);
});

/** `In-Reply-To` of a message Avalon built itself, which names the message the reply answers. */
const inReplyToOf = (raw: string) =>
  /^In-Reply-To: *(\S+)\r?$/im.exec(raw.split(/\r?\n\r?\n/)[0] ?? "")?.[1] ?? null;

/** A page of the sent-mail look; it reads on page by page until past the send. */
const SENT_PAGE = 25;

const sentSince = Effect.fn("AvalonMicrosoft.sentSince")(function* (
  http: HttpClient.HttpClient,
  token: string,
  since: number,
  page: string | null,
) {
  const answer = yield* api(
    { http, token },
    page ?? `${GRAPH}/mailFolders/sentitems/messages`,
    page === null
      ? {
          params: {
            $filter: `sentDateTime ge ${iso(since)}`,
            $select: "subject,toRecipients,ccRecipients,sentDateTime",
            $orderby: "sentDateTime desc",
            $top: String(SENT_PAGE),
          },
        }
      : {},
  );
  const messages = field(answer, "value");
  if (!Array.isArray(messages))
    return yield* failure("protocol", "Outlook sent mail could not be listed.");
  const headers = yield* Effect.forEach(
    messages,
    Effect.fnUntraced(function* (message: unknown) {
      const sentAt = Date.parse(text(field(message, "sentDateTime")) ?? "");
      if (
        !Number.isFinite(sentAt) ||
        !Array.isArray(field(message, "toRecipients")) ||
        !Array.isArray(field(message, "ccRecipients"))
      )
        return yield* failure("protocol", "Outlook sent mail headers could not be read.");
      return {
        sentAt,
        to: recipients(message, "toRecipients"),
        cc: recipients(message, "ccRecipients"),
        subject: text(field(message, "subject")) ?? "",
      };
    }),
  );
  return { messages: headers, next: nextPage(answer) };
});

/** Graph takes one request of up to 4 MB: a MIME message goes base64'd in it. */
const REQUEST_BYTES = 4 * 1024 * 1024;
const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4;
/**
 * A file under 3 MB goes in one POST; from 3 MB, through an upload session (Graph's rule, in
 * decimal: under 3,000,000 bytes its base64 and JSON stay under the 4 MB request).
 */
const SESSION_FROM = 3_000_000;
/** Each piece of an upload: under Graph's 4 MB a request, and a multiple of 320 KiB. */
const PIECE_BYTES = 10 * 320 * 1024;

/**
 * A failure before the send itself: nothing left, so the same mail may be confirmed again. With
 * `final`, it is not tried again either, not even after a fresh sign-in.
 */
const notSent = (error: AvalonGatewayError, more = "", final = false) =>
  new AvalonGatewayError({
    reason: final && error.reason === "key_refused" ? "unreachable" : error.reason,
    message: `${error.message}${more}`,
    ...(error.status === undefined ? {} : { status: error.status }),
    ...(error.retryAfter === undefined ? {} : { retryAfter: error.retryAfter }),
    neverLeft: true,
  });
/** Whether a send's refusal is certain: it was answered no, or never left. Else it may have gone. */
const refusedForSure = (error: AvalonGatewayError) =>
  error.neverLeft === true ||
  // A redirect is followed for no send, so it is a no as well.
  error.status === 307 ||
  error.status === 308 ||
  (error.status !== undefined && error.status >= 400 && error.status < 500);

/** Where an Outlook upload goes on from: the start of its first missing range. */
const nextFrom = (answer: unknown) => {
  const [range] = list(field(answer, "nextExpectedRanges"));
  const start = typeof range === "string" ? Number(range.split("-")[0]) : Number.NaN;
  return Number.isSafeInteger(start) && start >= 0 ? start : undefined;
};

/**
 * One file through an upload session, each piece from where Outlook says it stands. The upload
 * URL is its own sign-in: no bearer token, no tracing, never in an error, log or row. A cut-off
 * piece asks the session where it stands, once per place. The draft is read back after.
 */
const uploadFile = Effect.fnUntraced(function* (
  http: HttpClient.HttpClient,
  token: string,
  draft: string,
  file: OutgoingFile,
) {
  const session = yield* api({ http, token }, `${draft}/attachments/createUploadSession`, {
    method: "POST",
    json: {
      AttachmentItem: {
        attachmentType: "file",
        name: file.name,
        size: file.bytes.byteLength,
        contentType: file.mimeType,
      },
    },
  });
  const uploadUrl = text(field(session, "uploadUrl"));
  if (uploadUrl === undefined || !uploadUrl.startsWith("https://"))
    return yield* failure("protocol", `Outlook gave no place to upload ${file.name}.`);
  const total = file.bytes.byteLength;
  // Its words could echo the URL, and its sign-in is the URL's, never the account's: an upload's
  // refusal is said in Avalon Flow's words alone, and never asks for a fresh sign-in.
  const plain = (error: AvalonGatewayError, message: string) =>
    new AvalonGatewayError({
      reason: error.reason === "key_refused" ? "unreachable" : error.reason,
      message,
      ...(error.status === undefined ? {} : { status: error.status }),
      ...(error.retryAfter === undefined ? {} : { retryAfter: error.retryAfter }),
    });
  const lost = failure("protocol", `Outlook lost track of the upload of ${file.name}.`);
  const exchange = (request: HttpClientRequest.HttpClientRequest) =>
    vendorExchange(MICROSOFT, http, request, uploadUrl).pipe(
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.result,
    );
  const asked = new Set<number>();
  let from = 0;
  while (from < total) {
    const to = Math.min(from + PIECE_BYTES, total);
    const piece = HttpClientRequest.put(uploadUrl).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeader("content-range", `bytes ${from}-${to - 1}/${total}`),
      HttpClientRequest.bodyUint8Array(file.bytes.subarray(from, to), "application/octet-stream"),
    );
    const answered = yield* exchange(piece);
    if (answered._tag === "Success") {
      const { status, body } = answered.success;
      const next = nextFrom(body);
      // The last piece is answered 201 Created, its body empty: the session took the file.
      if (to === total && next === undefined && (status === 200 || status === 201)) return;
      if (next === undefined || next <= from || next > total) return yield* lost;
      from = next;
      continue;
    }
    const error = answered.failure;
    const cutOff = error.status === undefined || error.status >= 500 || error.status === 416;
    if (cutOff && !asked.has(from)) {
      asked.add(from);
      const stands = yield* exchange(
        HttpClientRequest.get(uploadUrl).pipe(HttpClientRequest.acceptJson),
      );
      // After the last piece, whatever the session says, the read-back of the draft decides.
      if (stands._tag === "Failure" && to === total) return;
      if (stands._tag === "Failure")
        return yield* plain(
          stands.failure,
          `The upload of ${file.name} to Outlook was cut off, and Outlook couldn't say how much of it arrived.`,
        );
      if (list(field(stands.success.body, "nextExpectedRanges")).length === 0) return;
      const next = nextFrom(stands.success.body);
      if (next === undefined || next >= total) return yield* lost;
      from = next;
      continue;
    }
    return yield* plain(
      error,
      error.status === 413
        ? `Outlook refused ${file.name} as too big (HTTP 413).`
        : error.status === 429
          ? `Outlook asked Avalon Flow to slow down while uploading ${file.name} (429).`
          : error.status === 401 ||
              error.status === 403 ||
              error.status === 404 ||
              error.status === 410
            ? `Outlook no longer took the upload of ${file.name}; its upload window may have closed (HTTP ${error.status}).`
            : cutOff
              ? `The upload of ${file.name} to Outlook stopped twice at the same place.`
              : `Outlook refused the upload of ${file.name} (HTTP ${error.status}).`,
    );
  }
});

/** A file name as Outlook may store it: one Unicode form, no spaces around it. */
const storedName = (name: string) => name.normalize("NFC").trim();

/**
 * What of this send's files the draft doesn't confirm, or undefined when it holds exactly them,
 * each whole. Only file attachments not shown in the body count: a reply draft keeps the
 * answered message's inline pictures. Outlook lists a stored file a little over its bytes.
 */
const holdsFiles = Effect.fnUntraced(function* (
  context: Pick<MailContext, "http" | "token">,
  draft: string,
  files: ReadonlyArray<OutgoingFile>,
) {
  const held: Array<{ readonly name: string; readonly size: number }> = [];
  let url = `${draft}/attachments`;
  let whole = false;
  const seen = new Set<string>([url]);
  // Inline pictures ride along, so pages are followed to the end, never cut short.
  while (!whole) {
    const answer = yield* api(
      context,
      url,
      seen.size === 1 ? { params: { $select: "name,size,isInline" } } : {},
    );
    for (const one of list(field(answer, "value"))) {
      if (field(one, "isInline") === true) continue;
      if (field(one, "@odata.type") !== "#microsoft.graph.fileAttachment") {
        held.push({ name: text(field(one, "name")) ?? "", size: -1 });
        continue;
      }
      const size = field(one, "size");
      held.push({
        name: storedName(text(field(one, "name")) ?? ""),
        size: typeof size === "number" ? size : -1,
      });
    }
    const next = nextPage(answer);
    if (next === null) whole = true;
    else if (seen.has(next))
      return yield* failure(
        "protocol",
        "Outlook repeated a page while checking the draft's files.",
      );
    else {
      seen.add(next);
      url = next;
    }
  }
  const byName = (a: { readonly name: string }, b: { readonly name: string }) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  const wanted = files
    .map((file) => ({ name: storedName(file.name), shown: file.name, size: file.bytes.byteLength }))
    .toSorted((a, b) => byName(a, b) || a.size - b.size);
  const got = held.toSorted((a, b) => byName(a, b) || a.size - b.size);
  const unconfirmed = wanted.filter(
    (file, at) => got[at]?.name !== file.name || (got[at]?.size ?? -1) < file.size,
  );
  if (got.length === wanted.length && unconfirmed.length === 0) return undefined;
  return {
    names: (unconfirmed.length === 0 ? wanted : unconfirmed).map((file) => file.shown),
    more: got.length > wanted.length,
  };
});

/**
 * A draft, filled, read back and then sent. Anything short of every file whole on it removes the
 * draft and sends nothing. A refusal for sure removes it too, so nothing waits in Drafts to go
 * later; a send that may have gone leaves it, for the look in Sent to settle. A draft that could
 * not be removed is said, and that send is never tried again, so no second draft joins it.
 */
const sendDraft = Effect.fnUntraced(function* (
  http: HttpClient.HttpClient,
  token: string,
  id: string,
  files: ReadonlyArray<OutgoingFile>,
) {
  const context = { http, token };
  const draft = `${GRAPH}/messages/${encodeURIComponent(id)}`;
  const removed = api(context, draft, { method: "DELETE" }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  const unsent = (error: AvalonGatewayError, more: string) =>
    Effect.flatMap(removed, (gone) =>
      Effect.fail(notSent(error, gone ? more : `${more}${LEFT_DRAFT}`, !gone)),
    );
  if (files.length > 0) {
    yield* attachAll(http, token, id, files).pipe(
      Effect.catch((error) => unsent(error, " Nothing was sent.")),
    );
    const short = yield* holdsFiles(context, draft, files).pipe(
      Effect.catch((error) =>
        unsent(error, " Avalon Flow couldn't check the draft's files, so nothing was sent."),
      ),
    );
    if (short !== undefined)
      return yield* unsent(
        failure(
          "protocol",
          short.more
            ? "Avalon Flow couldn't confirm this mail's files on its Outlook draft: it held more files than the card."
            : `Avalon Flow couldn't confirm this mail's files on its Outlook draft (${short.names.join(", ")}).`,
        ),
        " Nothing was sent.",
      );
  }
  yield* api(context, `${draft}/send`, { method: "POST" }).pipe(
    Effect.catch((error) =>
      refusedForSure(error)
        ? Effect.flatMap(removed, (gone) =>
            Effect.fail(gone ? error : notSent(error, LEFT_DRAFT, true)),
          )
        : // It may have gone; if not, its draft is still there, and the person hears of it.
          Effect.fail(
            new AvalonGatewayError({
              reason: error.reason,
              message: `${error.message}${MAYBE_DRAFT}`,
              ...(error.status === undefined ? {} : { status: error.status }),
              ...(error.retryAfter === undefined ? {} : { retryAfter: error.retryAfter }),
              ...(error.said === undefined ? {} : { said: error.said }),
            }),
          ),
    ),
  );
});

/** Each file onto a draft: whole under 3 MB, else through an upload session. */
const attachAll = (
  http: HttpClient.HttpClient,
  token: string,
  id: string,
  files: ReadonlyArray<OutgoingFile>,
) =>
  Effect.forEach(
    files,
    (file) =>
      file.bytes.byteLength < SESSION_FROM
        ? api({ http, token }, `${GRAPH}/messages/${encodeURIComponent(id)}/attachments`, {
            method: "POST",
            json: {
              "@odata.type": "#microsoft.graph.fileAttachment",
              name: file.name,
              contentType: file.mimeType,
              contentBytes: Buffer.from(
                file.bytes.buffer,
                file.bytes.byteOffset,
                file.bytes.byteLength,
              ).toString("base64"),
            },
          })
        : uploadFile(http, token, `${GRAPH}/messages/${encodeURIComponent(id)}`, file),
    { discard: true },
  );

/**
 * A new message goes as a draft, then is sent; a reply goes through the answered message's own
 * reply, so Outlook keeps it in the conversation. Both take the message whole, as MIME. A mail
 * past one Graph request goes as a draft of its text, then each file (a large one through an
 * upload session), then the send: learn.microsoft.com/graph/outlook-large-attachments.
 */
const sendMessage = Effect.fn("AvalonMicrosoft.sendMessage")(function* (
  http: HttpClient.HttpClient,
  token: string,
  message: OutgoingMail,
) {
  const context = { http, token };
  const apart =
    message.apart !== undefined &&
    message.apart.files.length > 0 &&
    base64Length(message.size.mime) > REQUEST_BYTES
      ? message.apart
      : undefined;
  const answered =
    message.threadId === null
      ? undefined
      : yield* Effect.gen(function* () {
          const inReplyTo = inReplyToOf(message.apart?.bare ?? message.raw);
          const found =
            inReplyTo === null
              ? undefined
              : yield* api(context, `${GRAPH}/messages`, {
                  params: {
                    $filter: `internetMessageId eq ${odata(inReplyTo)}`,
                    $select: "id,conversationId",
                    $top: "1",
                  },
                });
          const target = list(field(found, "value")).find(
            (one) => text(field(one, "conversationId")) === message.threadId,
          );
          const id = text(field(target, "id"));
          if (id === undefined)
            return yield* failure(
              "protocol",
              "Avalon Flow couldn't find the message this reply answers.",
            );
          return id;
        }).pipe(
          // Only a look so far: nothing can have gone.
          Effect.mapError((error) => notSent(error, " Nothing was sent.")),
        );
  if (answered !== undefined && apart === undefined) {
    yield* api(context, `${GRAPH}/messages/${encodeURIComponent(answered)}/reply`, {
      method: "POST",
      mime: message.raw,
    });
    return { messageId: null, threadId: message.threadId, eventId: null };
  }
  // A new mail goes as a draft first, so its conversation is known for a later reply in it.
  // Making a draft sends nothing; with no clear answer, a draft may still be there.
  const draft = yield* api(
    context,
    answered === undefined
      ? `${GRAPH}/messages`
      : `${GRAPH}/messages/${encodeURIComponent(answered)}/createReply`,
    { method: "POST", mime: apart === undefined ? message.raw : apart.bare },
  ).pipe(
    Effect.mapError((error) =>
      notSent(
        error,
        error.status === undefined || error.status >= 500
          ? ` Nothing was sent.${UNSEEN_DRAFT}`
          : " Nothing was sent.",
      ),
    ),
  );
  const id = text(field(draft, "id"));
  // The id is deleted if the send can't go: it must be this new draft, never the answered mail.
  if (!id || id === answered || field(draft, "isDraft") === false)
    return yield* failure("protocol", "Microsoft didn't keep the mail to send.").pipe(
      Effect.mapError((error) => notSent(error, " Nothing was sent.")),
    );
  yield* sendDraft(http, token, id, apart === undefined ? [] : apart.files);
  return {
    messageId: null,
    threadId: text(field(draft, "conversationId")) ?? message.threadId,
    eventId: null,
  };
});

/** Times go as the exact instant in UTC, so no zone name needs translating for Outlook. */
const utc = (when: string) => ({
  dateTime: iso(Date.parse(when)).replace(/(?:\.000)?Z$/, ""),
  timeZone: "UTC",
});

/**
 * Outlook sends invitations itself when an event with attendees is saved (Graph v1.0 has no
 * sendUpdates=none parameter). Solo writes omit attendees and guard updates with If-Match.
 */
const saveEvent = Effect.fn("AvalonMicrosoft.saveEvent")(function* (
  http: HttpClient.HttpClient,
  token: string,
  event: MailEvent,
) {
  const base = calendarBase(event.calendarId);
  const times = yield* calendarTimes(event);
  const body = {
    subject: event.title,
    start: utc(times.start),
    end: utc(times.end),
    ...(event.location === null ? {} : { location: { displayName: event.location } }),
    ...(event.notes === null ? {} : { body: { contentType: "text", content: event.notes } }),
    ...(savesGuests(event)
      ? {
          attendees: event.invitees.map((address) => ({
            emailAddress: { address },
            type: "required",
          })),
        }
      : {}),
  };
  const saved = yield* api(
    { http, token },
    event.eventId === null
      ? `${base}/events`
      : `${base}/events/${encodeURIComponent(event.eventId)}`,
    {
      method: event.eventId === null ? "POST" : "PATCH",
      json: body,
      ...((event.solo || savesGuests(event)) && event.eventId !== null && event.revision != null
        ? { revision: event.revision }
        : {}),
    },
  );
  return { messageId: null, threadId: null, eventId: text(field(saved, "id")) ?? event.eventId };
});

const THREAD_CURSOR_SEEN_MAX = 200;
const THREAD_CONTINUATION_PAGES = 4;
const ThreadCursor = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    seen: Schema.Array(Schema.String),
  }),
);
const readThreadCursor = Schema.decodeOption(ThreadCursor);
const writeThreadCursor = Schema.encodeSync(ThreadCursor);

const decodeThreadPage = (pageToken: string | undefined, first: string) => {
  if (pageToken === undefined)
    return { url: first, first: true, seen: [] as ReadonlyArray<string> };
  const decoded = Option.getOrUndefined(readThreadCursor(pageToken));
  return decoded === undefined
    ? { url: pageToken, first: false, seen: [] as ReadonlyArray<string> }
    : { url: decoded.url, first: false, seen: decoded.seen.slice(-THREAD_CURSOR_SEEN_MAX) };
};

const microsoft: MailVendor = {
  preset: "microsoft",
  name: MICROSOFT.name,
  mailService: "Outlook",
  sendsThroughDrafts: true,
  attachmentBytes: 25 * 1024 * 1024,
  // A mail past one request goes with its files apart: then only its text is one request.
  messageBytes: REQUEST_BYTES,
  postedBytes: ({ mime, bare }) =>
    base64Length(mime) <= REQUEST_BYTES
      ? { bytes: base64Length(mime), files: true }
      : { bytes: base64Length(bare), files: false },
  calendarService: "Outlook Calendar",
  refused: MICROSOFT.refused,
  words: {
    account: "this Outlook account",
    threads: "conversations",
    thread: "Outlook conversation",
    aThread: "an Outlook conversation",
    sameThread: "conversation",
    search:
      "Outlook search words, for example from:ana@example.com subject:invoice received>=2026-11-01",
    calendarEvents: "this account's Outlook calendar events",
    calendar: "Outlook calendar",
    mainCalendar: "the account's main calendar",
    inviter: "Outlook",
  },
  signIn: {
    server: MICROSOFT_SERVER,
    scope: MICROSOFT_SCOPES,
    extra: { prompt: "select_account" },
  },
  canSend,
  readsCalendar: microsoftReadsCalendar,
  suppressesCalendarNotices: false,
  threads: Effect.fn("AvalonMicrosoft.threads")(function* (context, page) {
    const firstUrl =
      page.query === null ? `${GRAPH}/mailFolders/inbox/messages` : `${GRAPH}/messages`;
    const initial = page.headersOnly
      ? { ...pageOr(page.pageToken, firstUrl), seen: [] as ReadonlyArray<string> }
      : decodeThreadPage(page.pageToken, firstUrl);
    const firstParams = {
      $select: page.headersOnly ? "id,conversationId,from,receivedDateTime" : SUMMARY,
      // Match Graph's page size to page.max so conversations are never sliced off before nextLink.
      $top: String(Math.min(page.max, 75)),
      ...(page.query === null
        ? { $orderby: "receivedDateTime desc" }
        : { $search: `"${page.query.replace(/[\\"]/g, (char) => `\\${char}`)}"` }),
    };

    if (page.headersOnly) {
      const answer = yield* api(context, initial.url, {
        params: initial.first ? firstParams : {},
      });
      return {
        threads: conversations(list(field(answer, "value")), Infinity),
        nextPage: nextPage(answer),
      };
    }

    const priorSeen = new Set<string>(initial.seen);
    const seenOrder = [...initial.seen];
    const visitedUrls = new Set<string>([initial.url]);
    let url = initial.url;
    let first = initial.first;
    let next: string | null = null;
    let collected: Array<Array<MailMessage>> = [];

    for (let step = 0; step < THREAD_CONTINUATION_PAGES; step += 1) {
      const answer = yield* api(context, url, { params: first ? firstParams : {} });
      first = false;
      const unseenMessages = list(field(answer, "value")).filter((message) => {
        const id = text(field(message, "conversationId"));
        return id !== undefined && !priorSeen.has(id);
      });
      collected = conversations(unseenMessages, Infinity);
      for (const thread of collected) {
        const id = thread[0]?.threadId;
        if (id && !priorSeen.has(id)) {
          priorSeen.add(id);
          seenOrder.push(id);
        }
      }
      next = nextPage(answer);
      if (next !== null && visitedUrls.has(next))
        return yield* failure("protocol", "Outlook repeated a page while listing mail.");
      if (collected.length > 0 || next === null) break;
      visitedUrls.add(next);
      url = next;
    }

    return {
      threads: collected,
      nextPage:
        next === null
          ? null
          : writeThreadCursor({ url: next, seen: seenOrder.slice(-THREAD_CURSOR_SEEN_MAX) }),
    };
  }),
  attachment: attachmentOf,
  message: singleMessage,
  thread: conversation,
  agenda: (context, { from, to }) =>
    agendaPages((next) =>
      api(context, next ?? `${GRAPH}/calendarView`, {
        prefer: UTC,
        ...(next === null
          ? {
              params: {
                startDateTime: from,
                endDateTime: to,
                $top: String(AGENDA_PAGE),
                $select:
                  "id,subject,start,end,isAllDay,type,webLink,isCancelled,originalStartTimeZone",
              },
            }
          : {}),
      }).pipe(
        Effect.map((page) => ({
          events: list(field(page, "value")).flatMap(agendaEvent),
          next: nextPage(page),
        })),
      ),
    ),
  events: (context, query) => {
    const pageUrl = query.pageToken === undefined ? undefined : calendarPageUrl(query.pageToken);
    if (query.pageToken !== undefined && pageUrl === undefined)
      return failure("protocol", "That page link isn't one Avalon Flow gave.");
    const at = pageOr(pageUrl, `${calendarBase(query.calendarId)}/calendarView`);
    return api(context, at.url, {
      params: at.first
        ? {
            startDateTime: query.timeMin,
            endDateTime: query.timeMax,
            $select: EVENT_FIELDS,
            $orderby: "start/dateTime",
            $top: String(query.max),
          }
        : {},
      prefer: UTC,
    }).pipe(
      Effect.map((answer) => {
        // calendarView has no word search, so words match what each event shows.
        const words = (query.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
        return {
          events: list(field(answer, "value"))
            .filter((event) => {
              const shown = [
                text(field(event, "subject")),
                text(field(event, "location", "displayName")),
                text(field(event, "bodyPreview")),
              ]
                .join(" ")
                .toLowerCase();
              return words.every((word) => shown.includes(word));
            })
            .map(eventOf),
          nextPage: nextPage(answer),
        };
      }),
    );
  },
  event: (context, calendarId, eventId) =>
    api(context, `${calendarBase(calendarId)}/events/${encodeURIComponent(eventId)}`, {
      prefer: `${UTC}, outlook.body-content-type="html"`,
    }).pipe(Effect.map(eventOf)),
  seriesInstances: Effect.fn("AvalonMicrosoft.seriesInstances")(
    function* (context, calendarId, eventId, master) {
      if (master.seriesWindow == null) return { events: [], complete: false };
      const baseUrl = `${calendarBase(calendarId)}/events/${encodeURIComponent(eventId)}/instances`;
      const events: Array<MailCalendarEvent> = [];
      let url: string | null = baseUrl;
      for (let page = 0; page < SERIES_INSTANCE_MAX_PAGES && url !== null; page++) {
        const answer = yield* api(context, url, {
          ...(page === 0
            ? {
                params: {
                  startDateTime: master.seriesWindow.start,
                  endDateTime: master.seriesWindow.end,
                  $select: EVENT_FIELDS,
                  $top: "100",
                },
              }
            : {}),
          prefer: UTC,
        });
        for (const item of list(field(answer, "value"))) {
          events.push(eventOf(item));
        }
        url = nextPage(answer);
      }
      return url === null ? { events, complete: true } : { events: [], complete: false };
    },
  ),
  calendarName: (context, calendarId) =>
    api(context, calendarId === "primary" ? `${GRAPH}/calendar` : calendarBase(calendarId)).pipe(
      Effect.map((calendar) => text(field(calendar, "name")) ?? null),
    ),
  isOwnedUnsharedCalendar: Effect.fn("AvalonMicrosoft.isOwnedUnsharedCalendar")(
    function* (context, calendarId) {
      if (calendarId === "primary") return true;
      const cal = yield* api(context, calendarBase(calendarId));
      if (field(cal, "isDefaultCalendar") === true) return true;
      if (field(cal, "isShared") === true || field(cal, "isSharedWithMe") === true) return false;
      if (field(cal, "canShare") !== true) return false;
      const ownerAddress = text(field(cal, "owner", "address"));
      if (ownerAddress === undefined || !isPrimaryAccount(context.mailbox, ownerAddress))
        return false;
      const permissions = yield* api(context, `${calendarBase(calendarId)}/calendarPermissions`);
      if (nextPage(permissions) !== null) return false;
      const entries = field(permissions, "value");
      if (!Array.isArray(entries)) return false;
      for (const entry of entries) {
        if (text(field(entry, "role")) === "none") continue;
        const addr = addressOf(entry);
        if (addr === null || !isPrimaryAccount(context.mailbox, addr)) return false;
      }
      return true;
    },
  ),
  activity: (context, since, cursor) =>
    Effect.all({
      mail: inboxSince(context, since),
      calendar: calendarChanges(context, since, cursor),
    }).pipe(
      Effect.map(({ mail, calendar }) => ({
        threads: mail.threads,
        events: calendar.events,
        cursor: calendar.cursor,
        ...(mail.until === undefined ? {} : { until: mail.until }),
      })),
    ),
  mailStart: inboxStart,
  changes: inboxChanges,
  arrival: arrivalOf,
  account: (http, token) => profile(http, token).pipe(Effect.map(accountOf)),
  sendAs: microsoftSendAs,
  sentSince,
  sendMessage,
  saveEvent,
  deleteEvent: (http, token, { calendarId, eventId, revision }) =>
    api({ http, token }, `${calendarBase(calendarId)}/events/${encodeURIComponent(eventId)}`, {
      method: "DELETE",
      revision,
    }).pipe(Effect.as({ messageId: null, threadId: null, eventId })),
  declineEvent: (http, token, { calendarId, eventId, revision }) =>
    api(
      { http, token },
      `${calendarBase(calendarId)}/events/${encodeURIComponent(eventId)}/decline`,
      {
        method: "POST",
        revision,
        json: { sendResponse: true },
      },
    ).pipe(Effect.as({ messageId: null, threadId: null, eventId })),
};

/** Outlook mail and calendar, for work or school and personal Microsoft accounts. */
export const microsoftMail = mailProvider(microsoft);
