import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_COMPANY_SETTINGS,
  AVALON_COMPANY_SETTINGS_DEFAULTS,
  AvalonCompanySettingsValues,
  type AvalonCompanySettingsRead,
  type AvalonCompanySettingsSetInput,
} from "@t3tools/contracts/avalonCompanySettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type { PersistenceSqlError } from "../../persistence/Errors.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";

const decodeDocument = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.JsonObject));
const decodeValues = Schema.decodeUnknownEffect(AvalonCompanySettingsValues);
const encodeDocument = Schema.encodeEffect(
  Schema.fromJsonString(Schema.StructWithRest(AvalonCompanySettingsValues, [Schema.JsonObject])),
);
const notAllowed = new AvalonChatError({
  reason: "not_allowed",
  message: "Only owners and teammates who manage company settings can change them.",
});
const invalid = new AvalonChatError({
  reason: "invalid_state",
  message: "Invalid company settings.",
});

export class AvalonCompanySettings extends Context.Service<
  AvalonCompanySettings,
  {
    readonly get: (
      orgId: AvalonOrgId,
    ) => Effect.Effect<AvalonCompanySettingsRead, SqlError.SqlError>;
    readonly scheduledRunCap: (
      person: PersonIdentity,
    ) => Effect.Effect<number, PersistenceSqlError | SqlError.SqlError>;
    readonly view: (
      people: ReadonlyArray<PersonIdentity>,
      orgId: AvalonOrgId,
    ) => Effect.Effect<
      AvalonCompanySettingsRead,
      AvalonChatError | PersistenceSqlError | SqlError.SqlError
    >;
    readonly set: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonCompanySettingsSetInput,
    ) => Effect.Effect<
      AvalonCompanySettingsRead,
      AvalonChatError | PersistenceSqlError | SqlError.SqlError
    >;
  }
>()("t3/avalon/companySettings/AvalonCompanySettings") {}

export const readCompanySettings = Effect.fn("AvalonCompanySettings.read")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ json: string; rev: number }>`
      SELECT settings_json AS json, rev FROM avalon_company_settings WHERE org_id = ${orgId}`;
  let document: Schema.JsonObject = {};
  let values: typeof AvalonCompanySettingsValues.Type = AVALON_COMPANY_SETTINGS_DEFAULTS;
  if (row !== undefined) {
    yield* Effect.gen(function* () {
      document = yield* decodeDocument(row.json);
      values = yield* decodeValues(document);
    }).pipe(
      Effect.catch(() =>
        Effect.logWarning("Avalon company settings are unreadable. Using defaults."),
      ),
    );
  }
  return { current: { orgId, rev: row?.rev ?? 0, values }, document };
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const read = (orgId: AvalonOrgId) =>
    readCompanySettings(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  const get = Effect.fn("AvalonCompanySettings.get")(function* (orgId: AvalonOrgId) {
    return (yield* read(orgId)).current;
  });

  const requireCompany = Effect.fn("AvalonCompanySettings.requireCompany")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
  ) {
    const person = people.find((candidate) => candidate.orgId === orgId);
    if (
      person === undefined ||
      !(yield* holds(orgId, person.personId, "company").pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ))
    )
      return yield* notAllowed;
  });

  return AvalonCompanySettings.of({
    get,
    scheduledRunCap: Effect.fn("AvalonCompanySettings.scheduledRunCap")(function* ({
      orgId,
      personId,
    }: PersonIdentity) {
      const isOwner = yield* ownerLevel(orgId, personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      const { values } = yield* get(orgId);
      const key = isOwner ? "scheduledRunOwnerDailyCap" : "scheduledRunMemberDailyCap";
      return values[key] ?? AVALON_COMPANY_SETTINGS[key].default;
    }),
    view: Effect.fn("AvalonCompanySettings.view")(function* (
      people: ReadonlyArray<PersonIdentity>,
      orgId: AvalonOrgId,
    ) {
      yield* requireCompany(people, orgId);
      return yield* get(orgId);
    }),
    set: Effect.fn("AvalonCompanySettings.set")(
      function* (people: ReadonlyArray<PersonIdentity>, input: AvalonCompanySettingsSetInput) {
        const { orgId, key, value, rev } = input;
        yield* requireCompany(people, orgId);
        const { current, document } = yield* read(orgId);
        if (rev !== current.rev)
          return yield* new AvalonChatError({
            reason: "conflict",
            message: "The company settings changed since you read them. Read them again and retry.",
          });
        const values = { ...current.values, [key]: value };
        const json = yield* encodeDocument({ ...document, ...values }).pipe(
          Effect.mapError(() => invalid),
        );
        const nextRev = rev + 1;
        yield* sql`INSERT INTO avalon_company_settings (org_id, settings_json, rev)
          VALUES (${orgId}, ${json}, ${nextRev})
          ON CONFLICT (org_id) DO UPDATE SET settings_json = excluded.settings_json, rev = excluded.rev`;
        yield* (yield* AvalonRefreshObserver).touch(orgId, "company");
        return { orgId, rev: nextRev, values };
      },
      (effect) => sql.withTransaction(effect),
    ),
  });
});

export const layer = Layer.effect(AvalonCompanySettings, make);
