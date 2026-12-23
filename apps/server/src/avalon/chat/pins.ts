import {
  AvalonChatError,
  AvalonChatPinId,
  type AvalonChatId,
  type AvalonChatPinInput,
  type AvalonChatPinnedInInput,
  type AvalonChatPinnedInResult,
  type AvalonChatPinsInput,
  type AvalonChatPinsResult,
  type AvalonChatUnpinInput,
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
import {
  canPersonSeeRecord,
  resolveRecordForViewer,
  systemWho,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { iso } from "../work/recordRows.ts";
import { AvalonChatRepository } from "./AvalonChatRepository.ts";
import type { PersonIdentity } from "./AvalonIdentity.ts";
import { AvalonRefreshObserver } from "./AvalonRefreshHub.ts";
import { actorCanSeeChat, teammatesIn } from "./memberAccess.ts";
import { chatRefOf } from "./recordChat.ts";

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
    /** The person's own chats a record is pinned in; none for a record they can't open. */
    readonly pinnedIn: (
      people: People,
      input: AvalonChatPinnedInInput,
    ) => Effect.Effect<AvalonChatPinnedInResult, AvalonChatError>;
  }
>()("t3/avalon/chat/pins/AvalonChatPins") {}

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
    { orgId, personId }: PersonIdentity,
    pins: Effect.Success<ReturnType<typeof stored>>,
    now: number,
  ) {
    const isOwnerLevel = yield* ownerLevel(orgId, personId);
    const who = yield* whoFor(orgId, personId);
    const company = yield* (yield* spaceStore()).company(orgId);
    return {
      pins: yield* Effect.forEach(
        pins,
        Effect.fnUntraced(function* (pin) {
          const pinId = AvalonChatPinId.make(pin.pinId);
          const meta = { pinId, pinnedAt: iso(pin.pinnedAt), pinnedBy: pin.pinnedBy };
          const record = yield* resolveRecordForViewer(orgId, who, pin.recordId, company);
          if (record === undefined) {
            const there = yield* resolveRecordForViewer(orgId, systemWho(), pin.recordId, company);
            if (there !== undefined) return { _tag: "hidden", pinId } as const;
            // A deleted source cannot prove that another reader used to be able to see it.
            return isOwnerLevel || pin.pinnedByPersonId === personId
              ? ({ _tag: "gone", ...meta } as const)
              : ({ _tag: "gone", pinId } as const);
          }
          const { key, space, title, state, stage, dueAt, dueAllDay, late } = yield* chatRefOf(
            orgId,
            record,
            now,
          );
          return {
            ...meta,
            _tag: "record",
            key,
            space,
            title,
            state,
            stage,
            dueAt,
            dueAllDay,
            late,
          } as const;
        }),
      ),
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
      const record = yield* resolveRecordForViewer(
        orgId,
        yield* whoFor(orgId, person.personId),
        key,
      );
      if (record === undefined) return yield* notSeen;
      for (const reader of yield* teammatesIn(orgId, chatId))
        if (!(yield* canPersonSeeRecord(orgId, reader, record.id))) return yield* notSeen;
      const pins = yield* stored(input);
      const now = yield* Clock.currentTimeMillis;
      if (pins.some((pin) => pin.recordId === record.id)) return yield* shownTo(person, pins, now);
      const pinId = SecureRandom.uuidV4Unsafe();
      yield* sql`INSERT INTO avalon_chat_pins (org_id, chat_id, record_id, pinned_by_person_id, pinned_at, pin_id)
        VALUES (${orgId}, ${chatId}, ${record.id}, ${person.personId}, ${now}, ${pinId})`;
      yield* refresh.touch(orgId, "pins");
      return yield* shownTo(person, yield* stored(input), now);
    }, transaction),
    unpin: Effect.fn("AvalonPins.unpin")(function* (people, input) {
      const person = yield* memberOf(people, input, true);
      const { orgId, chatId, pinId } = input;
      const pins = yield* sql`DELETE FROM avalon_chat_pins
        WHERE org_id = ${orgId} AND chat_id = ${chatId} AND pin_id = ${pinId} RETURNING pin_id`;
      if (pins.length > 0) yield* refresh.touch(orgId, "pins");
      return yield* shownTo(person, yield* stored(input), yield* Clock.currentTimeMillis);
    }, transaction),
    pinnedIn: Effect.fn("AvalonPins.pinnedIn")(function* (people, { orgId, key }) {
      const person = people.find((one) => one._tag === "person" && one.orgId === orgId);
      if (person === undefined) return yield* notFound;
      const who = yield* whoFor(orgId, person.personId);
      const record = yield* resolveRecordForViewer(orgId, who, key);
      if (record === undefined) return { pins: [] };
      const pins = yield* sql<{ chatId: AvalonChatId; pinId: AvalonChatPinId }>`
        SELECT p.chat_id AS "chatId", p.pin_id AS "pinId" FROM avalon_chat_pins p
        JOIN avalon_chats c ON c.org_id = p.org_id AND c.chat_id = p.chat_id
          AND c.archived_at IS NULL
        JOIN avalon_chat_members m ON m.org_id = p.org_id AND m.chat_id = p.chat_id
          AND m.person_id = ${person.personId} AND m.left_at IS NULL AND m.role <> 'guest'
        WHERE p.org_id = ${orgId} AND p.record_id = ${record.id}
        ORDER BY p.pinned_at DESC, p.rowid DESC`;
      return { pins: yield* Effect.filter(pins, (pin) => actorCanSeeChat(person, pin.chatId)) };
    }, transaction),
  });
});

export const layer = Layer.effect(AvalonChatPins, make);
