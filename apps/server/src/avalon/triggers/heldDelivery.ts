import {
  type AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonMessageRelay,
  type AvalonOrgId,
  type AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { WriteAudience } from "../chat/AvalonChatRepository.ts";
import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { turnChat } from "../lead/Audience.ts";
import * as Reach from "../lead/Reach.ts";
import type { AvalonPushSender } from "../push/AvalonPushSender.ts";
import { aboutOf, noteAbout } from "../push/pushAbout.ts";
import { factsStand } from "../pulse/factState.ts";
import { reservedByCheckIn } from "../pulse/leftForCheckIn.ts";
import { settleStranded } from "../pulse/told.ts";
import {
  isRowDone,
  primaryHolder,
  recordParticipantIds,
  recordTitle,
  resolveRecordForViewer,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { makeTriggerPipeline, type SourceEvent } from "../runtime/TriggerPipeline.ts";
import {
  ANSWERS_WITHIN_MS,
  cancelHeld,
  personQuietUntil,
  relayWakeup,
  sameAsk,
} from "./quietHold.ts";
import { makeSqlTriggerDedupeStore } from "./TriggerDedupeStore.ts";
import { iso } from "../dayText.ts";

/** A delivered held line's message id is this before its first hold's id. */
export const HELD_ID = STORED_ID.held;
/**
 * A teammate's direct message that reached someone in their quiet hours without ringing: its id
 * follows. Posted already, so it is never a chat line; their banner waits for the hours' end.
 */
export const DM_NEWS = STORED_ID.dmNews;
const TASK_NEWS = STORED_ID.taskNews;
const GIVEN_HELD = "avalon-given:";
const PARTICIPANT_HELD = "avalon-part:";
const isGivenHeld = (kind: string) =>
  kind.startsWith(GIVEN_HELD) || kind.startsWith(PARTICIPANT_HELD);
const decodeRelay = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonMessageRelay));

/** Parses `<prefix><recordId>:<rev>:<rest>` safely when `<recordId>` itself contains `:` (e.g. `tasks:1`). */
const parseHeldRecordKind = (kind: string, prefix: string) => {
  const rest = kind.slice(prefix.length);
  const spaceMatch = /^([a-z][a-z0-9_]*:[1-9]\d*):(\d+):(.*)$/.exec(rest);
  if (spaceMatch !== null) {
    return { recordId: spaceMatch[1]!, tail: spaceMatch[3]! };
  }
  const [recordId = "", , ...tail] = rest.split(":");
  return { recordId, tail: tail.join(":") };
};

/**
 * Renders held record-assignment lines for `personId` as one message from the live Space engine,
 * omitting any record that is now closed, hidden from them, or no longer theirs.
 */
const heldGivenBody = Effect.fn("AvalonQuiet.heldGivenBody")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  kinds: ReadonlyArray<string>,
) {
  const who = yield* whoFor(orgId, personId);
  const byGiver = new Map<string, Array<string>>();
  const seen = new Set<string>();
  for (const kind of kinds) {
    if (kind.startsWith(PARTICIPANT_HELD)) {
      const { recordId, tail } = parseHeldRecordKind(kind, PARTICIPANT_HELD);
      const [change = "", ...nameParts] = tail.split(":");
      const by = nameParts.join(":") || "Someone";
      const dedupe = `${recordId}:${change}`;
      if (seen.has(dedupe)) continue;
      const rec = yield* resolveRecordForViewer(orgId, who, recordId);
      if (rec === undefined || isRowDone(rec.cKind, rec.row)) continue;
      const participants = recordParticipantIds(rec.cKind, rec.row);
      if (change === "putOn" && !participants.includes(personId)) continue;
      seen.add(dedupe);
      const title = recordTitle(rec.cKind, rec.row);
      const line =
        change === "putOn"
          ? `${by} added you to ${title}.`
          : change === "tookOff"
            ? `${by} removed you from ${title}.`
            : `${by} left ${title}.`;
      byGiver.set(by, [...(byGiver.get(by) ?? []), line]);
      continue;
    }
    const { recordId, tail: by } = parseHeldRecordKind(kind, GIVEN_HELD);
    if (seen.has(recordId)) continue;
    seen.add(recordId);
    const rec = yield* resolveRecordForViewer(orgId, who, recordId);
    if (rec === undefined || isRowDone(rec.cKind, rec.row)) continue;
    if (primaryHolder(rec.cKind, rec.row) !== personId) continue;
    const title = recordTitle(rec.cKind, rec.row);
    const giver = by || "Someone";
    byGiver.set(giver, [...(byGiver.get(giver) ?? []), `${giver} gave you ${title}.`]);
  }
  if (byGiver.size === 0) return undefined;
  return [...byGiver.values()].flat().join("\n");
});

/**
 * Posts every held line now due, oldest first, one message per chat and kind. The message id
 * comes from the first line held, so a run repeated after a crash finds its own post. Task news
 * due goes as one banner per person and mover, and a direct message's waited ring as one per
 * sender's chat; neither posts anything.
 */
export const deliverHeld = Effect.fn("AvalonQuiet.deliver")(function* (
  orgId: AvalonOrgId,
  chat: Pick<AvalonChatService["Service"], "notice" | "dismissArrival">,
  push?: Pick<AvalonPushSender["Service"], "notify">,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* deliverNews(orgId, now, push);
  yield* deliverDms(orgId, now, push);
  yield* settleStranded(orgId, now);
  const rows = yield* sql<{
    holdId: string;
    chatId: string;
    personId: AvalonPersonId;
    kind: string;
    body: string;
    audience: WriteAudience;
    agentId: AvalonAgentId | null;
    wakeupId: string | null;
    waits: number;
    relay: string | null;
    heldAt: number;
    deliverAt: number;
  }>`SELECT hold_id AS "holdId", chat_id AS "chatId", person_id AS "personId", kind, body, audience,
      agent_id AS "agentId", why_wakeup_id AS "wakeupId", waits, relay_json AS relay,
      held_at AS "heldAt", deliver_at AS "deliverAt"
    FROM avalon_held_posts
    WHERE org_id = ${orgId} AND delivered_at IS NULL
      AND (deliver_at <= ${now} OR why_code IN ('quiet_hours', 'off_hours', 'away'))
      AND substr(kind, 1, ${TASK_NEWS.length}) != ${TASK_NEWS}
      AND substr(kind, 1, ${DM_NEWS.length}) != ${DM_NEWS}
      AND NOT ${reservedByCheckIn(sql)}
    ORDER BY held_at, rowid`;
  const groups = new Map<string, Array<(typeof rows)[number]>>();
  for (const row of rows) {
    // Tasks given while they waited post as one message, whoever gave them.
    const key = `${row.chatId}\0${row.personId}\0${isGivenHeld(row.kind) ? "given" : row.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const dedupeStore = makeSqlTriggerDedupeStore(sql);
  type HeldGroupPayload = {
    readonly first: (typeof rows)[number];
    readonly ids: ReadonlyArray<string>;
    readonly body: string;
    readonly facts: ReadonlyArray<string>;
    readonly composer: {
      readonly composedIn?: { readonly agentId: AvalonAgentId; readonly wakeupId: string };
    };
  };
  const pipeline = makeTriggerPipeline({
    evaluate: Effect.fn("AvalonQuiet.evaluateHeldGroup")(function* (
      event: SourceEvent<HeldGroupPayload>,
    ) {
      const { first, ids, body } = event.payload;
      // A withdrawal or check-in reservation after grouping makes the prepared body stale.
      const [pending] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
        FROM avalon_held_posts WHERE org_id = ${orgId} AND hold_id IN ${sql.in(ids)}
          AND delivered_at IS NULL AND NOT ${reservedByCheckIn(sql)}`;
      if (pending?.count !== ids.length) return;
      return {
        recipientId: first.personId,
        recipientZone: "UTC",
        itemKey: `${HELD_ID}${first.holdId}`,
        // Due held posts bypass quiet-hours re-deferral and daily caps; deduped by exact holdId.
        priority: "critical" as const,
        orgPaused: false,
        body,
      };
    }),
    dedupeStore,
    sink: {
      deliver: Effect.fn("AvalonQuiet.deliverHeldGroup")(function* (
        event: SourceEvent<HeldGroupPayload>,
      ) {
        const { first, ids, body, facts, composer } = event.payload;
        yield* chat.notice({
          orgId,
          chatId: AvalonChatId.make(first.chatId),
          messageId: AvalonMessageId.make(`${HELD_ID}${first.holdId}`),
          audience: first.audience,
          body,
          ...(first.agentId === null ? {} : { from: first.agentId }),
          ...(first.waits === 1 ? { waitingFor: first.personId } : {}),
          ...composer,
          ...Option.match(decodeRelay(first.relay ?? undefined), {
            onNone: () => ({}),
            onSome: (relay) => ({ relay }),
          }),
        });
        yield* sql`UPDATE avalon_held_posts SET delivered_at = ${now}
            WHERE org_id = ${orgId} AND hold_id IN ${sql.in(ids)}`;
        // Its push is about what the held line was: the same facts.
        yield* noteAbout(
          orgId,
          `${HELD_ID}${first.holdId}`,
          facts.map((key) => `fact:${key}`),
        );
      }),
    },
  });
  let posted = 0;
  for (const group of groups.values()) {
    const first = group[0]!;
    // A host that slept through the day wakes in the next night: it waits for that one's end.
    const quietUntil = yield* personQuietUntil(orgId, first.personId, now);
    if (quietUntil !== undefined) {
      yield* sql`UPDATE avalon_held_posts SET deliver_at = ${quietUntil}
        WHERE org_id = ${orgId} AND hold_id IN ${sql.in(group.map((row) => row.holdId))}`;
      continue;
    }
    const ids = group.map((row) => row.holdId);
    const body = isGivenHeld(first.kind)
      ? yield* heldGivenBody(
          orgId,
          first.personId,
          group.map((row) => row.kind),
        )
      : [...new Set(group.map((row) => row.body))].join("\n\n");
    if (body === undefined) {
      yield* cancelHeld(orgId, ids, chat);
      continue;
    }
    // Avalon's notice of facts that all settled while it waited says nothing true any more.
    const facts = yield* aboutOf(orgId, first.kind, "fact:");
    if (facts.length > 0 && !(yield* factsStand(orgId, first.personId, facts, now))) {
      yield* cancelHeld(orgId, ids, chat);
      continue;
    }
    if (yield* urgentSince(orgId, first)) {
      yield* cancelHeld(orgId, ids, chat);
      continue;
    }
    // An agent's words to a pair restricted since they were held go nowhere; the asker hears so.
    const closed = yield* restrictedSince(orgId, first);
    if (closed !== undefined) {
      if ((yield* cancelHeld(orgId, ids, chat)) > 0) yield* tellAsker(orgId, first, closed, chat);
      continue;
    }
    // Words one agent wrote in one turn: that turn's outside reads decide their pictures.
    const composer =
      first.agentId !== null &&
      first.wakeupId !== null &&
      group.every((row) => row.agentId === first.agentId && row.wakeupId === first.wakeupId)
        ? { composedIn: { agentId: first.agentId, wakeupId: first.wakeupId } }
        : {};
    // One that can't post (they left the chat) stays held and doesn't block the others.
    // Run the dedupe claim and held-post delivery in one transaction so a crash or defect rolls
    // back both together instead of stranding the held row behind an orphaned claim.
    const sent = yield* sql
      .withTransaction(
        pipeline.process({
          id: first.holdId,
          orgId,
          kind: "deferral",
          dedupeKey: `${HELD_ID}${first.holdId}`,
          occurredAtMs: first.heldAt,
          payload: {
            first,
            ids,
            body,
            facts,
            composer,
          },
        }),
      )
      .pipe(
        Effect.map((outcome) => outcome.status === "delivered"),
        Effect.catch((cause) =>
          Effect.logWarning("Avalon held line not delivered", {
            orgId,
            holdId: first.holdId,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
    if (sent) posted += 1;
  }
  return posted;
});

/** Task news due: each person's from each mover is one banner, once their hold, if any, is over. */
const deliverNews = Effect.fn("AvalonQuiet.deliverNews")(function* (
  orgId: AvalonOrgId,
  now: number,
  push: Pick<AvalonPushSender["Service"], "notify"> | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const due = yield* sql<{ holdId: string; personId: AvalonPersonId; by: string | null }>`SELECT
      hold_id AS "holdId", person_id AS "personId", json_extract(body, '$.by') AS by
    FROM avalon_held_posts
    WHERE org_id = ${orgId} AND delivered_at IS NULL
      AND (deliver_at <= ${now} OR why_code IN ('quiet_hours', 'off_hours', 'away'))
      AND substr(kind, 1, ${TASK_NEWS.length}) = ${TASK_NEWS}
    ORDER BY held_at, rowid`;
  const bursts = new Map<string, Array<(typeof due)[number]>>();
  for (const row of due) {
    const key = `${row.personId}\0${row.by}`;
    bursts.set(key, [...(bursts.get(key) ?? []), row]);
  }
  for (const burst of bursts.values()) {
    const ids = burst.map((row) => row.holdId);
    const quietUntil = yield* personQuietUntil(orgId, burst[0]!.personId, now);
    if (quietUntil !== undefined) {
      yield* sql`UPDATE avalon_held_posts SET deliver_at = ${quietUntil}
        WHERE org_id = ${orgId} AND hold_id IN ${sql.in(ids)}`;
      continue;
    }
    // Told once: a banner lost to a crash after this is not rung twice.
    yield* sql`UPDATE avalon_held_posts SET delivered_at = ${now}
      WHERE org_id = ${orgId} AND hold_id IN ${sql.in(ids)}`;
    if (push !== undefined) yield* push.notify({ _tag: "tasks", orgId, holdIds: ids });
  }
});

/** Direct messages whose ring waited out someone's quiet hours: one banner per sender's chat. */
const deliverDms = Effect.fn("AvalonQuiet.deliverDms")(function* (
  orgId: AvalonOrgId,
  now: number,
  push: Pick<AvalonPushSender["Service"], "notify"> | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const due = yield* sql<{ holdId: string; personId: AvalonPersonId; chatId: string }>`SELECT
      hold_id AS "holdId", person_id AS "personId", chat_id AS "chatId"
    FROM avalon_held_posts
    WHERE org_id = ${orgId} AND delivered_at IS NULL
      AND substr(kind, 1, ${DM_NEWS.length}) = ${DM_NEWS}
    ORDER BY held_at, rowid`;
  const chats = new Map<string, Array<(typeof due)[number]>>();
  for (const row of due) {
    const key = `${row.personId}\0${row.chatId}`;
    chats.set(key, [...(chats.get(key) ?? []), row]);
  }
  for (const group of chats.values()) {
    const ids = group.map((row) => row.holdId);
    const quietUntil = yield* personQuietUntil(orgId, group[0]!.personId, now);
    if (quietUntil !== undefined) {
      yield* sql`UPDATE avalon_held_posts SET deliver_at = ${quietUntil}
        WHERE org_id = ${orgId} AND hold_id IN ${sql.in(ids)}`;
      continue;
    }
    yield* sql`UPDATE avalon_held_posts SET delivered_at = ${now}
      WHERE org_id = ${orgId} AND hold_id IN ${sql.in(ids)}`;
    if (push !== undefined) yield* push.notify({ _tag: "dm", orgId, holdIds: ids });
  }
});

type Held = {
  readonly personId: AvalonPersonId;
  readonly kind: string;
  readonly agentId: AvalonAgentId | null;
  readonly relay: string | null;
};

/**
 * Whether, while this relay waited, its agent sent them an urgent one raised from the same chat:
 * posted in their chat before this was due, not answering anything they wrote. Read at delivery,
 * so it covers lines held before `urgentNow` withdrew them at send.
 */
const urgentSince = Effect.fn("AvalonQuiet.urgentSince")(function* (
  orgId: AvalonOrgId,
  held: Held & { readonly chatId: string; readonly heldAt: number; readonly deliverAt: number },
) {
  const wakeupId = relayWakeup(held.kind);
  if (wakeupId === undefined || held.agentId === null) return false;
  const sql = yield* SqlClient.SqlClient;
  const sent = yield* sql<{ key: string; at: string }>`SELECT
      COALESCE(substr(client_message_id, 6), message_id) AS key, created_at AS at
    FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${held.chatId}
      AND author_kind = 'agent' AND author_agent_id = ${held.agentId} AND status = 'posted'
      AND created_at > ${iso(held.heldAt)} AND created_at < ${iso(held.deliverAt)}
      AND (substr(message_id, 1, 10) = ${STORED_ID.relay}
        OR substr(client_message_id, 1, 15) = ${`send:${STORED_ID.relay}`})
    ORDER BY seq`;
  for (const row of sent) {
    const twin = relayWakeup(row.key);
    if (twin === undefined || !(yield* sameAsk(orgId, held.agentId, wakeupId, twin))) continue;
    const at = Date.parse(row.at);
    const [answered] = yield* sql`SELECT 1 FROM avalon_messages
      WHERE org_id = ${orgId} AND chat_id = ${held.chatId} AND author_person_id = ${held.personId}
        AND origin_json IS NULL AND created_at > ${iso(at - ANSWERS_WITHIN_MS)}
        AND created_at <= ${row.at}
      LIMIT 1`;
    if (answered === undefined) return true;
  }
  return false;
});

/** The pair a held line from an agent may no longer cross, by name; undefined when it may. */
const restrictedSince = Effect.fn("AvalonQuiet.restrictedSince")(function* (
  orgId: AvalonOrgId,
  held: Held,
) {
  if (held.agentId === null) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const nameOf = (personId: string) =>
    sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${orgId} AND person_id = ${personId}`.pipe(
      Effect.map((rows) => rows[0]?.name ?? "They"),
    );
  if (
    (yield* Reach.mayReach(orgId, Reach.person(held.personId), Reach.agent(held.agentId))) ===
    "restricted"
  ) {
    const [lead] = yield* sql<{ name: string }>`SELECT name FROM avalon_leads
      WHERE org_id = ${orgId} AND agent_id = ${held.agentId}`;
    return `${yield* nameOf(held.personId)} and ${lead?.name ?? "this agent"}`;
  }
  const from = Option.getOrUndefined(decodeRelay(held.relay ?? undefined))?.personId;
  if (
    from !== undefined &&
    (yield* Reach.mayReach(orgId, Reach.person(from), Reach.person(held.personId))) === "restricted"
  )
    return `${yield* nameOf(held.personId)} and ${yield* nameOf(from)}`;
  return undefined;
});

/** A held relay's asker hears, in the chat its turn answered, that it was dropped. */
const tellAsker = Effect.fn("AvalonQuiet.tellAsker")(
  function* (
    orgId: AvalonOrgId,
    held: Held,
    pair: string,
    chat: Pick<AvalonChatService["Service"], "notice">,
  ) {
    const wakeupId = new RegExp(String.raw`^${STORED_ID.relay}([^:]+):`).exec(held.kind)?.[1];
    if (wakeupId === undefined || held.agentId === null) return;
    const here = yield* turnChat({ orgId, agentId: held.agentId, wakeupId });
    if (here === undefined) return;
    yield* chat.notice({
      orgId,
      chatId: AvalonChatId.make(here.chatId),
      messageId: AvalonMessageId.make(`${STORED_ID.heldDropped}${held.kind}`),
      audience: "chat",
      body: `${pair} can't message each other here, so nothing was sent.`,
    });
  },
  Effect.catch((cause) =>
    Effect.logWarning("Avalon couldn't say a held line was dropped", { cause }),
  ),
);
