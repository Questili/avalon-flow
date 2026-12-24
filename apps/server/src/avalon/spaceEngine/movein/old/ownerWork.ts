import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  AvalonChatError,
  type AvalonHandoverThing,
  type AvalonOrgId,
  calendarTimeMillis,
  isCalendarDay,
} from "@t3tools/contracts";
import { type PersonIdentity, AvalonIdentity } from "../../../chat/AvalonIdentity.ts";
import { holds } from "../../../people/handoverRows.ts";
import { TapHandover } from "../../../work/tapHandover.ts";
import { ownerLevel, ownerLevelSql, requireOwnerLevel } from "../../../people/AvalonAccess.ts";
import { readableFrom } from "../../../chat/sharing.ts";
import { type CodingAgentConnection, connectionEnded, connectionLive } from "./codingAgent.ts";
import { type Writer } from "./AvalonRecords.ts";
import { fieldList, parseFields } from "./lists.ts";
import { type AssignNotice, tellOnTasks } from "./assignNotices.ts";
import { teamAgent as theTeamAgent } from "../../../lead/LeadAccess.ts";
import { endOfDay, ownerOnly, ownerZone, workFailure } from "./recordRows.ts";

/** The caller in this org, and whether they are a teammate rather than owner-level. */
export const viewerOf = Effect.fn("AvalonWork.viewer")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const { owner } = yield* AvalonIdentity;
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return yield* ownerOnly;
  const tapped = yield* TapHandover;
  return {
    person,
    teammate:
      person.orgId !== owner.orgId ||
      !(
        (yield* ownerLevel(orgId, person.personId).pipe(Effect.mapError(() => ownerOnly))) ||
        (tapped !== undefined && (yield* holds(orgId, person.personId, tapped).pipe(workFailure)))
      ),
  };
});

export type Viewer = Effect.Success<ReturnType<typeof viewerOf>>;

export const writerOf = (viewer: Viewer): Writer =>
  viewer.teammate ? { ...ownerWriter(viewer.person), teammate: true } : ownerWriter(viewer.person);

export const ownerAtSave = Effect.fn("AvalonWork.ownerAtSave")(function* (
  person: PersonIdentity,
  owner: PersonIdentity,
  handover?: AvalonHandoverThing,
) {
  if (person.orgId !== owner.orgId) return yield* ownerOnly;
  const granted = handover ?? (yield* TapHandover);
  if (granted === undefined)
    return yield* requireOwnerLevel(person.orgId, person.personId, ownerOnly).pipe(workFailure);
  if (!(yield* holds(person.orgId, person.personId, granted).pipe(workFailure)))
    return yield* ownerOnly;
});

/** The write and its answer run in one transaction; an owner-level caller is asked again inside it. */
export const asViewer = Effect.fn("AvalonWork.asViewer")(function* <A, R>(
  viewer: Viewer | PersonIdentity,
  write: Effect.Effect<A, { readonly _tag: string }, R>,
  handover?: AvalonHandoverThing,
) {
  const sql = yield* SqlClient.SqlClient;
  const person = "person" in viewer ? viewer.person : viewer;
  const guard =
    "teammate" in viewer && viewer.teammate
      ? Effect.void
      : Effect.flatMap(AvalonIdentity, ({ owner }) => ownerAtSave(person, owner, handover));
  return yield* guard.pipe(Effect.andThen(write), sql.withTransaction, workFailure);
});

/**
 * In the caller's transaction: the caller as their own screen reads them, and the coding agent's
 * key still theirs and live. Anything else is the key ended.
 */
export const connectionViewer = Effect.fn("AvalonWork.connectionViewer")(function* (
  people: ReadonlyArray<PersonIdentity>,
  connection: CodingAgentConnection,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  if (
    orgId !== connection.orgId ||
    viewer.person.personId !== connection.personId ||
    !(yield* connectionLive(connection).pipe(workFailure))
  )
    return yield* connectionEnded;
  return viewer;
});

/**
 * A write as the viewer's screen makes it; through a coding agent's connection, the key's checks
 * and the write in one transaction.
 */
export const keyedWrite = Effect.fn("AvalonWork.keyedWrite")(function* <A, R>(
  viewer: Viewer,
  connection: CodingAgentConnection | undefined,
  write: (viewer: Viewer) => Effect.Effect<A, AvalonChatError, R>,
) {
  if (connection === undefined) return yield* asViewer(viewer, write(viewer));
  const sql = yield* SqlClient.SqlClient;
  // The person as they are now, read in the write's own transaction: the write is theirs as such.
  return yield* connectionViewer([viewer.person], connection, connection.orgId).pipe(
    Effect.flatMap(write),
    sql.withTransaction,
    workFailure,
  );
});

export const millis = (value: string, field: string) => {
  const ms = calendarTimeMillis(value);
  return Number.isFinite(ms)
    ? Effect.succeed(ms)
    : Effect.fail(
        new AvalonChatError({ reason: "invalid_state", message: `${field} is not a time.` }),
      );
};

export const tellOnScreen = Effect.fn("AvalonWork.tellOnScreen")(
  function* (person: PersonIdentity, change: string, all: ReadonlyArray<AssignNotice>) {
    const notices = all.filter(
      (notice) => notice.personId !== person.personId || notice.kind === "tookOff",
    );
    if (notices.length === 0) return;
    yield* tellOnTasks(
      {
        orgId: person.orgId,
        personId: person.personId,
        agentId: yield* theTeamAgent(person.orgId),
        change: `screen:${change}`,
      },
      notices,
    );
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't tell people about their tasks", cause),
  ),
);

/**
 * The files an owner's edit adds are ones the owner can read: each on a message, not deleted, in
 * a chat the owner is in, or a bill's file for the owner level. Anything else looks like no file.
 */
export const ownFiles = Effect.fn("AvalonWork.ownFiles")(function* (
  person: PersonIdentity,
  storedJson: string,
  fields: Readonly<Record<string, unknown>>,
) {
  const stored = parseFields(storedJson);
  const added = [
    ...new Set(
      Object.entries(fields).flatMap(([key, value]) =>
        Array.isArray(value)
          ? value.filter(
              (id): id is string => typeof id === "string" && !fieldList(stored, key).includes(id),
            )
          : [],
      ),
    ),
  ];
  if (added.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const mine = yield* sql`SELECT a.attachment_id FROM avalon_message_attachments a
    JOIN avalon_messages ON avalon_messages.org_id = a.org_id
      AND avalon_messages.message_id = a.message_id
    JOIN avalon_chat_members c ON c.org_id = a.org_id AND c.chat_id = a.chat_id
      AND c.principal_kind = 'person' AND c.person_id = ${person.personId} AND c.left_at IS NULL
    WHERE a.org_id = ${person.orgId} AND a.attachment_id IN ${sql.in(added)}
      AND avalon_messages.status <> 'deleted'
      AND ${readableFrom(sql, person.orgId, sql`COALESCE(c.joined_seq, 0)`)}
    UNION SELECT b.attachment_id FROM avalon_bill_reads b
    JOIN avalon_people p ON p.org_id = b.org_id AND p.person_id = ${person.personId}
    WHERE b.org_id = ${person.orgId} AND b.attachment_id IN ${sql.in(added)}
      AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}`;
  if (mine.length !== added.length)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "No such file in your chats.",
    });
});

export const dueMillis = Effect.fn("AvalonWork.dueMillis")(function* (
  orgId: AvalonOrgId,
  dueAt: string,
  allDay: boolean | undefined,
) {
  return allDay === true && isCalendarDay(dueAt)
    ? endOfDay(dueAt, yield* ownerZone(orgId))
    : yield* millis(dueAt, "dueAt");
});

export const ownerWriter = (person: PersonIdentity): Writer => ({
  actor: { _tag: "person", personId: person.personId },
  via: "owner",
  askedBy: person.personId,
});
