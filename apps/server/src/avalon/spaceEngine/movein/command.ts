import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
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
import * as AvalonEnabled from "../../AvalonEnabled.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import { isOrgOwner } from "../../lead/orgState.ts";
import * as AvalonRecords from "./old/AvalonRecords.ts";
import { describeTransfer } from "./report.ts";
import { applyTransfer, MoveinError, rehearseTransfer } from "./transfer.ts";

class AvalonMoveinCliError extends Schema.TaggedError<AvalonMoveinCliError>()(
  "AvalonMoveinCliError",
  {
    message: Schema.String,
  },
) {
  /** Its words are for the owner, who is shown them and no trace of the code under them. */
  override readonly [Runtime.errorReported] = false;
}
const SAID = new Set(["MoveinError", "MoveinBackupError", "ClearAllChatsError", "AvalonChatError"]);
const encodeReport = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const RUNNING =
  "Avalon Flow's server is running on this database. Stop it first, then run this again. Nothing was changed.";

/** The company's owner, who the move is written down under; refuses anyone else. */
const ownerOf = Effect.fn("avalon.movein.owner")(function* (
  orgId: AvalonOrgId,
  asked: Option.Option<AvalonPersonId>,
) {
  const sql = yield* SqlClient.SqlClient;
  const candidates = Option.isSome(asked)
    ? [asked.value]
    : (yield* sql<{ personId: string }>`SELECT DISTINCT owner_person_id AS "personId"
          FROM avalon_agents WHERE org_id = ${orgId} ORDER BY owner_person_id`).map((row) =>
        AvalonPersonId.make(row.personId),
      );
  const found = candidates.length === 0 ? [AvalonPersonId.make(`${orgId}-owner`)] : candidates;
  const [person] = found;
  if (found.length !== 1 || person === undefined || !(yield* isOrgOwner(orgId, person)))
    return yield* new MoveinError({
      message: `Only an owner can move ${orgId} to Spaces. Pass --person with an owner's person id.`,
    });
  return person;
});

/** Opened as it is: this never runs a migration, so looking can't change the host. */
const onDatabase = (filename: string, readonly: boolean) =>
  Layer.fresh(
    AvalonRecords.layer.pipe(
      Layer.provideMerge(AvalonEventQueue.layer),
      Layer.provideMerge(NodeSqliteClient.layer({ filename, readonly })),
      Layer.provide(Layer.succeed(References.MinimumLogLevel, "Warn")),
    ),
  );

export const runMovein = Effect.fn("avalon.movein.move")(function* (input: {
  readonly dbPath: string;
  readonly serverRuntimeStatePath: string;
  readonly org: Option.Option<AvalonOrgId>;
  readonly person: Option.Option<AvalonPersonId>;
  readonly apply: boolean;
  readonly agreed: Option.Option<string>;
  readonly backup: Option.Option<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const { dbPath } = input;
  if (!(yield* fs.exists(dbPath)))
    return yield* new AvalonMoveinCliError({ message: `No database at ${dbPath}.` });
  if (input.apply) {
    if (yield* ServerOwnership.serverOwnsState(input.serverRuntimeStatePath))
      return yield* new AvalonMoveinCliError({ message: RUNNING });
    // Held to the end: a server can't start on this database while this runs.
    yield* ServerOwnership.holdServerOwnershipLock(input.serverRuntimeStatePath).pipe(
      Effect.catchTags({
        ServerAlreadyRunningError: () => new AvalonMoveinCliError({ message: RUNNING }),
      }),
    );
  }
  return yield* Effect.gen(function* () {
    const whose = chooseOrg(input.org).pipe(
      Effect.flatMap(({ orgId }) =>
        Effect.map(ownerOf(orgId, input.person), (by) => ({ orgId, by })),
      ),
    );
    return input.apply
      ? yield* applyTransfer({
          whose,
          dbPath,
          agreed: Option.getOrUndefined(input.agreed),
          backupPath: Option.getOrUndefined(input.backup),
        })
      : yield* rehearseTransfer({ whose, dbPath });
  }).pipe(
    Effect.provide(onDatabase(dbPath, !input.apply)),
    // The list is what the owner reads, and must not start under a page of database upgrades.
    Effect.provideService(References.MinimumLogLevel, "Warn"),
  );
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
  org: Flag.String("org").pipe(Flag.withSchema(AvalonOrgId), Flag.optional),
  person: Flag.String("person").pipe(
    Flag.withSchema(AvalonPersonId),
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
    Effect.fn("avalon.movein.run")(
      function* (flags) {
        const avalon = yield* AvalonEnabled.AvalonEnabled.pipe(Effect.provide(AvalonEnabled.layer));
        if (!avalon.enabled)
          return yield* new AvalonMoveinCliError({
            message:
              "Avalon Flow is off on this host. Run with AVALON_ENABLED=true, as the server does.",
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
          return yield* new AvalonMoveinCliError({
            message:
              result.verification.mismatches.length === 1
                ? "1 difference was found, so nothing was moved."
                : `${result.verification.mismatches.length} differences were found, so nothing was moved.`,
          });
      },
      Effect.mapError((error) =>
        SAID.has(error._tag) ? new AvalonMoveinCliError({ message: error.message }) : error,
      ),
      Effect.tapError((error) =>
        error._tag === "AvalonMoveinCliError" ? Console.error(error.message) : Effect.void,
      ),
    ),
  ),
);
