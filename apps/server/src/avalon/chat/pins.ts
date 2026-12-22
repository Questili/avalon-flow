import {
  AvalonChatError,
  AvalonChatPinId,
  type AvalonChatPin,
  type AvalonChatPinInput,
  type AvalonChatPinsInput,
  type AvalonChatPinsResult,
  type AvalonChatUnpinInput,
  type AvalonGoal,
  type AvalonMilestone,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevel } from "../people/AvalonAccess.ts";
import { projectCountsOf } from "../work/crm.ts";
import { goalsNow, isMoneyMeasure } from "../work/goals.ts";
import { milestonesOf } from "../work/projectSpine.ts";
import { byKey, iso, selectRecords, toRecord, type RecordRow } from "../work/recordRows.ts";
import {
  AVALON_OWNER_LEVEL,
  placesOf,
  projectOpensFor,
  teamVisible,
  viewSees,
  viewerOfPeople,
} from "../work/teamView.ts";
import { AvalonChatRepository } from "./AvalonChatRepository.ts";
import type { PersonIdentity } from "./AvalonIdentity.ts";
import { AvalonRefreshObserver } from "./AvalonRefreshHub.ts";
import { actorCanSeeChat, teammatesIn } from "./memberAccess.ts";

const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that.",
});
const notAllowed = new AvalonChatError({
  reason: "not_allowed",
  message: "Chat operation not allowed.",
});
const notSeen = new AvalonChatError({
  reason: "not_allowed",
  message: "Not everyone in this chat can see this, so it can't be pinned here.",
});
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const isAvalonChatError = Schema.is(AvalonChatError);

type People = ReadonlyArray<PersonIdentity>;
export class AvalonChatPins extends Context.Service<
  AvalonChatPins,
  {
    readonly list: (
      people: People,
      input: AvalonChatPinsInput,
    ) => Effect.Effect<AvalonChatPinsResult, AvalonChatError>;
    readonly pin: (
      people: People,
      input: AvalonChatPinInput,
    ) => Effect.Effect<AvalonChatPinsResult, AvalonChatError>;
    readonly unpin: (
      people: People,
      input: AvalonChatUnpinInput,
    ) => Effect.Effect<AvalonChatPinsResult, AvalonChatError>;
  }
>()("t3/avalon/chat/pins/AvalonChatPins") {}

/**
 * The rows every one of `people` may see pinned, in a fixed number of reads whatever the count:
 * goals only when not about money, Work, milestones and projects only, each seen by everyone, and
 * a project opened by each as its page opens it (`projectOpens`). No people is the owner level.
 */
const pinsSeen = Effect.fn("AvalonPins.seen")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  rows: ReadonlyArray<RecordRow>,
  goals: ReadonlyMap<string, AvalonGoal>,
) {
  const candidates = rows.filter((row) => {
    if (row.registerId === "goals") {
      const goal = goals.get(row.recordId);
      return goal !== undefined && !isMoneyMeasure(goal.measure);
    }
    return (
      row.registerId === "work" || row.registerId === "milestones" || row.registerId === "projects"
    );
  });
  const seen = new Set(candidates.map((row) => row.recordId));
  const checked = candidates.filter((row) => row.registerId !== "goals");
  if (people.length === 0 || checked.length === 0) return seen;
  const sql = yield* SqlClient.SqlClient;
  const ids = checked.map((row) => row.recordId);
  const visible = yield* sql<{ id: string }>`SELECT r.record_id AS id FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(ids)} AND ${viewSees(sql, people)}`;
  const shown = new Set(visible.map((row) => row.id));
  for (const id of ids) if (!shown.has(id)) seen.delete(id);
  const projects = checked.filter((row) => row.registerId === "projects" && seen.has(row.recordId));
  for (const personId of projects.length === 0 ? [] : people) {
    const projectIds = projects.map((row) => row.recordId);
    // In it, they open it; else only with a Clients place, for one they may see.
    const inIt = new Set(
      (yield* sql<{ id: string }>`SELECT r.record_id AS id FROM avalon_records r
          WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(projectIds)}
            AND ${projectOpensFor(sql, personId)}`).map((row) => row.id),
    );
    const outside = projectIds.filter((id) => !inIt.has(id));
    if (outside.length === 0) continue;
    const reaches = (yield* placesOf(orgId, personId)).clients;
    const visibleTo = reaches ? yield* teamVisible(orgId, personId, outside) : new Set<string>();
    for (const id of outside) if (!visibleTo.has(id)) seen.delete(id);
  }
  return seen;
});

const sourceValue = (
  row: RecordRow,
  now: number,
  goal: AvalonGoal | undefined,
  meta: { readonly pinId: AvalonChatPinId; readonly pinnedAt: string; readonly pinnedBy: string },
  counts: ReadonlyMap<
    string,
    { done: number; doing: number; open: number; waiting: number; late: number }
  >,
  milestones: ReadonlyMap<string, AvalonMilestone>,
): AvalonChatPin => {
  if (goal !== undefined && !isMoneyMeasure(goal.measure)) {
    const { key, title, state, measure, unit, current, target, dueOn, behind } = goal;
    return {
      ...meta,
      _tag: "goal",
      key,
      title,
      state,
      measure,
      current,
      target,
      dueOn,
      behind,
      ...(unit === undefined ? {} : { unit }),
    } satisfies AvalonChatPin;
  }
  if (row.registerId === "projects") {
    const { done, doing, open, waiting, late } = counts.get(row.recordId) ?? {
      done: 0,
      doing: 0,
      open: 0,
      waiting: 0,
      late: 0,
    };
    return {
      ...meta,
      _tag: "project",
      key: row.key,
      name: row.title,
      state: row.state,
      targetAt: row.dueAt === null ? null : iso(row.dueAt),
      targetAllDay: row.dueAllDay === 1,
      done,
      total: done + doing + open + waiting,
      late,
    } satisfies AvalonChatPin;
  }
  const { key, title, state, dueAt, dueAllDay, late, steps } = toRecord(row, now);
  if (row.registerId === "milestones") {
    const milestone = milestones.get(row.recordId);
    if (milestone !== undefined)
      return {
        ...meta,
        _tag: "task",
        key,
        title,
        state,
        dueAt,
        dueAllDay,
        late: milestone.late,
        ...(milestone.total === 0
          ? {}
          : { steps: { done: milestone.done, total: milestone.total } }),
      } satisfies AvalonChatPin;
  }
  return {
    ...meta,
    _tag: "task",
    key,
    title,
    state,
    dueAt,
    dueAllDay,
    late,
    ...(steps === undefined ? {} : { steps: { done: steps.done, total: steps.of } }),
  } satisfies AvalonChatPin;
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const refresh = yield* AvalonRefreshObserver;

  const memberOf = Effect.fn("AvalonPins.memberOf")(function* (
    people: People,
    input: AvalonChatPinsInput,
    write: boolean,
  ) {
    const person = people.find(
      (candidate) => candidate._tag === "person" && candidate.orgId === input.orgId,
    );
    if (person === undefined) return yield* notFound;
    const chat = Option.getOrUndefined(yield* repo.getChat(input));
    if (
      chat === undefined ||
      chat.archivedAt !== null ||
      !(yield* actorCanSeeChat(person, chat.chatId))
    )
      return yield* notFound;
    const member = Option.getOrUndefined(
      yield* repo.activeMember({
        ...input,
        principal: { _tag: "person", personId: person.personId },
      }),
    );
    if (member === undefined) return yield* notFound;
    if (write && member.role === "guest") return yield* notAllowed;
    return person;
  });

  const stored = Effect.fn("AvalonPins.stored")(function* (input: AvalonChatPinsInput) {
    return yield* sql<{
      pinId: string;
      recordId: string;
      pinnedAt: number;
      pinnedBy: string;
      pinnedByPersonId: string;
    }>`
      SELECT p.pin_id AS "pinId", p.record_id AS "recordId", p.pinned_at AS "pinnedAt",
        p.pinned_by_person_id AS "pinnedByPersonId",
        COALESCE(person.display_name, '') AS "pinnedBy"
      FROM avalon_chat_pins p LEFT JOIN avalon_people person
        ON person.org_id = p.org_id AND person.person_id = p.pinned_by_person_id
      WHERE p.org_id = ${input.orgId} AND p.chat_id = ${input.chatId}
      ORDER BY p.pinned_at DESC, p.rowid DESC`;
  });

  const shownTo = Effect.fn("AvalonPins.shownTo")(function* (
    person: PersonIdentity,
    pins: Effect.Success<ReturnType<typeof stored>>,
    now: number,
    known?: { readonly row: RecordRow; readonly goal: AvalonGoal | undefined },
  ) {
    const { orgId, personId } = person;
    const isOwnerLevel = yield* ownerLevel(orgId, personId);
    const people = isOwnerLevel ? [] : [personId];
    const viewer = isOwnerLevel ? AVALON_OWNER_LEVEL : viewerOfPeople(people);
    // One read of every pinned entry, whatever their number.
    const ids = [...new Set(pins.map((pin) => pin.recordId))].filter(
      (id) => id !== known?.row.recordId,
    );
    const fetched =
      ids.length === 0
        ? []
        : yield* sql<RecordRow>`${selectRecords(sql)}
            WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(ids)} ORDER BY r.record_id`;
    const byRecordId = new Map(fetched.map((row) => [row.recordId, row]));
    if (known !== undefined) byRecordId.set(known.row.recordId, known.row);
    const rows = pins.map((pin) => byRecordId.get(pin.recordId));
    const present = [...byRecordId.values()];
    const goalIds = present.flatMap((row) =>
      row.registerId === "goals" && row.recordId !== known?.row.recordId ? [row.recordId] : [],
    );
    const { goals } = yield* goalsNow(orgId, now, { money: false, recordIds: goalIds });
    const byRecord = new Map<string, AvalonGoal>(goals.map((goal) => [goal.recordId, goal]));
    if (known?.goal !== undefined) byRecord.set(known.row.recordId, known.goal);
    const seen = yield* pinsSeen(orgId, people, present, byRecord);
    const shownRows = present.filter((row) => seen.has(row.recordId));
    const counts = yield* projectCountsOf(
      orgId,
      shownRows.flatMap((row) => (row.registerId === "projects" ? [row.recordId] : [])),
      now,
      viewer,
    );
    const milestoneIds = shownRows.flatMap((row) =>
      row.registerId === "milestones" ? [row.recordId] : [],
    );
    const milestones = new Map(
      (milestoneIds.length === 0
        ? []
        : yield* milestonesOf(orgId, { recordIds: milestoneIds }, now, viewer)
      ).map((one) => [one.recordId as string, one]),
    );
    return {
      pins: pins.map((pin, index) => {
        const pinId = AvalonChatPinId.make(pin.pinId);
        const meta = { pinId, pinnedAt: iso(pin.pinnedAt), pinnedBy: pin.pinnedBy };
        const row = rows[index];
        if (row === undefined) {
          // A deleted source cannot prove that another reader used to be able to see it.
          return isOwnerLevel || pin.pinnedByPersonId === personId
            ? ({ _tag: "gone", ...meta } as const)
            : ({ _tag: "gone", pinId } as const);
        }
        if (!seen.has(row.recordId)) return { _tag: "hidden", pinId } as const;
        return sourceValue(row, now, byRecord.get(row.recordId), meta, counts, milestones);
      }),
    } satisfies AvalonChatPinsResult;
  });

  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(
      Effect.mapError((error) => (isAvalonChatError(error) ? error : unavailable)),
      Effect.provideService(SqlClient.SqlClient, sql),
    );

  return AvalonChatPins.of({
    list: Effect.fn("AvalonPins.list")(function* (people, input) {
      const person = yield* memberOf(people, input, false);
      return yield* shownTo(person, yield* stored(input), yield* Clock.currentTimeMillis);
    }, transaction),
    pin: Effect.fn("AvalonPins.pin")(function* (people, input) {
      const person = yield* memberOf(people, input, true);
      const { orgId, chatId, key } = input;
      const row = yield* byKey(orgId, key);
      if (row === undefined) return yield* notSeen;
      const pins = yield* stored(input);
      const now = yield* Clock.currentTimeMillis;
      const {
        goals: [goal],
      } = yield* goalsNow(orgId, now, {
        money: false,
        recordIds: row.registerId === "goals" ? [row.recordId] : [],
      });
      const readers = yield* teammatesIn(orgId, chatId);
      const seenByAll = yield* pinsSeen(
        orgId,
        readers,
        [row],
        new Map(goal === undefined ? [] : [[row.recordId, goal]]),
      );
      if (!seenByAll.has(row.recordId)) return yield* notSeen;
      if (pins.some((pin) => pin.recordId === row.recordId))
        return yield* shownTo(person, pins, now);
      const pinId = SecureRandom.uuidV4Unsafe();
      yield* sql`INSERT INTO avalon_chat_pins (org_id, chat_id, record_id, pinned_by_person_id, pinned_at, pin_id)
        VALUES (${orgId}, ${chatId}, ${row.recordId}, ${person.personId}, ${now}, ${pinId})`;
      yield* refresh.touch(orgId, "pins");
      return yield* shownTo(person, yield* stored(input), now, { row, goal });
    }, transaction),
    unpin: Effect.fn("AvalonPins.unpin")(function* (people, input) {
      const person = yield* memberOf(people, input, true);
      const { orgId, chatId, pinId } = input;
      const pins = yield* sql`DELETE FROM avalon_chat_pins
        WHERE org_id = ${orgId} AND chat_id = ${chatId} AND pin_id = ${pinId} RETURNING pin_id`;
      if (pins.length > 0) yield* refresh.touch(orgId, "pins");
      return yield* shownTo(person, yield* stored(input), yield* Clock.currentTimeMillis);
    }, transaction),
  });
});

export const layer = Layer.effect(AvalonChatPins, make);
