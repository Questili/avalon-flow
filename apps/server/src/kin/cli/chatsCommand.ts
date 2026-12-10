import { KinOrgId } from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import * as HostProcess from "@t3tools/shared/HostProcess";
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
import * as ProcessRunner from "../../processRunner.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerOwnership from "../../serverOwnership.ts";
import * as KinEnabled from "../KinEnabled.ts";
import * as AttachmentStore from "../chat/KinAttachmentStore.ts";
import * as Repository from "../chat/KinChatRepository.ts";
import { agentThreadStoresLayer } from "../chat/clearAgentThreads.ts";
import {
  ClearAllChatsError,
  type ClearAllChatsReport,
  removeClearedFiles,
  runClearInTransaction,
} from "../chat/clearAllChats.ts";
import { transcriptRoots, type TranscriptRoots } from "../chat/clearTranscripts.ts";
import { kinMigrations } from "../persistence/KinMigrations.ts";

const fail = (message: string) => Effect.fail(new ClearAllChatsError({ message }));
const isClearError = Schema.is(ClearAllChatsError);

const BACKUP_HINT =
  "Make one in a kin shell with the server stopped: systemctl --user start kin-backup, or ops/kin/host/backup.sh --dest <encrypted backup volume>. It writes <destination>/kin-YYYY-MM-DD.";
const SERVER_RUNNING =
  "Avalon Flow's server is running on this database. Stop it first (in a kin shell: systemctl --user stop kin-server), then run this again. Nothing was changed.";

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

/** Rows in every table: a backup made since the server stopped has exactly these. */
const rowCounts = Effect.fn("kin.chats.rowCounts")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%'
    ORDER BY name`;
  const counts = new Map<string, number>();
  for (const { name } of tables) {
    const [row] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM ${sql(name)}`;
    counts.set(name, row?.count ?? 0);
  }
  return counts;
});

/** Every file under `folder`, counted with its bytes. */
const folderTotal = Effect.fn("kin.chats.folderTotal")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!(yield* fs.exists(folder))) return { files: 0, bytes: 0 };
  let files = 0;
  let bytes = 0;
  for (const name of yield* fs.readDirectory(folder, { recursive: true })) {
    const info = yield* fs.stat(path.join(folder, name)).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") continue;
    files += 1;
    bytes += Number(info.value.size);
  }
  return { files, bytes };
});

const within = (path: Path.Path, outer: string, inner: string) =>
  inner === outer || inner.startsWith(`${outer}${path.sep}`);

/**
 * The backup the owner names must be outside the state folder, open cleanly, hold the same rows
 * in every table as this database now, and the same attachments, by count and bytes.
 */
const checkBackup = Effect.fn("kin.chats.checkBackup")(function* (input: {
  readonly backup: string;
  readonly dbPath: string;
  readonly attachmentsDir: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const real = (file: string) =>
    fs.realPath(file).pipe(Effect.orElseSucceed(() => path.resolve(file)));
  if (!(yield* fs.exists(input.backup)))
    return yield* fail(`No backup folder ${input.backup}. ${BACKUP_HINT}`);
  const backup = yield* real(input.backup);
  const state = yield* real(path.dirname(input.dbPath));
  if (within(path, state, backup) || within(path, backup, state))
    return yield* fail(
      `The backup ${input.backup} is inside the folder it backs up, or holds it; name the copy backup.sh made elsewhere. ${BACKUP_HINT}`,
    );
  let database: string | undefined;
  for (const candidate of [
    path.join(backup, "userdata", "statev2.sqlite"),
    path.join(backup, "statev2.sqlite"),
  ])
    if (database === undefined && (yield* fs.exists(candidate))) database = candidate;
  if (database === undefined)
    return yield* fail(`No backup database in ${input.backup}. ${BACKUP_HINT}`);
  const live = yield* rowCounts();
  const copied = yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const checks = yield* sql<{ quick_check: string }>`PRAGMA quick_check`;
    return checks.length === 1 && checks[0]?.quick_check === "ok" ? yield* rowCounts() : undefined;
  }).pipe(
    Effect.provide(Layer.fresh(NodeSqliteClient.layer({ filename: database, readonly: true }))),
    Effect.orElseSucceed(() => undefined),
  );
  if (copied === undefined)
    return yield* fail(`The backup database ${database} doesn't open cleanly. ${BACKUP_HINT}`);
  const differ = [...new Set([...live.keys(), ...copied.keys()])].filter(
    (table) => live.get(table) !== copied.get(table),
  );
  if (differ.length > 0)
    return yield* fail(
      `The backup in ${input.backup} isn't a copy of the database as it is now (${differ.slice(0, 5).join(", ")} differ). ${BACKUP_HINT}`,
    );
  const liveFiles = yield* folderTotal(input.attachmentsDir);
  const backupFiles = yield* folderTotal(path.join(path.dirname(database), "attachments"));
  if (liveFiles.files !== backupFiles.files || liveFiles.bytes !== backupFiles.bytes)
    return yield* fail(
      `The backup in ${input.backup} holds ${backupFiles.files} files (${formatBytes(backupFiles.bytes)}) where this host has ${liveFiles.files} (${formatBytes(liveFiles.bytes)}). ${BACKUP_HINT}`,
    );
  return { database, folder: backup };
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
  yield* Console.log(
    `Groups and task chats ${dryRun ? "to delete" : "deleted"}: ${report.groupsDeleted}`,
  );
  for (const group of report.groupsKept)
    yield* Console.log(
      `  Kept empty: ${group.title ?? group.chatId}, because ${group.namedBy.join(", ")} names it.`,
    );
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
    `\nAgents' conversations ${dryRun ? "to delete" : "deleted"} in T3: ${report.threads.deleted} (${report.threads.purgedNow} emptied now, the rest when the server next starts).`,
  );
  yield* Console.log(
    `Files ${dryRun ? "to delete" : "deleted"}: ${report.filesRemoved.files} (${formatBytes(report.filesRemoved.bytes)}), named by nothing that stays.`,
  );
  yield* Console.log(
    `Files kept, could not prove chat-only: ${report.filesKept.files} (${formatBytes(report.filesKept.bytes)}).`,
  );
  for (const [at, count] of Object.entries(report.filesKept.namedBy).toSorted())
    yield* Console.log(`  named in ${at}: ${count}`);
  const transcriptBytes = report.transcripts.reduce((sum, file) => sum + file.bytes, 0);
  yield* Console.log(
    `Agent transcripts ${dryRun ? "to delete" : "deleted"}: ${report.transcripts.length} (${formatBytes(transcriptBytes)}).`,
  );
  for (const skipped of report.transcriptsSkipped)
    yield* Console.log(`  Left: ${skipped.what} (${skipped.why})`);
  if (report.sending > 0)
    yield* Console.log(
      `\n${report.sending} confirmed mail ${report.sending === 1 ? "is" : "are"} still going out. Start Avalon Flow, wait until it has sent ${report.sending === 1 ? "it" : "them"}, stop it, then run this again: --apply refuses until then.`,
    );
});

/** The database at `dbPath`, with the services the clear reads and writes through. */
const onDatabase = (filename: string) =>
  // Fresh: a layer already built for another database must never answer for this one.
  Layer.mergeAll(Layer.fresh(Repository.layer), Layer.fresh(agentThreadStoresLayer)).pipe(
    Layer.provideMerge(Layer.fresh(NodeSqliteClient.layer({ filename }))),
  );

/**
 * The clear run on a private copy of the database, so the live one is only read: its files, the
 * log and its index included. The copy goes when the run ends.
 */
const planOnCopy = Effect.fn("kin.chats.planOnCopy")(function* (input: {
  readonly dbPath: string;
  readonly org: Option.Option<KinOrgId>;
  readonly roots: TranscriptRoots;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "kin-clear-all-" });
  yield* fs.chmod(folder, 0o700);
  const copy = path.join(folder, path.basename(input.dbPath));
  for (const suffix of ["", "-wal", "-shm"])
    if (yield* fs.exists(`${input.dbPath}${suffix}`))
      yield* fs.copyFile(`${input.dbPath}${suffix}`, `${copy}${suffix}`);
  return yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* requireCurrentSchema();
    const org = yield* chooseOrg(input.org);
    const plan = yield* runClearInTransaction(org.orgId, input.roots);
    return { org, plan };
  }).pipe(Effect.provide(onDatabase(copy)));
}, Effect.scoped);

/** Copies each transcript into the backup before it is deleted, and checks the copy's size. */
const keepTranscripts = Effect.fn("kin.chats.keepTranscripts")(function* (
  folder: string,
  report: ClearAllChatsReport,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const roots = [...new Set(report.transcripts.map((file) => file.root))];
  for (const file of report.transcripts) {
    const target = path.join(
      folder,
      "kin-clear-all-transcripts",
      `${roots.indexOf(file.root) + 1}-${path.basename(file.root)}`,
      path.relative(file.root, file.path),
    );
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.copyFile(file.path, target);
    const copied = yield* fs.stat(target);
    if (Number(copied.size) !== file.bytes)
      return yield* fail(
        `Copying ${file.path} into the backup came out short. Nothing was deleted.`,
      );
  }
  return path.join(folder, "kin-clear-all-transcripts");
});

/** The whole command against one host's state. */
export const runClearAllChats = Effect.fn("kin.chats.clearAll")(function* (input: {
  readonly dbPath: string;
  readonly attachmentsDir: string;
  readonly serverRuntimeStatePath: string;
  readonly org: Option.Option<KinOrgId>;
  readonly apply: boolean;
  readonly backup: Option.Option<string>;
  readonly roots: TranscriptRoots;
}) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(input.dbPath))) return yield* fail(`No database at ${input.dbPath}.`);
  // The dry run writes nothing, the ownership lock file included, so it only looks.
  if (yield* ServerOwnership.serverOwnsState(input.serverRuntimeStatePath))
    return yield* fail(SERVER_RUNNING);
  const { org, plan } = yield* planOnCopy(input);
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
  if (plan.sending > 0) {
    yield* print(plan, org.name, true);
    return yield* fail("Nothing was changed: mail is still going out (above).");
  }
  if (Option.isNone(input.backup))
    return yield* fail(`--apply needs --backup <folder>. ${BACKUP_HINT}`);
  const backupFolder = input.backup.value;
  // Held to the end: a server can't start on this database while the clear runs.
  yield* ServerOwnership.holdServerOwnershipLock(input.serverRuntimeStatePath).pipe(
    Effect.catchTags({ ServerAlreadyRunningError: () => fail(SERVER_RUNNING) }),
  );
  return yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    const checked = yield* checkBackup({
      backup: backupFolder,
      dbPath: input.dbPath,
      attachmentsDir: input.attachmentsDir,
    });
    yield* Console.log(`Backup checked: ${checked.database} is a copy of this host as it is now.`);
    const done = yield* runClearInTransaction(org.orgId, input.roots);
    // Only after the commit, and each transcript only once the backup holds it.
    const kept = yield* keepTranscripts(checked.folder, done);
    yield* removeClearedFiles(done);
    yield* print(done, org.name, false);
    if (done.transcripts.length > 0) yield* Console.log(`Transcripts copied first into ${kept}.`);
    yield* sql`VACUUM`.pipe(
      Effect.mapError(
        () =>
          new ClearAllChatsError({
            message: `The clear is done, but compacting the database failed (free disk about its size, then run: sqlite3 ${input.dbPath} VACUUM).`,
          }),
      ),
    );
    yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
    const checks = yield* sql<{ quick_check: string }>`PRAGMA quick_check`;
    if (checks.length !== 1 || checks[0]?.quick_check !== "ok")
      return yield* fail(
        `The database fails its integrity check after the clear (${checks.map((row) => row.quick_check).join("; ")}). Keep the server stopped and restore ${backupFolder} as ops/kin/host/restore.md says.`,
      );
    yield* Console.log(
      `\nDatabase compacted (VACUUM) and its write-ahead log emptied; integrity check: ok. To undo, restore ${backupFolder} as ops/kin/host/restore.md says.`,
    );
    return done;
  }).pipe(Effect.provide(onDatabase(input.dbPath)));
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
        "Empties every chat in the company for good: messages, cards, groups, task discussion, files nothing else names, waiting items, open questions, queued chat work, and the agents' conversations and transcripts. Bills, money, records, documents, contacts, tasks, schedules, connections, people, agents, settings, the audit log and memory stay. Needs the server stopped. Without --apply it only reports.",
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
            const env = yield* HostProcess.Environment;
            const roots = transcriptRoots(yield* Path.Path, {
              home: yield* HostProcess.HomeDirectory,
              ...(env.CLAUDE_CONFIG_DIR === undefined
                ? {}
                : { claudeConfigDir: env.CLAUDE_CONFIG_DIR }),
              ...(env.CODEX_HOME === undefined ? {} : { codexHome: env.CODEX_HOME }),
            });
            yield* runClearAllChats({
              dbPath: paths.dbPath,
              attachmentsDir: paths.attachmentsDir,
              serverRuntimeStatePath: paths.serverRuntimeStatePath,
              org: flags.org,
              apply: flags.apply,
              backup: flags.backup,
              roots,
            }).pipe(
              Effect.provide(
                Layer.merge(
                  AttachmentStore.layer.pipe(
                    Layer.provideMerge(DocumentText.layer),
                    Layer.provideMerge(ServerConfig.layer(config)),
                  ),
                  ProcessRunner.layer,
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
