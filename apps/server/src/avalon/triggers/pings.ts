import {
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWaitingId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId, type MemoryItemHead } from "@t3tools/contracts/avalonLead";
import { avalonCodeSpan, avalonShownText } from "@t3tools/contracts/avalonPage";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import { PersistenceSqlError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import { tell, untell } from "../bell/bell.ts";
import * as Chat from "../chat/AvalonChatServiceKey.ts";
import type { WriteAudience } from "../chat/AvalonChatRepository.ts";
import * as Memory from "../memory/Memory.ts";
import * as Cache from "../memory/MemoryCache.ts";
import { chatShared } from "../chat/sharing.ts";
import { DAY_MS } from "../durations.ts";
import { memoryDateMillis } from "../memory/frontMatter.ts";
import { endOfDay } from "../work/recordRows.ts";
import { reaches, storedLabels } from "../memory/sensitivity.ts";
import { retiredOwnerChat } from "../lead/Retirement.ts";
import { typedSql } from "../chat/keySent.ts";
import { chasedItemStamps, stampNotice } from "../lead/OutsideContent.ts";
import { stoppedFor, workdayOf } from "../pulse/unread.ts";

const text = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(2000),
);
const Request = Schema.Struct({
  orgId: AvalonOrgId,
  person: AvalonPersonId,
  itemId: AvalonMemoryItemId,
  chatId: AvalonChatId,
  owner: AvalonPersonId,
  ownerChatId: AvalonChatId,
  nextStep: text,
  /** The date it was promised for, as memory had it: a later one, or none any more, ends the chase. */
  due: Schema.optionalKey(Schema.String),
});
type Request = typeof Request.Type;
const decodeRequest = Schema.decodeUnknownEffect(Request);
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(Request));
const decodeStored = Schema.decodeUnknownEffect(Schema.fromJsonString(Request));
const decodeMessageId = Schema.decodeUnknownEffect(AvalonMessageId);
const decodeWaitingId = Schema.decodeUnknownEffect(AvalonWaitingId);
const missing = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});
const conflict = new AvalonChatError({ reason: "not_allowed", message: "Ping retry conflict." });
const ownerMismatch = new AvalonChatError({
  reason: "not_allowed",
  message: "Ping owner does not match the active agent.",
});
const invalid = new AvalonChatError({ reason: "invalid_state", message: "Invalid ping input." });
type Error =
  | PersistenceSqlError
  | Effect.Error<ReturnType<Chat.AvalonChatService["Service"]["notice"]>>
  | Effect.Error<ReturnType<Memory.Memory["Service"]["readItem"]>>
  | Effect.Error<ReturnType<Memory.Memory["Service"]["query"]>>;

export class AvalonPings extends Context.Service<
  AvalonPings,
  {
    /** Pass `item` when calling inside a write transaction: reading memory there inverts the lock order. */
    readonly put: (input: Request, item?: MemoryItemHead) => Effect.Effect<Request, Error>;
    readonly sweep: (orgId: AvalonOrgId) => Effect.Effect<void, Error>;
  }
>()("t3/avalon/triggers/pings/AvalonPings") {}

type Audience = { readonly audience: WriteAudience };
type Row = {
  person: string;
  item_id: string;
  request_json: string;
  first_day: string | null;
  first_seq: number | null;
  stopped_at: number | null;
};

function localParts(now: number, zone: string) {
  return DateTime.toParts(DateTime.makeZonedUnsafe(now, { timeZone: zone }));
}
function ownerDay(now: number, zone: string) {
  const p = localParts(now, zone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}
// Chases stored before their words were plain end in a fenced title; read as the plain words now.
const OLD_OVERDUE = /^Was due (.+?)\. What's the status\? > (`+) (.*) \2$/;
const OLD_REVIEW = /^(Your review is requested on .+?)\. Can you review it\? > (`+) (.*) \2$/;
const plainStep = (step: string) =>
  step
    .replace(OLD_OVERDUE, "$3 was due $1. What's the status?")
    .replace(OLD_REVIEW, "$1 for $3. Can you review it?");
/** How often a chase comes back once its person wrote in its chat: that may have been the answer. */
const REST_MS = 7 * DAY_MS;
/** Whether someone gave its promise a day still to come, or took the day away. */
const hasNewDate = (r: Request, due: string | null, now: number, zone: string) =>
  r.due !== undefined &&
  r.due !== due &&
  (due === null || (due.length === 10 ? endOfDay(due, zone) : memoryDateMillis(due)) > now);
/** What someone who left owed the company, as whoever it falls to reads it. */
export const handedOver = (name: string, left: "company" | "chat", step: string) =>
  `${name} left the ${left}, so this comes to you: ${step}`.slice(0, 2000).trim();
/** The one row a chase keeps in its person's bell. */
const aboutChase = (itemId: string) => `avalon-chase:${itemId}`;
/**
 * A chase's step inside the line Avalon posts, in “ ”: people read it as written (`avalonShownText`); it
 * parses as no markup and reads to an agent as quoted words, never as Avalon's own.
 */
const quotedStep = (step: string) => `“${avalonCodeSpan(plainStep(step))}”`;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* Chat.AvalonChatService;
  const memory = yield* Memory.Memory;
  const cache = yield* Cache.MemoryCache;
  const transaction = <A, R>(effect: Effect.Effect<A, Error | SqlError.SqlError, R>) =>
    sql
      .withTransaction(effect)
      .pipe(
        Effect.mapError((cause) =>
          SqlError.isSqlError(cause)
            ? toPersistenceSqlError("AvalonPings.transaction")(cause)
            : cause,
        ),
      );
  const inChat = Effect.fn("AvalonPings.inChat")(function* (
    orgId: AvalonOrgId,
    person: AvalonPersonId,
    chatId: AvalonChatId,
  ) {
    const rows =
      yield* sql`SELECT p.person_id FROM avalon_people p JOIN avalon_chat_members m ON m.org_id = p.org_id AND m.person_id = p.person_id
        WHERE p.org_id = ${orgId} AND p.person_id = ${person} AND m.chat_id = ${chatId} AND m.left_at IS NULL ORDER BY m.member_id`;
    if (rows.length === 0) return yield* missing;
  });
  const checkOwner = Effect.fn("AvalonPings.checkOwner")(function* (r: Request) {
    // The owner chat must be a live lead's direct chat with that same owner; any of its leads.
    const owners = yield* sql`SELECT 1 FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      WHERE l.org_id = ${r.orgId} AND a.retired_at IS NULL
        AND a.owner_person_id = ${r.owner} AND l.owner_chat_id = ${r.ownerChatId}
      ORDER BY l.agent_id`;
    if (owners.length === 0) return yield* ownerMismatch;
    yield* inChat(r.orgId, r.owner, r.ownerChatId);
  });
  /** The same chase, asked of the agent's owner because its person can't be asked in its chat. */
  const handOver = Effect.fn("AvalonPings.handOver")(function* (r: Request, name: string) {
    const [person] = yield* sql<{ removed: number }>`SELECT removed_at IS NOT NULL AS removed
      FROM avalon_people WHERE org_id = ${r.orgId} AND person_id = ${r.person}`;
    const json = yield* encodeRequest({
      ...r,
      person: r.owner,
      chatId: r.ownerChatId,
      nextStep: handedOver(name, person?.removed === 0 ? "chat" : "company", plainStep(r.nextStep)),
    }).pipe(Effect.mapError(() => invalid));
    yield* sql`INSERT INTO avalon_ping_items (org_id, person, item_id, request_json)
      VALUES (${r.orgId}, ${r.owner}, ${r.itemId}, ${json}) ON CONFLICT DO NOTHING RETURNING item_id`;
  });
  const stop = Effect.fn("AvalonPings.stop")(function* (
    r: Request,
    now: number,
    closed: boolean,
    resolution: "closed" | "answered" = closed ? "closed" : "answered",
  ) {
    yield* sql`UPDATE avalon_ping_items SET stopped_at = ${now} WHERE org_id = ${r.orgId} AND item_id = ${r.itemId}
      AND (${closed ? 1 : 0} OR person = ${r.person})`;
    yield* untell({
      orgId: r.orgId,
      about: aboutChase(r.itemId),
      ...(closed ? {} : { personId: r.person }),
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const pending =
      yield* sql`SELECT person FROM avalon_ping_items WHERE org_id = ${r.orgId} AND item_id = ${r.itemId} AND stopped_at IS NULL ORDER BY person`;
    if (pending.length > 0) return;
    const escalations = yield* sql<{
      waiting_id: string;
    }>`SELECT waiting_id FROM avalon_ping_escalations WHERE org_id = ${r.orgId} AND item_id = ${r.itemId} ORDER BY item_id`;
    if (escalations[0])
      yield* chat.resolveNotice({
        orgId: r.orgId,
        waitingId: yield* decodeWaitingId(escalations[0].waiting_id).pipe(
          Effect.mapError(() => invalid),
        ),
        resolution,
      });
  });
  /**
   * Of what is due to go to `person` today, what still does. The first always goes. The next ones
   * keep to days they work, and stop once two went unread: the owner was told after the first.
   */
  const stillChased = Effect.fn("AvalonPings.stillChased")(
    function* <C extends { readonly row: Row; readonly request: Request }>(
      batch: ReadonlyArray<C>,
      person: AvalonPersonId,
      now: number,
    ) {
      const again = batch.find(({ row }) => row.first_day !== null)?.request;
      if (again === undefined) return batch;
      const workday = yield* workdayOf(again.orgId, person);
      const stopped = yield* stoppedFor(again.orgId, person, now);
      return batch.filter(
        ({ row, request }) =>
          row.first_day === null ||
          (workday.works(now) && stopped(aboutChase(request.itemId)) === undefined),
      );
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  return AvalonPings.of({
    put: Effect.fn("AvalonPings.put")(function* (input, known) {
      const r = yield* decodeRequest(input).pipe(Effect.mapError(() => invalid));
      if (known !== undefined && (known.orgId !== r.orgId || known.id !== r.itemId))
        return yield* invalid;
      const head =
        known ??
        (yield* memory.readItemQuietly(r.orgId, r.itemId).pipe(
          Effect.map((item) => item.head),
          Effect.catchTags({ MemoryNotFound: () => missing }),
        ));
      const json = yield* encodeRequest(r).pipe(Effect.mapError(() => invalid));
      return yield* transaction(
        Effect.gen(function* () {
          yield* checkOwner(r);
          yield* inChat(r.orgId, r.person, r.chatId);
          const rows =
            yield* sql<Row>`SELECT * FROM avalon_ping_items WHERE org_id = ${r.orgId} AND person = ${r.person} AND item_id = ${r.itemId} ORDER BY item_id`;
          const previous = rows[0];
          if (previous?.stopped_at != null && head.status === "open" && head.invalid_at === null) {
            yield* sql`DELETE FROM avalon_ping_escalations WHERE org_id = ${r.orgId} AND item_id = ${r.itemId} AND waiting_id IN
            (SELECT waiting_id FROM avalon_waiting WHERE org_id = ${r.orgId} AND resolved_at IS NOT NULL ORDER BY waiting_id)`;
            yield* sql`UPDATE avalon_ping_items SET request_json = ${json}, stopped_at = NULL, first_day = NULL, first_seq = NULL,
              alone_seq = NULL
            WHERE org_id = ${r.orgId} AND person = ${r.person} AND item_id = ${r.itemId}`;
          } else {
            if (previous && previous.request_json !== json) {
              const was = yield* decodeStored(previous.request_json).pipe(
                Effect.mapError(() => invalid),
              );
              // The same promise by another date, or a chase stored before it kept its date.
              const redated =
                head.kind === "commitment" &&
                r.due !== undefined &&
                (was.due === undefined ? was.nextStep === r.nextStep : was.due !== r.due);
              if (!redated) return yield* conflict;
              yield* sql`UPDATE avalon_ping_items SET request_json = ${json}
                WHERE org_id = ${r.orgId} AND person = ${r.person} AND item_id = ${r.itemId}`;
              return r;
            }
            yield* sql`INSERT INTO avalon_ping_items (org_id, person, item_id, request_json)
            VALUES (${r.orgId}, ${r.person}, ${r.itemId}, ${json}) ON CONFLICT DO NOTHING RETURNING item_id`;
          }
          return r;
        }),
      );
    }),
    sweep: Effect.fn("AvalonPings.sweep")(
      function* (orgId) {
        const rows =
          yield* sql<Row>`SELECT * FROM avalon_ping_items WHERE org_id = ${orgId} AND stopped_at IS NULL ORDER BY person, item_id`;
        if (rows.length === 0) return;
        const now = yield* Clock.currentTimeMillis;
        const zone = yield* cache.ownerTimeZone(orgId);
        const day = ownerDay(now, zone);
        // One memory snapshot and one people read for the sweep, not one of each per row.
        const snapshot = yield* memory.items(orgId).pipe(Effect.result);
        const byId = new Map<string, Array<Cache.MemoryItem>>();
        if (snapshot._tag === "Success")
          for (const item of snapshot.success)
            byId.set(item.head.id, [...(byId.get(item.head.id) ?? []), item]);
        const itemOf = (itemId: AvalonMemoryItemId) => {
          if (snapshot._tag === "Failure") return Effect.fail(snapshot.failure);
          const matches = byId.get(itemId) ?? [];
          return matches.length > 1
            ? Effect.fail(new Memory.MemoryDuplicateId({ orgId, id: itemId }))
            : Effect.succeed(matches[0] ?? null);
        };
        const handles = yield* sql<{
          person: string;
          name: string;
        }>`SELECT person_id AS person, COALESCE(NULLIF(display_name, ''), handle) AS name
          FROM avalon_people WHERE org_id = ${orgId}
            AND person_id IN ${sql.in([...new Set(rows.map((row) => row.person))])}
          ORDER BY person_id`.pipe(
          Effect.map((found) => new Map(found.map((one) => [one.person, one.name]))),
          Effect.result,
        );
        const candidates: Array<{
          row: Row;
          request: Request;
          item: Cache.MemoryItem | null;
          closed: boolean;
          redated: boolean;
          name: string;
        }> = [];
        for (const row of rows) {
          const result = yield* Effect.gen(function* () {
            const r = yield* decodeStored(row.request_json).pipe(Effect.mapError(() => invalid));
            if (r.orgId !== orgId || r.person !== row.person || r.itemId !== row.item_id)
              return yield* invalid;
            const item = yield* itemOf(r.itemId);
            const names = yield* Effect.fromResult(handles);
            return {
              row,
              request: r,
              item,
              closed: item === null || item.head.status !== "open" || item.head.invalid_at !== null,
              redated: item !== null && hasNewDate(r, item.head.due, now, zone),
              name: names.get(r.person) ?? "member",
            };
          }).pipe(Effect.result);
          if (result._tag === "Failure") {
            if (
              result.failure._tag === "MemoryDuplicateId" ||
              result.failure._tag === "AvalonChatError"
            ) {
              const stopped =
                yield* sql`UPDATE avalon_ping_items SET stopped_at = ${now} WHERE org_id = ${orgId} AND person = ${row.person} AND item_id = ${row.item_id} AND stopped_at IS NULL AND request_json = ${row.request_json} AND first_seq IS ${row.first_seq} RETURNING item_id`;
              if (stopped.length === 0) continue;
            }
            yield* Effect.logWarning("Avalon ping row skipped", {
              orgId,
              person: row.person,
              itemId: row.item_id,
              reason: result.failure._tag,
            });
            continue;
          }
          candidates.push(result.success);
        }
        if (candidates.length === 0) return;
        yield* transaction(
          Effect.gen(function* () {
            // A chase quotes its item: who reads its chat, and what the team may know, are read
            // here, in the transaction that posts it, never before (a join may commit meanwhile).
            const labels = yield* Effect.cached(
              storedLabels(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
            );
            const batches = new Map<string, Array<(typeof candidates)[number] & Audience>>();
            // Who is in which chat, which agents are live and who reads a chat: nothing this
            // transaction writes changes them, so each is read once per chat or pair, not per row.
            const once = <A, E>(
              memo: Map<string, Result.Result<A, E>>,
              key: string,
              read: Effect.Effect<A, E>,
            ) =>
              Effect.suspend(() => {
                const known = memo.get(key);
                if (known !== undefined) return Effect.fromResult(known);
                return read.pipe(
                  Effect.result,
                  Effect.tap((result) => Effect.sync(() => memo.set(key, result))),
                  Effect.flatMap(Effect.fromResult),
                );
              });
            const retired = new Map<
              string,
              Result.Result<ReadonlyArray<unknown>, SqlError.SqlError>
            >();
            const destinations = new Map<string, Result.Result<void, Error | SqlError.SqlError>>();
            const shares = new Map<string, Result.Result<boolean, SqlError.SqlError>>();
            const sharedChat = (chatId: AvalonChatId) =>
              once(shares, chatId, chatShared(sql, { orgId, chatId }));
            // Each of these is one read for the whole sweep, kept current as the sweep stops and
            // escalates rows, so a sweep's reads don't grow with how many pings are open. CROSS
            // JOIN walks the open pings first, never every delivery or ledger day ever kept.
            const pingKey = (person: string, itemId: string) =>
              `${person.length}:${person}${itemId}`;
            const open = new Map(
              (yield* sql<Row>`SELECT * FROM avalon_ping_items WHERE org_id = ${orgId} AND stopped_at IS NULL
                ORDER BY person, item_id`).map((row) => [pingKey(row.person, row.item_id), row]),
            );
            // Only a reply to the message that names the chase is surely its answer. It is in the
            // owner's chat, so theirs also ends the chase it says is waiting on somebody else.
            const answered = new Set(
              (yield* sql<{ person: string; itemId: string }>`SELECT DISTINCT i.person,
                  i.item_id AS "itemId"
                FROM avalon_ping_items i
                CROSS JOIN avalon_ping_escalations e ON e.org_id = i.org_id AND e.item_id = i.item_id
                CROSS JOIN avalon_waiting w ON w.waiting_id = e.waiting_id
                CROSS JOIN avalon_messages n ON n.message_id = w.message_id
                CROSS JOIN avalon_messages m ON m.org_id = n.org_id AND m.chat_id = n.chat_id
                  AND m.seq > n.seq AND m.reply_to = n.message_id
                  AND m.author_person_id = CASE WHEN json_valid(i.request_json)
                    THEN json_extract(i.request_json, '$.owner') END
                  AND ${sql.literal(typedSql("m"))} AND m.status = 'posted'
                WHERE i.org_id = ${orgId} AND i.stopped_at IS NULL
                  AND (i.person = m.author_person_id OR EXISTS (SELECT 1 FROM avalon_ping_ledger l
                    WHERE l.org_id = i.org_id AND l.person = i.person AND l.item_id = i.item_id
                      AND l.escalated_at IS NOT NULL))
                ORDER BY i.person, i.item_id`).map((row) => pingKey(row.person, row.itemId)),
            );
            const resting = new Set(
              (yield* sql<{ person: string; itemId: string }>`SELECT i.person,
                  i.item_id AS "itemId"
                FROM avalon_ping_items i
                WHERE i.org_id = ${orgId} AND i.stopped_at IS NULL AND i.alone_seq IS NOT NULL
                  AND EXISTS (SELECT 1 FROM avalon_ping_ledger l WHERE l.org_id = i.org_id
                    AND l.person = i.person AND l.item_id = i.item_id
                    AND l.pinged_at > ${now - REST_MS})
                  AND EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = i.org_id
                    AND m.chat_id = CASE WHEN json_valid(i.request_json)
                      THEN json_extract(i.request_json, '$.chatId') END
                    AND m.author_person_id = i.person
                    AND ${sql.literal(typedSql("m"))} AND m.status = 'posted'
                    AND m.seq > i.alone_seq)
                ORDER BY i.person, i.item_id`).map((row) => pingKey(row.person, row.itemId)),
            );
            const stopOpen = (r: Request, closed: boolean, resolution?: "closed" | "answered") =>
              stop(r, now, closed, resolution).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    for (const [key, row] of open)
                      if (row.item_id === r.itemId && (closed || row.person === r.person))
                        open.delete(key);
                  }),
                ),
              );
            for (const candidate of candidates) {
              const { row, request: r, closed, redated } = candidate;
              const current = open.get(pingKey(r.person, r.itemId));
              if (
                !current ||
                current.request_json !== row.request_json ||
                current.first_seq !== row.first_seq
              )
                continue;

              if (closed || redated || answered.has(pingKey(r.person, r.itemId))) {
                yield* stopOpen(r, closed, closed || redated ? "closed" : "answered");
                continue;
              }
              if (resting.has(pingKey(r.person, r.itemId))) continue;
              // Its agent was retired: held, not stopped, so restoring it brings the chase back.
              if (
                (yield* once(retired, r.ownerChatId, retiredOwnerChat(sql, orgId, r.ownerChatId)))
                  .length > 0
              )
                continue;
              const valid = yield* once(
                destinations,
                [r.owner, r.ownerChatId, r.person, r.chatId]
                  .map((id) => `${id.length}:${id}`)
                  .join(""),
                checkOwner(r).pipe(Effect.andThen(inChat(r.orgId, r.person, r.chatId))),
              ).pipe(Effect.result);
              if (valid._tag === "Failure") {
                if (valid.failure._tag === "AvalonChatError") {
                  yield* stopOpen(r, false, "closed");
                  // A review asked of them on GitHub has no date, and isn't the owner's to give.
                  if (r.due !== undefined && r.person !== r.owner) {
                    const owners = yield* checkOwner(r).pipe(Effect.result);
                    if (owners._tag === "Success") yield* handOver(r, candidate.name);
                  }
                }
                yield* Effect.logWarning("Avalon ping destination skipped", {
                  orgId,
                  person: r.person,
                  itemId: r.itemId,
                  reason: valid.failure._tag,
                });
                continue;
              }
              const shared = yield* sharedChat(r.chatId);
              if (
                shared &&
                (candidate.item === null || !reaches("shared", candidate.item, yield* labels))
              ) {
                yield* stopOpen(r, false, "closed");
                yield* Effect.logInfo("Avalon ping withheld: the team may not know its item", {
                  orgId,
                  itemId: r.itemId,
                });
                continue;
              }
              const key = `${r.person.length}:${r.person}${r.chatId}`;
              const batch = batches.get(key) ?? [];
              batch.push({ ...candidate, audience: shared ? "chat" : "owner" });
              batches.set(key, batch);
            }
            const chased = [...batches.values()].flat();
            const chasedItems = [...new Set(chased.map(({ request }) => request.itemId))];
            const stampOf =
              chased.length === 0
                ? new Map<string, string | undefined>()
                : yield* chasedItemStamps(
                    orgId,
                    chased.map(({ request, item }) => ({
                      id: request.itemId,
                      sourceEvent: item?.head.source_event,
                    })),
                  ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
            const escalated = new Set(
              chasedItems.length === 0
                ? []
                : (yield* sql<{
                    itemId: string;
                  }>`SELECT item_id AS "itemId" FROM avalon_ping_escalations
                    WHERE org_id = ${orgId} AND item_id IN ${sql.in(chasedItems)} ORDER BY item_id`).map(
                    (one) => one.itemId,
                  ),
            );
            const sentToday = new Set(
              chasedItems.length === 0
                ? []
                : (yield* sql<{
                    person: string;
                    itemId: string;
                  }>`SELECT l.person, l.item_id AS "itemId"
                    FROM avalon_ping_items i
                    CROSS JOIN avalon_ping_ledger l ON l.org_id = i.org_id AND l.person = i.person
                      AND l.item_id = i.item_id AND l.day = ${day}
                    WHERE i.org_id = ${orgId} AND i.stopped_at IS NULL
                    ORDER BY l.person, l.item_id`).map((one) => pingKey(one.person, one.itemId)),
            );
            for (const candidates of batches.values()) {
              const { person, chatId } = candidates[0]!.request;
              const batch: Array<(typeof candidates)[number] & { escalatedAt: number | null }> = [];
              for (const candidate of candidates) {
                const { row, request: r, name } = candidate;
                const stamp = stampOf.get(r.itemId);
                if (!open.has(pingKey(r.person, r.itemId))) continue;
                let escalatedAt: number | null = null;
                // The escalation quotes the item to the owner: never where anyone else reads.
                if (
                  row.first_day !== null &&
                  row.first_day < day &&
                  !escalated.has(r.itemId) &&
                  !(yield* sharedChat(r.ownerChatId))
                ) {
                  const notice = yield* chat.notice({
                    messageId: yield* decodeMessageId(SecureRandom.uuidV4Unsafe()).pipe(
                      Effect.orDie,
                    ),
                    orgId,
                    chatId: r.ownerChatId,
                    waitingFor: r.owner,
                    audience: "owner",
                    body: `Waiting for a reply from ${avalonCodeSpan(name)}: ${quotedStep(r.nextStep)}`,
                  });
                  if (!notice.waiting) return yield* invalid;
                  if (stamp !== undefined)
                    yield* stampNotice(orgId, notice.message.messageId, [stamp]).pipe(
                      Effect.provideService(SqlClient.SqlClient, sql),
                    );
                  escalatedAt = now;
                  yield* sql`INSERT INTO avalon_ping_escalations (org_id, item_id, waiting_id, escalated_at) VALUES (${orgId}, ${r.itemId}, ${notice.waiting.waitingId}, ${now}) ON CONFLICT DO NOTHING RETURNING item_id`;
                  escalated.add(r.itemId);
                }
                if (!sentToday.has(pingKey(r.person, r.itemId)))
                  batch.push({ ...candidate, escalatedAt });
              }
              const sending = batch.length === 0 ? batch : yield* stillChased(batch, person, now);
              if (sending.length === 0) continue;
              yield* tell({
                orgId,
                personId: person,
                news: sending.map(({ request: r }) => ({
                  id: `${aboutChase(r.itemId)}:${day}`,
                  about: aboutChase(r.itemId),
                  title: "Follow-up",
                  line: avalonShownText(avalonCodeSpan(plainStep(r.nextStep))),
                  to: { _tag: "chat", chatId },
                })),
              }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
              const [last] = yield* sql<{ seq: number }>`SELECT last_seq AS seq FROM avalon_chats
                WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
              const seq = last?.seq ?? 0;
              for (const { request: r, escalatedAt } of sending) {
                yield* sql`INSERT INTO avalon_ping_ledger (org_id, person, item_id, day, pinged_at, escalated_at) VALUES (${orgId}, ${r.person}, ${r.itemId}, ${day}, ${now}, ${escalatedAt}) ON CONFLICT DO NOTHING RETURNING item_id`;
                sentToday.add(pingKey(r.person, r.itemId));
                yield* sql`UPDATE avalon_ping_items SET first_day = COALESCE(first_day, ${day}), first_seq = COALESCE(first_seq, ${seq}),
                  alone_seq = COALESCE(alone_seq, ${sending.length === 1 ? seq : null}) WHERE org_id = ${orgId} AND person = ${r.person} AND item_id = ${r.itemId}`;
              }
            }
          }),
        );
      },
      (effect) =>
        effect.pipe(
          Effect.mapError((cause) =>
            SqlError.isSqlError(cause) ? toPersistenceSqlError("AvalonPings.sweep")(cause) : cause,
          ),
        ),
    ),
  });
});

export const layer = Layer.effect(AvalonPings, make);
