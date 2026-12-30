import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonRepeatRule } from "@t3tools/contracts/avalonMoney";
import { AvalonTrigger } from "@t3tools/contracts/avalonTriggers";
import {
  AvalonRecordId,
  type AvalonPartyKind,
  type AvalonRecord,
  type AvalonRecordCategory,
  type AvalonRecordDetail,
  type AvalonRecordLink,
  type AvalonRecordSide,
  type AvalonRecordState,
  type AvalonWorkActor,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts/avalonWork";
import { MINUTE_MS } from "../durations.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { dayIn } from "./money.ts";
import { fieldList, isBuiltIn, listNameOf, parseFields } from "./lists.ts";
import { iso } from "../dayText.ts";
export { iso } from "../dayText.ts";

/** The plain rows behind `AvalonRecords`: reads and the shapes they decode into. No writes here. */

export type Principal = AvalonWorkPrincipal;

export type Actor = AvalonWorkActor;

export type RecordRow = {
  readonly listMoneyVisible?: number;
  readonly orgId: string;
  readonly recordId: string;
  readonly registerId: string;
  readonly key: string;
  readonly title: string;
  readonly state: AvalonRecordState;
  readonly waitingOnKind: "person" | "agent" | null;
  readonly waitingOnId: string | null;
  readonly ownerKind: "person" | "agent";
  readonly ownerId: string;
  readonly side: AvalonRecordSide;
  /** A Work category, or a client's kind. */
  readonly category: string | null;
  readonly dueAt: number | null;
  readonly dueAllDay: number;
  readonly sensitive: number;
  /** The owner shared it with the team (`teamView.ts`). */
  readonly teamShared: number;
  readonly confirmed: number;
  readonly notes: string;
  /** The person whose words the title and the notes are (`AvalonRecords` sets them on each write). */
  readonly titleBy: string | null;
  readonly notesBy: string | null;
  readonly rev: number;
  readonly sourceChatId: string | null;
  readonly sourceMessageId: string | null;
  readonly createdByKind: "person" | "agent" | "system";
  readonly createdById: string | null;
  readonly assignedBy: string | null;
  readonly assignedByAgent: string | null;
  readonly assignedAt: number | null;
  /** Who handed it back to its holder, and when, until it is given again or closed. */
  readonly handedBackKind: "person" | "agent" | null;
  readonly handedBackId: string | null;
  readonly handedBackAt: number | null;
  /** The person who marked it private, while it is (`teamView.ts`). */
  readonly markedBy: string | null;
  readonly originKey: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly closedAt: number | null;
  readonly partyId: string | null;
  readonly projectId: string | null;
  readonly repo: string | null;
  readonly fieldsJson: string;
  readonly working: number;
  readonly pullUrl: string | null;
  readonly partyKey: string | null;
  readonly partyTitle: string | null;
  readonly partyCategory: string | null;
  readonly projectKey: string | null;
  readonly projectTitle: string | null;
  /** Its client, its project or its project's client is labelled sensitive. */
  readonly inheritedSensitive: number;
  readonly amountMinor: number | null;
  readonly currency: string | null;
  readonly dateAt: number | null;
  readonly dateAllDay: number;
  readonly repeatJson: string | null;
  /** A task's checklist (`stepsOf`), and whether someone marked it urgent. */
  readonly stepsJson: string | null;
  readonly urgent: number | null;
  /** Payments not voided, in its own currency. */
  readonly paid: number;
  readonly credited?: number;
  /** Of `paid`, tax withheld or a credit note, rather than cash paid in. */
  readonly withheld: number;
  /** Its list's entries are paid over time: Invoices, or a list whose definition says so. */
  readonly takesPayments: number;
  /** An issued invoice's due as its reader may know it (`invoiceDayColumns`); Money's list only. */
  readonly invoiceDueAt?: number | null;
  /** A paid invoice's last payment day, not voided nor a credit; Money's list only. */
  readonly paidOn?: string | null;
};

export const ownerOnly = new AvalonChatError({
  reason: "not_allowed",
  message: REFUSAL_WORDS.ownerOnlyWork,
});

export const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Work is unavailable right now. Try again.",
});

export const notFound = (key: string) =>
  new AvalonChatError({ reason: "not_found", message: `No entry ${key.slice(0, 40)} in Work.` });

const isChatError = Schema.is(AvalonChatError);

/** A Work read or write that failed for any reason but a refusal: logged, and "unavailable". */
export function workFailure<A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, AvalonChatError, R> {
  return effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Avalon Work failed", { errorTag: error._tag }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );
}

const isClosed = (state: AvalonRecordState) => state === "done" || state === "dropped";

export const principal = (kind: string | null, id: string | null): Principal | null =>
  id === null
    ? null
    : kind === "person"
      ? { _tag: "person", personId: AvalonPersonId.make(id) }
      : kind === "agent"
        ? { _tag: "agent", agentId: AvalonAgentId.make(id) }
        : null;

export const principalId = (who: Principal) => (who._tag === "person" ? who.personId : who.agentId);

export const samePrincipal = (left: Principal | null, right: Principal | null) =>
  left === null || right === null
    ? left === right
    : left._tag === right._tag && principalId(left) === principalId(right);

export const actorOf = (kind: string, id: string | null): Actor =>
  kind === "system" ? { _tag: "system" } : (principal(kind, id) ?? { _tag: "system" });

/**
 * A suggestion: an entry nobody with the right has kept, whatever it holds now. Its money is owed,
 * due, received or spent nowhere until the owner or a co-owner keeps it; as work or a date it is
 * still there. `AvalonRecords` alone decides the flag (`keepsAsked`).
 */
const isSuggestion = (row: { readonly confirmed: number }) => row.confirmed === 0;

const pullNumber = (url: string) => {
  const found = /\/pull\/(\d+)(?:[/?#]|$)/.exec(url)?.[1];
  return found === undefined ? undefined : Number.parseInt(found, 10);
};

const WORK_CATEGORIES: ReadonlyArray<string> = ["task", "issue", "obligation"];

/** A client's category says whether it is one we sell to or buy from. */
const partyKind = (category: string | null): AvalonPartyKind =>
  category === "vendor" ? "vendor" : "client";

const refOf = (recordId: string | null, key: string | null, title: string | null) =>
  recordId === null || key === null || title === null
    ? undefined
    : { recordId: AvalonRecordId.make(recordId), key, title: title as AvalonRecord["title"] };

/**
 * Whether an entry is late at `now`. In Money's own invoice list (`invoiceDayColumns`) an invoice
 * is as Overdue counts it (`overdueInvoice`): issued, kept, a balance left, past its due as the
 * reader may know it. A draft is owed by nobody. Every other read keeps its own due date's rule.
 */
const lateAt = (row: RecordRow, now: number) => {
  if (row.registerId !== "invoices" || row.invoiceDueAt === undefined)
    return row.dueAt !== null && row.dueAt < now && !isClosed(row.state);
  return (
    row.state === "waiting" &&
    row.confirmed === 1 &&
    row.amountMinor !== null &&
    row.amountMinor > row.paid &&
    row.invoiceDueAt !== null &&
    row.invoiceDueAt < now
  );
};

export const toRecord = (row: RecordRow, now: number, showMoney = true): AvalonRecord => {
  const number = row.pullUrl === null ? undefined : pullNumber(row.pullUrl);
  const ref = refOf(row.partyId, row.partyKey, row.partyTitle);
  const party = ref === undefined ? undefined : { ...ref, kind: partyKind(row.partyCategory) };
  const project = refOf(row.projectId, row.projectKey, row.projectTitle);
  return {
    recordId: AvalonRecordId.make(row.recordId),
    orgId: row.orgId as AvalonOrgId,
    key: row.key,
    title: row.title as AvalonRecord["title"],
    state: row.state,
    ...(row.registerId === "work" &&
    row.state === "dropped" &&
    parseFields(row.fieldsJson).mistaken === "yes"
      ? { mistaken: true as const }
      : {}),
    waitingOn: row.state === "waiting" ? principal(row.waitingOnKind, row.waitingOnId) : null,
    owner: principal(row.ownerKind, row.ownerId) ?? {
      _tag: "agent",
      agentId: AvalonAgentId.make(row.ownerId),
    },
    category:
      row.category !== null && WORK_CATEGORIES.includes(row.category)
        ? (row.category as AvalonRecordCategory)
        : null,
    side: row.side,
    dueAt: row.dueAt === null ? null : iso(row.dueAt),
    dueAllDay: row.dueAllDay === 1,
    late: lateAt(row, now),
    confirmed: row.confirmed === 1,
    sensitive: row.sensitive === 1,
    working: row.working === 1,
    pullRequest: row.pullUrl === null || number === undefined ? null : { url: row.pullUrl, number },
    rev: row.rev,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    closedAt: row.closedAt === null ? null : iso(row.closedAt),
    ...(party === undefined ? {} : { party }),
    ...(project === undefined ? {} : { project }),
    ...(row.repo === null ? {} : { repo: row.repo }),
    ...(row.inheritedSensitive === 1 ? { sensitiveInherited: true as const } : {}),
    ...(row.teamShared === 1 ? { shared: true as const } : {}),
    ...givenOf(row),
    ...handedBackOf(row),
    ...(row.sensitive === 1 && row.markedBy !== null
      ? { markedBy: AvalonPersonId.make(row.markedBy) }
      : {}),
    ...moneyOf(row, showMoney),
    ...listNameOf(row.registerId),
    ...stepsCount(row),
    ...(row.registerId === "work" && row.urgent === 1 ? { urgent: true as const } : {}),
    ...alsoOnShown(row),
  };
};

/** `person:<id>` or `agent:<id>`, as a list of people in an entry's fields stores one. */
const storedPrincipal = (text: string) => {
  const at = text.indexOf(":");
  return at < 1 || at === text.length - 1 ? null : principal(text.slice(0, at), text.slice(at + 1));
};

/** Who is on a task besides its holder (`fields.alsoOn`), in the order they were put on it. */
const alsoOnOf = (row: Pick<RecordRow, "registerId" | "fieldsJson">) => {
  if (row.registerId !== "work" || !row.fieldsJson.includes('"alsoOn"')) return [];
  return fieldList(parseFields(row.fieldsJson), "alsoOn").flatMap((text) => {
    const who = storedPrincipal(text);
    return who === null ? [] : [who];
  });
};

const alsoOnShown = (row: RecordRow) => {
  const alsoOn = alsoOnOf(row);
  return alsoOn.length === 0 ? {} : { alsoOn };
};

/** A task's steps as stored: in order, each its words and whether it is ticked. */
const StepsJson = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ title: Schema.String, done: Schema.Boolean })),
);

const decodeSteps = Schema.decodeUnknownOption(StepsJson);

const stepsOf = (row: Pick<RecordRow, "registerId" | "stepsJson">) =>
  row.registerId !== "work" || row.stepsJson === null
    ? []
    : Option.getOrElse(decodeSteps(row.stepsJson), () => []);

const stepsCount = (row: RecordRow) => {
  const steps = stepsOf(row);
  return steps.length === 0
    ? {}
    : { steps: { done: steps.filter((step) => step.done).length, of: steps.length } };
};

/** Who gave a task to whoever holds it now, when that is someone else. */
const givenOf = (row: RecordRow): { readonly givenBy?: AvalonWorkPrincipal } => {
  if (row.registerId !== "work") return {};
  const by: AvalonWorkPrincipal | null =
    row.assignedBy !== null
      ? { _tag: "person", personId: AvalonPersonId.make(row.assignedBy) }
      : row.assignedByAgent !== null
        ? { _tag: "agent", agentId: AvalonAgentId.make(row.assignedByAgent) }
        : null;
  return by === null ||
    (by._tag === row.ownerKind && (by._tag === "person" ? by.personId : by.agentId) === row.ownerId)
    ? {}
    : { givenBy: by };
};

const handedBackOf = (row: RecordRow) => {
  if (
    row.registerId !== "work" ||
    isClosed(row.state) ||
    row.handedBackAt === null ||
    row.handedBackId === null
  )
    return {};
  const by: AvalonWorkPrincipal =
    row.handedBackKind === "agent"
      ? { _tag: "agent", agentId: AvalonAgentId.make(row.handedBackId) }
      : { _tag: "person", personId: AvalonPersonId.make(row.handedBackId) };
  return { handedBack: { by, at: iso(row.handedBackAt) } };
};

/** Its amount, own date and repeat; in a defined list, the list, its category and a balance. */
const moneyOf = (row: RecordRow, showMoney: boolean) => {
  const amount = showMoney ? amountOf(row) : undefined;
  const repeat = repeatOf(row.repeatJson);
  const tds = row.withheld - (row.credited ?? 0);
  return {
    ...(isBuiltIn(row.registerId) ? {} : { list: row.registerId }),
    ...(row.category === null || isBuiltIn(row.registerId) ? {} : { listCategory: row.category }),
    ...(amount === undefined ? {} : { amount }),
    ...(row.dateAt === null ? {} : { dateAt: iso(row.dateAt), dateAllDay: row.dateAllDay === 1 }),
    ...(repeat === undefined ? {} : { repeat: repeat.rule }),
    // A suggestion owes and has received nothing yet; its old payments are only history.
    ...(amount === undefined || row.takesPayments !== 1 || isSuggestion(row)
      ? {}
      : {
          balance: { minor: Math.max(amount.minor - row.paid, 0), currency: amount.currency },
          received: { minor: row.paid - row.withheld, currency: amount.currency },
          ...(tds === 0 ? {} : { tdsDeducted: { minor: tds, currency: amount.currency } }),
        }),
  };
};

const amountOf = (row: RecordRow) =>
  row.amountMinor === null || row.currency === null
    ? undefined
    : { minor: row.amountMinor, currency: row.currency };

// Only a clock moved through a daylight gap needs a reminder of its original time.
const RepeatClock = Schema.Struct({ hour: Schema.Int, minute: Schema.Int, second: Schema.Int });

/** A repeat rule as stored, with the day of the month each date keeps. */
export const StoredRepeat = Schema.Struct({
  rule: AvalonRepeatRule,
  dueDay: Schema.optional(Schema.Int),
  dateDay: Schema.optional(Schema.Int),
  dueClock: Schema.optional(RepeatClock),
  dateClock: Schema.optional(RepeatClock),
});

export type StoredRepeat = typeof StoredRepeat.Type;

const RepeatJson = Schema.fromJsonString(StoredRepeat);

const decodeRepeat = Schema.decodeUnknownOption(RepeatJson);

const repeatOf = (json: string | null) =>
  json === null ? undefined : Option.getOrUndefined(decodeRepeat(json));

const numberText = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/**
 * An entry as text agents read names it: its issued number, as people see it, then the key its
 * tools take, "INV/26-27/004 (INV-1)"; the key alone until it has one.
 */
export const recordName = (key: string, number: unknown) => {
  const issued = numberText(number);
  return issued === undefined ? key : `${issued} (${key})`;
};

export type FieldChange = {
  readonly field: string;
  readonly from: string | null;
  readonly to: string | null;
  /** What `from` and `to` read as at the change, such as a deal's stage names for their ids. */
  readonly names?: { readonly from: string | null; readonly to: string | null };
};

export const parseChanges = (json: string): ReadonlyArray<FieldChange> => {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as ReadonlyArray<FieldChange>) : [];
  } catch {
    return [];
  }
};

/**
 * A record's chat links as `personId` may follow them, by the rule a chat opens by (an active
 * member). A chat they can't open keeps no id or label, only the
 * agent it was with; a source in one is not theirs.
 */
export const chatLinksFor = Effect.fn("AvalonRecords.chatLinksFor")(function* <
  A extends {
    readonly links: ReadonlyArray<AvalonRecordLink>;
    readonly source?: AvalonRecordDetail["source"];
  },
>(orgId: AvalonOrgId, personId: AvalonPersonId, detail: A) {
  const chatIds = [
    ...new Set([
      ...detail.links.flatMap((link) =>
        link.kind === "message" && link.chatId !== null ? [link.chatId] : [],
      ),
      ...(detail.source?.chatId == null ? [] : [detail.source.chatId]),
    ]),
  ];
  if (chatIds.length === 0) return detail;
  const sql = yield* SqlClient.SqlClient;
  // `me` binds the reader once, so the owner-level rule reads trusted column names.
  const rows = yield* sql<{ chatId: string; open: number; agent: string | null }>`
    SELECT c.chat_id AS "chatId",
      EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'person' AND m.person_id = me.person_id AND m.left_at IS NULL) AS open,
      (SELECT CASE WHEN COUNT(DISTINCT a.agent_id) = 1 THEN MIN(a.display_name) END
        FROM avalon_chat_members m JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
        WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'agent') AS agent
    FROM avalon_chats c, (SELECT ${orgId} AS org_id, ${personId} AS person_id) me
    WHERE c.org_id = ${orgId} AND c.chat_id IN ${sql.in(chatIds)}
    ORDER BY c.chat_id`;
  const chats = new Map(rows.map((row) => [row.chatId, row]));
  const opens = (chatId: string) => chats.get(chatId)?.open === 1;
  return {
    ...detail,
    links: detail.links.map((link): AvalonRecordLink =>
      link.kind !== "message" || link.chatId === null || opens(link.chatId)
        ? link
        : {
            ...link,
            chatId: null,
            label: null,
            closedChat: { agent: chats.get(link.chatId)?.agent ?? null },
          },
    ),
    ...(detail.source?.chatId == null || opens(detail.source.chatId)
      ? {}
      : { source: { chatId: null, messageId: null } }),
  };
});

const decodeOwnerZone = Schema.decodeUnknownOption(AvalonTrigger.fields.timeZone);

/** The zone Avalon uses until the owner sets one: the host's, whose clock check-ins run on. */
const unsetOwnerZone = () =>
  Option.getOrElse(decodeOwnerZone(Intl.DateTimeFormat().resolvedOptions().timeZone), () => "UTC");

export const readOwnerZone = Effect.fn("AvalonRecords.readOwnerZone")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  // oxlint-disable-next-line t3code/avalon-zoned-time -- this is the one owner-zone read
  const [row] = yield* sql<{ zone: unknown }>`SELECT time_zone AS zone
    FROM avalon_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`;
  const zone = decodeOwnerZone(row?.zone);
  return Option.isSome(zone)
    ? { zone: zone.value, source: "stored" as const }
    : {
        zone: unsetOwnerZone(),
        source: row === undefined ? ("missing" as const) : ("invalid" as const),
      };
});

export const requireOwnerZone = Effect.fn("AvalonRecords.requireOwnerZone")((orgId: AvalonOrgId) =>
  readOwnerZone(orgId).pipe(Effect.map(({ zone }) => zone)),
);

export const ownerZone = Effect.fn("AvalonRecords.ownerZone")((orgId: AvalonOrgId) =>
  readOwnerZone(orgId).pipe(
    Effect.tap(({ source }) =>
      source === "invalid"
        ? Effect.logWarning("Invalid owner time zone; using the host's zone", { orgId })
        : Effect.void,
    ),
    Effect.map(({ zone }) => zone),
    Effect.orElseSucceed(unsetOwnerZone),
  ),
);

const dayStart = (day: string, zone: string) => {
  const [year, month, date] = day.split("-").map((part) => Number.parseInt(part, 10));
  return DateTime.makeZonedUnsafe(
    { year: year ?? 1970, month: month ?? 1, day: date ?? 1 },
    { timeZone: zone, adjustForTimeZone: true },
  );
};

/** A calendar day's last millisecond in `zone`: an all-day entry is late only once it is over. */
export const endOfDay = (day: string, zone: string) =>
  DateTime.toEpochMillis(DateTime.add(dayStart(day, zone), { days: 1 })) - 1;

/**
 * Each time the day turns in this zone. A host that slept wakes its timers late, so the
 * clock is looked at again every minute.
 */
export const dayTurns = <R>(zoneNow: Effect.Effect<string, never, R>) =>
  Stream.fromEffectRepeat(
    Effect.gen(function* () {
      const from = yield* Clock.currentTimeMillis;
      const zone = yield* zoneNow;
      const turn = endOfDay(dayIn(from, zone), zone) + 1;
      for (let now = from; now < turn; now = yield* Clock.currentTimeMillis)
        yield* Effect.sleep(Math.min(turn - now, MINUTE_MS));
    }),
  );

/** A date field's value as an instant: a day is its last millisecond, as an all-day entry's is. */
export const fieldDateAt = (value: string, zone: string) => {
  if (value.length === 10) return { at: endOfDay(value, zone), allDay: true };
  const [hour, minute] = value
    .slice(11)
    .split(":")
    .map((part) => Number.parseInt(part, 10));
  const [year, month, day] = value
    .slice(0, 10)
    .split("-")
    .map((part) => Number.parseInt(part, 10));
  return {
    at: DateTime.toEpochMillis(
      DateTime.makeZonedUnsafe(
        {
          year: year ?? 1970,
          month: month ?? 1,
          day: day ?? 1,
          hour: hour ?? 0,
          minute: minute ?? 0,
        },
        { timeZone: zone, adjustForTimeZone: true },
      ),
    ),
    allDay: false,
  };
};

/** A calendar day's first millisecond in `zone`. */
export const startOfDay = (day: string, zone: string) =>
  DateTime.toEpochMillis(dayStart(day, zone));
