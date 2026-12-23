import { KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Command, Flag, GlobalFlag } from "effect/cli";

import { authLocationFlags, resolveCliAuthConfig } from "../../../cli/config.ts";
import * as ProcessRunner from "../../../processRunner.ts";
import * as ServerOwnership from "../../../serverOwnership.ts";
import { chooseOrg } from "../../cli/chatsCommand.ts";
import * as KinEnabled from "../../KinEnabled.ts";
import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import { isOrgOwner } from "../../lead/orgState.ts";
import * as KinRecords from "./old/KinRecords.ts";
import { describeTransfer } from "./report.ts";
import { applyTransfer, rehearseTransfer } from "./transfer.ts";

class KinMoveinCliError extends Schema.TaggedError<KinMoveinCliError>()("KinMoveinCliError", {
  message: Schema.String,
}) {
  /** Its words are for the owner, who is shown them and no trace of the code under them. */
  override readonly [Runtime.errorReported] = false;
}
const SAID = new Set(["MoveinError", "MoveinBackupError", "ClearAllChatsError", "KinChatError"]);
const encodeReport = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const RUNNING =
  "Avalon Flow's server is running on this database. Stop it first, then run this again. Nothing was changed.";

/** The company's owner, who the move is written down under; refuses anyone else. */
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
  const found = candidates.length === 0 ? [KinPersonId.make(`${orgId}-owner`)] : candidates;
  const [person] = found;
  if (found.length !== 1 || person === undefined || !(yield* isOrgOwner(orgId, person)))
    return yield* new KinMoveinCliError({
      message: `Only an owner can move ${orgId} to Spaces. Pass --person with an owner's person id.`,
    });
  return person;
});

/** Opened as it is: this never runs a migration, so looking can't change the host. */
const onDatabase = (filename: string, readonly: boolean) =>
  Layer.fresh(
    KinRecords.layer.pipe(
      Layer.provideMerge(KinEventQueue.layer),
      Layer.provideMerge(NodeSqliteClient.layer({ filename, readonly })),
      Layer.provide(Layer.succeed(References.MinimumLogLevel, "Warn")),
    ),
  );

export const runMovein = Effect.fn("kin.movein.move")(function* (input: {
  readonly dbPath: string;
  readonly serverRuntimeStatePath: string;
  readonly org: Option.Option<KinOrgId>;
  readonly person: Option.Option<KinPersonId>;
  readonly apply: boolean;
  readonly agreed: Option.Option<string>;
  readonly backup: Option.Option<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const { dbPath } = input;
  if (!(yield* fs.exists(dbPath)))
    return yield* new KinMoveinCliError({ message: `No database at ${dbPath}.` });
  if (input.apply) {
    if (yield* ServerOwnership.serverOwnsState(input.serverRuntimeStatePath))
      return yield* new KinMoveinCliError({ message: RUNNING });
    // Held to the end: a server can't start on this database while this runs.
    yield* ServerOwnership.holdServerOwnershipLock(input.serverRuntimeStatePath).pipe(
      Effect.catchTags({
        ServerAlreadyRunningError: () => new KinMoveinCliError({ message: RUNNING }),
      }),
    );
  }
  return yield* Effect.gen(function* () {
    const { orgId } = yield* chooseOrg(input.org);
    const by = yield* ownerOf(orgId, input.person);
    return input.apply
      ? yield* applyTransfer({
          orgId,
          by,
          dbPath,
          agreed: Option.getOrUndefined(input.agreed),
          backupPath: Option.getOrUndefined(input.backup),
        })
      : yield* rehearseTransfer({ orgId, by, dbPath });
  }).pipe(Effect.provide(onDatabase(dbPath, !input.apply)));
}, Effect.scoped);

export const moveinCommand = Command.make("movein", {
  ...authLocationFlags,
  apply: Flag.Boolean("apply").pipe(
    Flag.withDescription(
      "Move the company for real, with the server stopped. Without this, it is rehearsed on a copy and nothing changes.",
    ),
    Flag.withDefault(false),
  ),
  agreed: Flag.String("agreed").pipe(
    Flag.withDescription("The code the rehearsal printed: yes to what it said stays behind."),
    Flag.optional,
  ),
  backup: Flag.String("backup").pipe(
    Flag.withDescription("Where the backup goes, with --apply. Beside the database if not given."),
    Flag.optional,
  ),
  org: Flag.String("org").pipe(Flag.withSchema(KinOrgId), Flag.optional),
  person: Flag.String("person").pipe(
    Flag.withSchema(KinPersonId),
    Flag.withDescription("The owner's person id, when it can't be told from the company."),
    Flag.optional,
  ),
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print the report as JSON."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Move this company's clients, projects, tasks, deals, invoices, spending, bank and its own lists into Spaces, once. Rehearses on a copy unless --apply is given.",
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
        const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
          quietLogs: flags.json,
        });
        const result = yield* runMovein({
          dbPath: config.dbPath,
          serverRuntimeStatePath: config.serverRuntimeStatePath,
          org: flags.org,
          person: flags.person,
          apply: flags.apply,
          agreed: flags.agreed,
          backup: flags.backup,
        }).pipe(Effect.provide(ProcessRunner.layer));
        yield* Console.log(
          flags.json ? encodeReport(result) : describeTransfer(result, config.dbPath),
        );
        if (result.status === "transferred" && !result.verification.ok)
          return yield* new KinMoveinCliError({
            message:
              result.verification.mismatches.length === 1
                ? "1 difference was found, so nothing was moved."
                : `${result.verification.mismatches.length} differences were found, so nothing was moved.`,
          });
      },
      Effect.mapError((error) =>
        SAID.has(error._tag) ? new KinMoveinCliError({ message: error.message }) : error,
      ),
      Effect.tapError((error) =>
        error._tag === "KinMoveinCliError" ? Console.error(error.message) : Effect.void,
      ),
    ),
  ),
);
