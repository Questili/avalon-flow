import { KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Command, Flag, GlobalFlag } from "effect/cli";

import { authLocationFlags, resolveCliAuthConfig } from "../../../cli/config.ts";
import * as ServerConfig from "../../../config.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import { announceToServer, cliChanges } from "../../cli/announce.ts";
import * as KinEnabled from "../../KinEnabled.ts";
import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import { isOrgOwner } from "../../lead/orgState.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import * as KinRecords from "../../work/KinRecords.ts";
import { describeTransfer } from "./report.ts";
import { applyTransfer, rehearseTransfer } from "./transfer.ts";

class KinMoveinCliError extends Schema.TaggedError<KinMoveinCliError>()("KinMoveinCliError", {
  message: Schema.String,
}) {}
const isCliError = Schema.is(KinMoveinCliError);
const encodeReport = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Resolves the company owner for this host command; refuses anyone who is not an owner. */
const ownerOf = Effect.fn("kin.movein.owner")(function* (
  orgId: KinOrgId,
  asked: Option.Option<KinPersonId>,
) {
  const sql = yield* SqlClient.SqlClient;
  const candidates = Option.isSome(asked)
    ? [asked.value]
    : (yield* sql<{ personId: string }>`SELECT DISTINCT owner_person_id AS "personId"
          FROM kin_agents WHERE org_id = ${orgId} ORDER BY owner_person_id`).map((row) =>
        KinPersonId.make(row.personId),
      );
  const fallback = candidates.length === 0 ? [KinPersonId.make(`${orgId}-owner`)] : candidates;
  const [person] = fallback;
  if (fallback.length !== 1 || person === undefined || !(yield* isOrgOwner(orgId, person)))
    return yield* new KinMoveinCliError({
      message: `Only an owner can move ${orgId} to Spaces. Pass --person with an owner's person id.`,
    });
  return person;
});

export const moveinCommand = Command.make("movein", {
  ...authLocationFlags,
  apply: Flag.Boolean("apply").pipe(
    Flag.withDescription(
      "Do the one-time transfer for real after taking and verifying a backup. Without this flag, rehearses on a copy.",
    ),
    Flag.withDefault(false),
  ),
  backup: Flag.String("backup").pipe(
    Flag.withDescription(
      "Path for the verified pre-transfer SQLite backup (with --apply). Defaults beside the database.",
    ),
    Flag.optional,
  ),
  org: Flag.String("org").pipe(
    Flag.withSchema(KinOrgId),
    Flag.withDefault(KinOrgId.make("kin-default")),
  ),
  person: Flag.String("person").pipe(
    Flag.withSchema(KinPersonId),
    Flag.withDescription("The owner's person id, when Avalon Flow can't tell it from the org."),
    Flag.optional,
  ),
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print the report as JSON."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "One-time transfer of this host's existing clients, projects, tasks, deals, invoices, spending and bank into Spaces. Rehearses on a copy unless --apply is passed.",
  ),
  Command.withHandler(
    Effect.fn("kin.movein.run")(
      function* (flags) {
        const kin = yield* KinEnabled.KinEnabled.pipe(Effect.provide(KinEnabled.layer));
        if (!kin.enabled)
          return yield* new KinMoveinCliError({
            message:
              "Avalon Flow is off on this host. Run with KIN_ENABLED=true, as the server does.",
          });
        const logLevel = yield* GlobalFlag.LogLevel;
        const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: flags.json });
        const changes = cliChanges();
        const outcome = yield* Effect.gen(function* () {
          const owner = yield* ownerOf(flags.org, flags.person);
          const { dbPath } = yield* ServerConfig.ServerConfig;
          const result = flags.apply
            ? yield* applyTransfer({
                orgId: flags.org,
                by: owner,
                dbPath,
                backupPath: Option.getOrUndefined(flags.backup),
              })
            : yield* rehearseTransfer({
                orgId: flags.org,
                by: owner,
              });
          if (flags.apply && result.status === "transferred" && result.verification.ok)
            changes.records(flags.org);
          return {
            result,
            text: flags.json ? encodeReport(result) : describeTransfer(result, dbPath),
          };
        }).pipe(
          Effect.provide(
            KinRecords.layer.pipe(
              Layer.provideMerge(KinEventQueue.layer),
              Layer.provideMerge(KinPersistence.layer),
              Layer.provideMerge(SqlitePersistence.layerConfig),
              Layer.provideMerge(ServerConfig.layer(config)),
              Layer.provide(changes.layer),
              Layer.provide(Layer.succeed(References.MinimumLogLevel, "Warn")),
            ),
          ),
        );
        yield* announceToServer(config, changes.all());
        yield* Console.log(outcome.text);
        if (outcome.result.status === "transferred" && !outcome.result.verification.ok) {
          return yield* new KinMoveinCliError({
            message: `Transfer verification found ${outcome.result.verification.mismatches.length} mismatch(es).`,
          });
        }
      },
      Effect.tapError((error) =>
        isCliError(error) ||
        error._tag === "MoveinError" ||
        error._tag === "MoveinBackupError" ||
        error._tag === "KinChatError"
          ? Console.error(error.message)
          : Effect.void,
      ),
    ),
  ),
);
