import { KinOrgId } from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Command, Flag, GlobalFlag } from "effect/cli";

import { authLocationFlags, resolveCliAuthConfig } from "../../cli/config.ts";
import * as ServerConfig from "../../config.ts";
import { hasPendingMigrations } from "../../persistence/Migrations.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerOwnership from "../../serverOwnership.ts";
import * as KinEnabled from "../KinEnabled.ts";
import * as AttachmentStore from "../chat/KinAttachmentStore.ts";
import * as Repository from "../chat/KinChatRepository.ts";
import {
  applyClearAllChats,
  ClearAllChatsError,
  type ClearAllChatsReport,
  planClearAllChats,
} from "../chat/clearAllChats.ts";
import { kinMigrations } from "../persistence/KinMigrations.ts";

const fail = (message: string) => Effect.fail(new ClearAllChatsError({ message }));
const isClearError = Schema.is(ClearAllChatsError);

const BACKUP_HINT =
  "Make one in a kin shell with the server stopped: systemctl --user start kin-backup, or ops/kin/host/backup.sh --dest <encrypted backup volume>. It writes <destination>/kin-YYYY-MM-DD.";

/** Pending migrations change the schema this command reads, so the server must run them first. */
const requireCurrentSchema = Effect.fn("kin.chats.requireCurrentSchema")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [kin] = yield* sql<{ latest: number | null }>`SELECT MAX(migration_id) AS latest
    FROM kin_sql_migrations`.pipe(Effect.orElseSucceed(() => [{ latest: null }]));
  const newest = kinMigrations.at(-1)?.[0] ?? 0;
  if ((yield* hasPendingMigrations()) || (kin?.latest ?? 0) !== newest)
    return yield* fail(
      "This database isn't at this build's version. Start Avalon Flow once on this build so it updates its database, stop it, then run this again. Nothing was changed.",
    );
});

const chooseOrg = Effect.fn("kin.chats.chooseOrg")(function* (requested: Option.Option<KinOrgId>) {
  const sql = yield* SqlClient.SqlClient;
  const orgs = yield* sql<{ orgId: KinOrgId; name: string }>`SELECT org_id AS "orgId", name
    FROM kin_orgs ORDER BY org_id`;
  if (Option.isSome(requested)) {
    const found = orgs.find((org) => org.orgId === requested.value);
    if (found === undefined) return yield* fail(`No company ${requested.value} on this host.`);
    return found;
  }
  if (orgs.length === 1) return orgs[0]!;
  return yield* fail(
    orgs.length === 0
      ? "No company on this host yet."
      : `This host has ${orgs.length} companies; pass --org with one of: ${orgs.map((org) => org.orgId).join(", ")}.`,
  );
});

/** Counts that change with any chat, record, turn or audit entry: equal ones mean a current copy. */
const fingerprint = Effect.fn("kin.chats.fingerprint")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly value: string }>`SELECT
    (SELECT COUNT(*) FROM kin_messages WHERE org_id = ${orgId}) || ':' ||
    (SELECT COALESCE(SUM(change_seq), 0) FROM kin_chats WHERE org_id = ${orgId}) || ':' ||
    (SELECT COUNT(*) FROM kin_records WHERE org_id = ${orgId}) || ':' ||
    (SELECT COUNT(*) FROM kin_wakeups WHERE org_id = ${orgId}) || ':' ||
    (SELECT COALESCE(MAX(seq), 0) FROM kin_audit WHERE org_id = ${orgId}) AS value`;
  return row?.value ?? "";
});

/**
 * The backup the owner names must be a copy of this database as it is now, made by `backup.sh`,
 * and hold every file the clear deletes.
 */
const checkBackup = Effect.fn("kin.chats.checkBackup")(function* (input: {
  readonly backup: string;
  readonly orgId: KinOrgId;
  readonly attachmentsDir: string;
  readonly removing: ReadonlyArray<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const candidates = [
    path.join(input.backup, "userdata", "statev2.sqlite"),
    path.join(input.backup, "statev2.sqlite"),
  ];
  let database: string | undefined;
  for (const candidate of candidates)
    if (database === undefined && (yield* fs.exists(candidate))) database = candidate;
  if (database === undefined)
    return yield* fail(`No backup database in ${input.backup}. ${BACKUP_HINT}`);
  const live = yield* fingerprint(input.orgId);
  const copied = yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [check] = yield* sql<{ quick_check: string }>`PRAGMA quick_check`;
    return check?.quick_check === "ok" ? yield* fingerprint(input.orgId) : undefined;
  }).pipe(
    Effect.provide(NodeSqliteClient.layer({ filename: database, readonly: true })),
    Effect.orElseSucceed(() => undefined),
  );
  if (copied === undefined)
    return yield* fail(`The backup database ${database} doesn't open cleanly. ${BACKUP_HINT}`);
  if (copied !== live)
    return yield* fail(
      `The backup in ${input.backup} isn't a copy of the database as it is now. ${BACKUP_HINT}`,
    );
  const backupFiles = path.join(path.dirname(database), "attachments");
  let missing = 0;
  for (const file of input.removing)
    if (!(yield* fs.exists(path.join(backupFiles, path.relative(input.attachmentsDir, file)))))
      missing += 1;
  if (missing > 0)
    return yield* fail(
      `The backup in ${input.backup} lacks ${missing} of the files this would delete. ${BACKUP_HINT}`,
    );
  return database;
});

const print = Effect.fn("kin.chats.print")(function* (
  report: ClearAllChatsReport,
  orgName: string,
  dryRun: boolean,
) {
  const go = dryRun ? "would go" : "went";
  yield* Console.log(
    `${dryRun ? "Dry run: nothing was changed." : "Done."} Every chat in ${orgName} (${report.orgId}).`,
  );
  yield* Console.log(`Chats with something in them: ${report.chatsCleared}`);
  const rows = report.tables.filter((row) => row.before > 0 || row.after > 0);
  const width = Math.max(...rows.map((row) => row.table.length), 5);
  yield* Console.log(`\nRows by table (${go} / stay):`);
  for (const row of rows.toSorted(
    (a, b) => b.before - b.after - (a.before - a.after) || a.table.localeCompare(b.table),
  ))
    yield* Console.log(
      `  ${row.table.padEnd(width)}  ${String(Math.max(0, row.before - row.after)).padStart(9)} ${go}  ${String(row.after).padStart(9)} stay${row.after > row.before ? ` (${row.after - row.before} added)` : ""}`,
    );
  const changed = Object.entries(report.changed);
  if (changed.length > 0) {
    yield* Console.log(`\nKept, but changed:`);
    for (const [what, count] of changed) yield* Console.log(`  ${what}: ${count}`);
  }
  yield* Console.log(
    `\nFiles ${dryRun ? "to delete" : "deleted"}: ${report.filesRemoved.files} (${formatBytes(report.filesRemoved.bytes)}), sent only in chats.`,
  );
  yield* Console.log(
    `Files kept: ${report.filesKept.files} (${formatBytes(report.filesKept.bytes)}), named by a bill, document, statement, picture, comment, Files copy, person's picture or the logo.`,
  );
  yield* Console.log(
    `Agent session transcripts ${dryRun ? "to delete" : "deleted"}: ${report.transcriptsRemoved.files} (${formatBytes(report.transcriptsRemoved.bytes)}).`,
  );
});

/** The whole command against one host's state, with the server's ownership lock held. */
export const runClearAllChats = Effect.fn("kin.chats.clearAll")(function* (input: {
  readonly dbPath: string;
  readonly attachmentsDir: string;
  readonly serverRuntimeStatePath: string;
  readonly org: Option.Option<KinOrgId>;
  readonly apply: boolean;
  readonly backup: Option.Option<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  // Held to the end: a server can't start on this database while the clear runs.
  yield* ServerOwnership.holdServerOwnershipLock(input.serverRuntimeStatePath).pipe(
    Effect.catchTags({
      ServerAlreadyRunningError: () =>
        fail(
          "Avalon Flow's server is running on this database. Stop it first (in a kin shell: systemctl --user stop kin-server), then run this again. Nothing was changed.",
        ),
    }),
  );
  if (!(yield* fs.exists(input.dbPath))) return yield* fail(`No database at ${input.dbPath}.`);
  const store = yield* AttachmentStore.KinAttachmentStore;
  return yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* requireCurrentSchema();
    const org = yield* chooseOrg(input.org);
    const plan = yield* planClearAllChats(org.orgId);
    if (!input.apply) {
      yield* print(plan, org.name, true);
      yield* Console.log(
        "\nTo clear for real: keep the server stopped, make a backup, then run this again with --apply --backup <the backup's folder>.",
      );
      return plan;
    }
    if (plan.empty) {
      yield* Console.log(`Nothing to clear in ${org.name}: every chat is already empty.`);
      return plan;
    }
    if (Option.isNone(input.backup))
      return yield* fail(`--apply needs --backup <folder>. ${BACKUP_HINT}`);
    const removing = yield* store.stored(plan.attachmentIds);
    const database = yield* checkBackup({
      backup: input.backup.value,
      orgId: org.orgId,
      attachmentsDir: input.attachmentsDir,
      removing: removing.map((file) => file.path),
    });
    yield* Console.log(`Backup checked: ${database} is a copy of the database as it is now.`);
    const done = yield* applyClearAllChats(org.orgId);
    yield* print(done, org.name, false);
    const [check] = yield* sql<{ quick_check: string }>`PRAGMA quick_check`;
    yield* Console.log(
      `\nDatabase compacted (VACUUM) and its write-ahead log emptied; integrity check: ${check?.quick_check ?? "no answer"}. To undo, restore ${input.backup.value} as ops/kin/host/restore.md says.`,
    );
    return done;
  }).pipe(
    Effect.provide(
      // Fresh: a layer already built for another database must never answer for this one.
      Layer.fresh(Repository.layer).pipe(
        Layer.provideMerge(NodeSqliteClient.layer({ filename: input.dbPath })),
      ),
    ),
  );
}, Effect.scoped);

export const chatsCommand = Command.make("chats").pipe(
  Command.withDescription("Every chat in a company, at once."),
  Command.withSubcommands([
    Command.make("clear-all", {
      ...authLocationFlags,
      org: Flag.String("org").pipe(
        Flag.withSchema(KinOrgId),
        Flag.withDescription("The company to clear. Needed only when the host has more than one."),
        Flag.optional,
      ),
      apply: Flag.Boolean("apply").pipe(
        Flag.withDescription("Clear for real. Without it, only reports what would go."),
        Flag.withDefault(false),
      ),
      backup: Flag.String("backup").pipe(
        Flag.withDescription(
          "With --apply: the folder ops/kin/host/backup.sh wrote after the server stopped.",
        ),
        Flag.optional,
      ),
    }).pipe(
      Command.withDescription(
        "Empties every chat in the company for good: messages, cards, files sent only in chats, waiting items, open questions, queued chat work and the agents' conversations. Bills, money, records, documents, files, contacts, tasks, schedules, connections, people, agents, settings, the audit log and memory stay. Needs the server stopped. Without --apply it only reports.",
      ),
      Command.withHandler(
        Effect.fn("kin.chats.clearAllCommand")(
          function* (flags) {
            const kin = yield* KinEnabled.KinEnabled.pipe(Effect.provide(KinEnabled.layer));
            if (!kin.enabled)
              return yield* fail(
                "Avalon Flow is off on this host. Run with KIN_ENABLED=true, as the server does.",
              );
            const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
              quietLogs: true,
            });
            const paths = yield* ServerConfig.ServerConfig.pipe(
              Effect.provide(ServerConfig.layer(config)),
            );
            yield* runClearAllChats({
              dbPath: paths.dbPath,
              attachmentsDir: paths.attachmentsDir,
              serverRuntimeStatePath: paths.serverRuntimeStatePath,
              org: flags.org,
              apply: flags.apply,
              backup: flags.backup,
            }).pipe(
              Effect.provide(
                AttachmentStore.layer.pipe(
                  Layer.provideMerge(DocumentText.layer),
                  Layer.provideMerge(ServerConfig.layer(config)),
                ),
              ),
            );
          },
          Effect.tapError((error) =>
            isClearError(error) ? Console.error(error.message) : Effect.void,
          ),
        ),
      ),
    ),
  ]),
);
