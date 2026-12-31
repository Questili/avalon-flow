import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AvalonOwnerTimeZone as OwnerTimeZoneInput,
  AvalonOwnerTimeZoneRead as OwnerTimeZone,
  type AvalonOwnerTimeZoneGetInput,
} from "@t3tools/contracts/avalonTriggers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { PersistenceSqlError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { holds } from "../people/handoverRows.ts";
import { readOwnerZone } from "../work/recordRows.ts";
import type * as Routines from "./routines.ts";
import { changingCompany } from "../work/companyHistory.ts";

type TimeZoneError = AvalonChatError | PersistenceSqlError;

const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow organization not found.",
});
const notAllowed = new AvalonChatError({
  reason: "not_allowed",
  message: "Only owners and teammates who manage company settings can set Avalon Flow's time zone.",
});
const invalid = new AvalonChatError({
  reason: "invalid_state",
  message: "Invalid Avalon Flow time zone.",
});
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const isChatError = Schema.is(AvalonChatError);
const isPersistenceError = Schema.is(PersistenceSqlError);
const mapError = (cause: unknown): TimeZoneError =>
  SqlError.isSqlError(cause)
    ? toPersistenceSqlError("AvalonOwnerTimeZone")(cause)
    : isChatError(cause) || isPersistenceError(cause)
      ? cause
      : invalid;
const decode = Schema.decodeUnknownEffect(OwnerTimeZone);
const decodeInput = Schema.decodeUnknownEffect(OwnerTimeZoneInput);

/** The owner's zone. Writes go through the lead runtime's routines, which reschedule triggers. */
export class AvalonOwnerTimeZone extends Context.Service<
  AvalonOwnerTimeZone,
  {
    readonly get: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonOwnerTimeZoneGetInput,
    ) => Effect.Effect<OwnerTimeZone, TimeZoneError>;
    readonly set: (
      people: ReadonlyArray<PersonIdentity>,
      input: OwnerTimeZoneInput,
    ) => Effect.Effect<OwnerTimeZone, TimeZoneError>;
    readonly attach: (
      routines: Routines.AvalonRoutines["Service"],
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/avalon/triggers/ownerTimeZone/AvalonOwnerTimeZone") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  let attached: Routines.AvalonRoutines["Service"] | undefined;

  const member = Effect.fn("AvalonOwnerTimeZone.member")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
  ) {
    const person = people.find((candidate) => candidate.orgId === orgId);
    if (person === undefined) return yield* notFound;
    const rows =
      yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${person.personId} ORDER BY person_id`;
    if (rows.length === 0) return yield* notFound;
    return person;
  });
  const requireCompany = Effect.fn("AvalonOwnerTimeZone.requireCompany")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
  ) {
    const person = yield* member(people, orgId);
    const allowed = yield* holds(orgId, person.personId, "company").pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (!allowed) return yield* notAllowed;
  });
  const read = Effect.fn("AvalonOwnerTimeZone.read")(function* (orgId: AvalonOrgId) {
    const { zone, source } = yield* readOwnerZone(orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (source === "invalid")
      yield* Effect.logWarning("Avalon saved company time zone is invalid", { orgId });
    return yield* decode({
      orgId,
      timeZone: zone,
      ...(source === "stored" ? {} : { fromHost: true }),
    });
  });

  return AvalonOwnerTimeZone.of({
    // Due times show in this zone for everyone.
    get: Effect.fn("AvalonOwnerTimeZone.get")(function* (people, input) {
      yield* member(people, input.orgId);
      return yield* read(input.orgId);
    }, Effect.mapError(mapError)),
    set: Effect.fn("AvalonOwnerTimeZone.set")(function* (people, input) {
      const { orgId, timeZone, chosen } = yield* decodeInput(input);
      const by = people.find((one) => one.orgId === orgId)?.personId ?? null;
      yield* requireCompany(people, orgId);
      // Apps from before `chosen` still send the owner's device zone each time they open.
      const now = yield* read(orgId);
      if (chosen !== true && now.fromHost !== true) return now;
      if (attached === undefined) return yield* unavailable;
      yield* changingCompany({ orgId, by }, attached.setTimeZone(orgId, timeZone)).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.tapError((cause) =>
          Effect.logWarning("Avalon time zone not saved", { orgId, cause }),
        ),
        Effect.mapError(() => unavailable),
      );
      return yield* read(orgId);
    }, Effect.mapError(mapError)),
    attach: Effect.fn("AvalonOwnerTimeZone.attach")(function* (next) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          attached = next;
        }),
        () =>
          Effect.sync(() => {
            if (attached === next) attached = undefined;
          }),
      );
    }),
  });
});

export const layer = Layer.effect(AvalonOwnerTimeZone, make);
