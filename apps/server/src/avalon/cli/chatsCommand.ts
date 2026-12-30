// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect has no incremental digest.
import * as NodeCrypto from "node:crypto";

import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { formatBytes } from "@t3tools/shared/formatBytes";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";

import { authLocationFlags, resolveCliAuthConfig } from "../../cli/config.ts";
import * as ServerConfig from "../../config.ts";
import { rebuildMessageSearch } from "../../orchestration-v2/messageSearchIndex.ts";
import { BUILD_MIGRATION_HEAD, checkMigrations } from "../../persistence/Migrations.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerOwnership from "../../serverOwnership.ts";
import * as AvalonEnabled from "../AvalonEnabled.ts";
import * as AttachmentStore from "../chat/AvalonAttachmentStore.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import {
  ClearAllChatsError,
  type ClearAllChatsReport,
  runClearInTransaction,
} from "../chat/clearAllChats.ts";
import {
  applySweep,
  type BackupCheck,
  planSweep,
  type SweepFile,
  type SweepPlan,
} from "../chat/sweepFiles.ts";
import { savedCompanyName } from "../work/companyProfile.ts";
import { avalonMigrations } from "../persistence/AvalonMigrations.ts";

const fail = (message: string) => Effect.fail(new ClearAllChatsError({ message }));
const isClearError = Schema.is(ClearAllChatsError);

const BACKUP_HINT =
  "Make it with the server stopped, as a plain copy of the state folder (the one holding statev2.sqlite) into a folder of its own; the dry run prints the command (ops/avalon/host/README.md, Clearing every chat).";
const SERVER_RUNNING =
  "Avalon Flow's server is running on this database. Stop it first (in an avalon shell: systemctl --user stop avalon-server), then run this again. Nothing was changed.";
const LEFT_ON_DISK =
  "Their old conversations stay in T3's database and their transcripts in the providers' session folders, on disk; nothing in Avalon Flow reads them again.";

const KEPT_WORDS = { done: "stays done", undone: "stays stopped", started: "stays started" };
const DRY_RUN_PREFIX = "avalon-clear-all-dry-run-";
/** Written into each dry run's folder first: only a folder holding it is ever taken for a leftover. */
const DRY_RUN_MARKER = "avalon-clear-all-dry-run";

/** A folder something else writes, replaces or empties: a backup must be outside all of them. */
export type ManagedRoot = { readonly label: string; readonly path: string };

/** Pending migrations change the schema this command reads, so the server must run them first. */
const requireCurrentSchema = Effect.fn("avalon.chats.requireCurrentSchema")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [avalon] = yield* sql<{ latest: number | null }>`SELECT MAX(migration_id) AS latest
    FROM avalon_sql_migrations`.pipe(Effect.orElseSucceed(() => [{ latest: null }]));
  const newest = avalonMigrations.at(-1)?.[0] ?? 0;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name IN ('avalon_kept_files', 'avalon_kept_file_readers')`;
  // A history this build cannot run (written by a newer or different build) is not current either.
  const t3Pending = yield* checkMigrations().pipe(
    Effect.map(({ latest, preview }) => preview || latest < BUILD_MIGRATION_HEAD),
    Effect.catchTags({ MigrationError: () => Effect.succeed(true) }),
  );
  if (t3Pending || (avalon?.latest ?? 0) !== newest || tables.length !== 2)
    return yield* fail(
      "This database isn't at this build's version. Start Avalon Flow once on this build so it updates its database, stop it, then run this again. Nothing was changed.",
    );
});

const chooseOrg = Effect.fn("avalon.chats.chooseOrg")(function* (
  requested: Option.Option<AvalonOrgId>,
) {
  const sql = yield* SqlClient.SqlClient;
  const orgs = yield* sql<{ orgId: AvalonOrgId; name: string }>`SELECT org_id AS "orgId", name
    FROM avalon_orgs ORDER BY org_id`;
  const found = Option.isSome(requested)
    ? orgs.find((org) => org.orgId === requested.value)
    : orgs.length === 1
      ? orgs[0]
      : undefined;
  if (found !== undefined)
    return { ...found, name: (yield* savedCompanyName(found.orgId)) ?? found.name };
  if (Option.isSome(requested)) return yield* fail(`No company ${requested.value} on this host.`);
  return yield* fail(
    orgs.length === 0
      ? "No company on this host yet."
      : `This host has ${orgs.length} companies; pass --org with one of: ${orgs.map((org) => org.orgId).join(", ")}.`,
  );
});

/** Each table's rows and highest rowid: a copy made since the server stopped has exactly these. */
const tableShape = Effect.fn("avalon.chats.tableShape")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string; ddl: string }>`SELECT name, sql AS ddl
    FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%'
    ORDER BY name`;
  const shape = new Map<string, string>();
  for (const { name, ddl } of tables) {
    const rowid = /WITHOUT\s+ROWID\s*$/i.test(ddl.trim()) ? sql`NULL` : sql`MAX(rowid)`;
    const [row] = yield* sql<{ count: number; last: number | null }>`SELECT COUNT(*) AS count,
      ${rowid} AS last FROM ${sql(name)}`;
    shape.set(name, `${row?.count ?? 0} rows, last ${row?.last ?? "-"}`);
  }
  return shape;
});

const inode = (info: FileSystem.File.Info) =>
  Option.isSome(info.ino) ? `${info.dev}:${info.ino.value}` : undefined;

/**
 * Every entry under `folder` by its path inside it, links not followed, and a test for a file of
 * the folder's own: not a link, and every name it has on disk under `folder`. Files keeps restore
 * copies as hard links beside the file, and `cp -a` may keep those links in a copy.
 */
const entriesUnder = Effect.fn("avalon.chats.entriesUnder")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = new Map<string, FileSystem.File.Info>();
  if (yield* fs.exists(folder))
    for (const name of yield* fs.readDirectory(folder, { recursive: true })) {
      const info = yield* fs.lstat(path.join(folder, name)).pipe(Effect.option);
      if (Option.isSome(info)) entries.set(name, info.value);
    }
  const names = new Map<string, bigint>();
  for (const info of entries.values()) {
    const key = info.type === "File" ? inode(info) : undefined;
    if (key !== undefined) names.set(key, (names.get(key) ?? 0n) + 1n);
  }
  const own = (info: FileSystem.File.Info) => {
    const key = inode(info);
    return (
      info.type === "File" &&
      Option.getOrElse(info.nlink, () => 1n) <= (key === undefined ? 1n : (names.get(key) ?? 0n))
    );
  };
  return { entries, own };
});

/**
 * Every file under `folder` by its path inside it, with its bytes. With `own`, a link or a file
 * with a name outside `folder` counts as -1 bytes, so it never matches a live file.
 */
const filesIn = Effect.fn("avalon.chats.filesIn")(function* (folder: string, own = false) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = new Map<string, number>();
  if (own) {
    const under = yield* entriesUnder(folder);
    for (const [name, info] of under.entries)
      if (info.type !== "Directory") files.set(name, under.own(info) ? Number(info.size) : -1);
    return files;
  }
  if (!(yield* fs.exists(folder))) return files;
  for (const name of yield* fs.readDirectory(folder, { recursive: true })) {
    const info = yield* fs.stat(path.join(folder, name)).pipe(Effect.option);
    if (Option.isSome(info) && info.value.type === "File") files.set(name, Number(info.value.size));
  }
  return files;
});

/** SHA-256 of a file, read in chunks. */
const fileDigest = Effect.fn("avalon.chats.fileDigest")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const hash = NodeCrypto.createHash("sha256");
  yield* fs
    .stream(file)
    .pipe(Stream.runForEach((chunk) => Effect.sync(() => void hash.update(chunk))));
  return hash.digest("hex");
});

const within = (path: Path.Path, outer: string, inner: string) =>
  inner === outer || inner.startsWith(`${outer}${path.sep}`);

type Backup = { readonly folder: string; readonly database: string; readonly attachments: string };

/**
 * Where the owner's backup is: by real path, it and its database and attachments are outside
 * the state folder and any folder another job replaces or empties, and hold none of them.
 */
const locateBackup = Effect.fn("avalon.chats.locateBackup")(function* (
  backup: string,
  roots: ReadonlyArray<ManagedRoot>,
  dbPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // A path not made yet resolves through the nearest folder that is, links and all.
  const real = (file: string): Effect.Effect<string> =>
    fs.realPath(file).pipe(
      Effect.catch(() => {
        const parent = path.dirname(path.resolve(file));
        return parent === path.resolve(file)
          ? Effect.succeed(parent)
          : real(parent).pipe(Effect.map((at) => path.join(at, path.basename(file))));
      }),
    );
  const resolved = yield* Effect.forEach(roots, (root) =>
    real(root.path).pipe(Effect.map((at) => ({ ...root, at }))),
  );
  const refuse = Effect.fn("avalon.chats.refuseBackupPlace")(function* (what: string, at: string) {
    for (const root of resolved)
      if (within(path, root.at, at) || within(path, at, root.at))
        return yield* fail(
          `The backup ${what} ${at} is inside ${root.label} (${root.path}), or holds it. Copy it into a folder of its own. ${BACKUP_HINT}`,
        );
  });
  const folder = yield* real(backup);
  yield* refuse("folder", folder);
  if (!(yield* fs.exists(folder))) return undefined;
  let database: string | undefined;
  for (const candidate of [
    path.join(folder, "userdata", "statev2.sqlite"),
    path.join(folder, "statev2.sqlite"),
  ])
    if (database === undefined && (yield* fs.exists(candidate))) database = candidate;
  if (database === undefined) return yield* fail(`No backup database in ${backup}. ${BACKUP_HINT}`);
  const located = {
    folder,
    database: yield* real(database),
    attachments: yield* real(path.join(path.dirname(database), "attachments")),
  } satisfies Backup;
  yield* refuse("database", located.database);
  yield* refuse("attachments folder", located.attachments);
  // A hard link passes every check above and is then changed with the live file.
  const copy = yield* fs.stat(located.database);
  const live = yield* fs.stat(dbPath);
  if (copy.dev === live.dev && Option.getOrNull(copy.ino) === Option.getOrNull(live.ino))
    return yield* fail(
      `The backup database ${located.database} is the live database under another name (a hard link). Copy it, don't link it. ${BACKUP_HINT}`,
    );
  if (Option.getOrElse(copy.nlink, () => 1n) > 1n)
    return yield* fail(
      `The backup database ${located.database} has other names on disk (hard links), so it may change with them. Copy it, don't link it. ${BACKUP_HINT}`,
    );
  return located;
});

/**
 * The backup holds this host as it is now: it opens, passes its integrity check, has the same
 * rows and highest rowid in every table, and each attachment as a plain file of its own (no link,
 * no other name) at the same path and size. What the sweep would delete is checked by content too.
 */
const checkBackup = Effect.fn("avalon.chats.checkBackup")(function* (input: {
  readonly backup: Backup;
  readonly live: ReadonlyMap<string, string>;
  readonly attachmentsDir: string;
}) {
  const copied = yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const checks = yield* sql<{ integrity_check: string }>`PRAGMA integrity_check`;
    return checks.length === 1 && checks[0]?.integrity_check === "ok"
      ? yield* tableShape()
      : undefined;
  }).pipe(
    Effect.provide(
      Layer.fresh(NodeSqliteClient.layer({ filename: input.backup.database, readonly: true })),
    ),
    Effect.orElseSucceed(() => undefined),
  );
  if (copied === undefined)
    return yield* fail(
      `The backup database ${input.backup.database} doesn't open cleanly or fails its integrity check. ${BACKUP_HINT}`,
    );
  const differ = [...new Set([...input.live.keys(), ...copied.keys()])].filter(
    (table) => input.live.get(table) !== copied.get(table),
  );
  if (differ.length > 0)
    return yield* fail(
      `The backup in ${input.backup.folder} isn't a copy of the database as it is now (${differ.slice(0, 5).join(", ")} differ). ${BACKUP_HINT}`,
    );
  const live = yield* filesIn(input.attachmentsDir);
  const kept = yield* filesIn(input.backup.attachments, true);
  const off = [...new Set([...live.keys(), ...kept.keys()])]
    .filter((name) => live.get(name) !== kept.get(name))
    .toSorted();
  if (off.length > 0)
    return yield* fail(
      `The backup in ${input.backup.folder} doesn't hold this host's attachments as they are (${off.length} differ, first ${off.slice(0, 3).join(", ")}). ${BACKUP_HINT}`,
    );
});

/**
 * Whether the backup holds `file` of the live attachments folder: a file of the backup's own (see
 * `entriesUnder`) at the same path and size, up front; and with the same SHA-256, checked again
 * right before it goes.
 */
const backupCheck = Effect.fn("avalon.chats.backupCheck")(function* (
  attachmentsDir: string,
  backup: Backup,
) {
  const { own } = yield* entriesUnder(backup.attachments);
  const present = Effect.fn("avalon.chats.backupHolds")(function* (file: SweepFile) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const copy = path.join(backup.attachments, path.relative(attachmentsDir, file.path));
    const info = yield* fs.lstat(copy).pipe(Effect.option);
    if (Option.isNone(info) || !own(info.value) || Number(info.value.size) !== file.bytes)
      return undefined;
    const live = yield* fs.stat(file.path);
    const linked =
      info.value.dev === live.dev &&
      Option.getOrNull(info.value.ino) === Option.getOrNull(live.ino);
    return linked ? undefined : copy;
  });
  return {
    present: (file) => present(file).pipe(Effect.map((copy) => copy !== undefined)),
    same: Effect.fn("avalon.chats.backupSame")(function* (file) {
      const copy = yield* present(file);
      if (copy === undefined) return false;
      return (yield* fileDigest(copy)) === (yield* fileDigest(file.path));
    }),
  } satisfies BackupCheck<PlatformError.PlatformError, FileSystem.FileSystem | Path.Path>;
});

const printClear = Effect.fn("avalon.chats.printClear")(function* (
  report: ClearAllChatsReport,
  orgName: string,
  dryRun: boolean,
) {
  const go = dryRun ? "would go" : "went";
  yield* Console.log(
    `${dryRun ? "Dry run: nothing was changed." : "Cleared."} Every chat in ${orgName} (${report.orgId}).`,
  );
  yield* Console.log(`Chats with something in them: ${report.chatsCleared}`);
  yield* Console.log(
    `Groups and task chats ${dryRun ? "to delete" : "deleted"}: ${report.groupsDeleted}`,
  );
  for (const group of report.groupsKept)
    yield* Console.log(
      `  Kept empty: ${group.title ?? group.chatId}, because ${group.namedBy.join(", ")} will post there.`,
    );
  for (const [at, count] of Object.entries(report.groupPointersLeft).toSorted())
    yield* Console.log(
      `  Still naming a deleted group: ${count} in ${at} (history, left as written; nothing opens the group through it).`,
    );
  if (report.groupsDeleted > 0)
    yield* Console.log(
      "  Not looked at: a reminder or routine an agent set on its own, with no person behind it, keeps no group; if it was set in one that goes, it fires in that agent's owner chat.",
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
    if ((report.changed["sends cancelled"] ?? 0) > 0)
      yield* Console.log(`  (a cancelled send keeps who, when and to whom; its draft is blanked)`);
    if (report.keptOutcomes.length > 0) {
      yield* Console.log(`  Reminders and follow-ups whose outcome only their card held:`);
      for (const kept of report.keptOutcomes)
        yield* Console.log(
          `    ${kept.title} (${kept.who ?? "who set it is unknown"}): ${KEPT_WORDS[kept.outcome]}`,
        );
    }
  }
  yield* Console.log(
    `\nAgents' old conversations: ${report.oldAgentConversations}, left as they are; every agent starts a new one. ${LEFT_ON_DISK}`,
  );
  if (report.sending > 0)
    yield* Console.log(
      `\n${report.sending} confirmed mail ${report.sending === 1 ? "is" : "are"} still going out. Start Avalon Flow, wait until it has sent ${report.sending === 1 ? "it" : "them"}, stop it, then run this again: --apply refuses until then.`,
    );
});

const printSweep = Effect.fn("avalon.chats.printSweep")(function* (
  plan: SweepPlan,
  dryRun: boolean,
) {
  const files = plan.remove.reduce((sum, one) => sum + one.files.length, 0);
  yield* Console.log(
    `\nFiles ${dryRun ? "to delete" : "to delete now"}: ${files} (${formatBytes(plan.removeBytes)}), of ${plan.remove.length} attachments that no row names, or only an agent's old conversation does.`,
  );
  yield* Console.log(
    `  Of these, ${plan.onlyOldConversations} only an agent's old conversation names: those conversations stay on disk, their attachments don't.`,
  );
  yield* Console.log(
    `Files kept because a row names them, or the file they belong to: ${plan.kept.files} (${formatBytes(plan.kept.bytes)}).`,
  );
  for (const [at, count] of Object.entries(plan.namedBy).toSorted())
    yield* Console.log(`  named in ${at}: ${count}`);
});

/** The database at `filename`, with the services the clear reads and writes through. */
const onDatabase = (filename: string, readonly = false) =>
  // Fresh: a layer already built for another database must never answer for this one.
  Layer.fresh(Repository.layer).pipe(
    Layer.provideMerge(Layer.fresh(NodeSqliteClient.layer({ filename, readonly }))),
  );

/**
 * After the clear commits, and on every later run: files no row names go, then the database is
 * rewritten so deleted words don't stay in its free pages. Each step reads the database as it
 * is, so a run after a stop anywhere here finishes the rest.
 */
const finish = Effect.fn("avalon.chats.finish")(function* (input: {
  readonly attachmentsDir: string;
  readonly backup: Backup;
  readonly again: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const plan = yield* planSweep(input.attachmentsDir);
  yield* printSweep(plan, false);
  const swept = yield* applySweep(plan, yield* backupCheck(input.attachmentsDir, input.backup));
  if (swept.missing.length > 0)
    return yield* fail(
      `The backup in ${input.backup.folder} lacks ${swept.missing.length} of the files to delete (first ${swept.missing[0]}), so none was deleted. Name a backup that holds them, then run: ${input.again}`,
    );
  if (swept.differs !== undefined)
    return yield* fail(
      `The backup's copy of ${swept.differs} isn't the same file (its content differs, or it is the same file linked), so the sweep stopped before deleting it; ${swept.removed} deleted before it. Name a backup that holds a copy, then run: ${input.again}`,
    );
  yield* Console.log(`Files deleted: ${swept.removed}.`);
  const failed = (step: string) => () =>
    new ClearAllChatsError({
      message: `${step} failed (it needs free disk about the database's size). Then run: ${input.again}`,
    });
  yield* sql`VACUUM`.pipe(Effect.mapError(failed("Compacting the database (VACUUM)")));
  // VACUUM may renumber the rows T3's message search points at.
  yield* rebuildMessageSearch(sql).pipe(Effect.mapError(failed("Rebuilding message search")));
  yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
  const checks = yield* sql<{ quick_check: string }>`PRAGMA quick_check`;
  if (checks.length !== 1 || checks[0]?.quick_check !== "ok")
    return yield* fail(
      `The database fails its integrity check (${checks.map((row) => row.quick_check).join("; ")}). Keep the server stopped and restore ${input.backup.folder} as ops/avalon/host/restore.md says.`,
    );
  yield* Console.log(
    `Database compacted, message search rebuilt, write-ahead log emptied; integrity check: ok. To undo the clear, restore ${input.backup.folder} as ops/avalon/host/restore.md says.`,
  );
});

/**
 * The dry run: the clear on a private copy beside the backup, then the sweep that would follow,
 * read against that copy and the live attachments. The live database is only read.
 */
const dryRun = Effect.fn("avalon.chats.dryRun")(function* (input: {
  readonly dbPath: string;
  readonly attachmentsDir: string;
  readonly org: Option.Option<AvalonOrgId>;
  readonly backup: string;
  readonly located: Backup | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let bytes = 0;
  for (const suffix of ["", "-wal", "-shm"]) {
    const info = yield* fs.stat(`${input.dbPath}${suffix}`).pipe(Effect.option);
    if (Option.isSome(info)) bytes += Number(info.value.size);
  }
  const folder = yield* fs.makeTempDirectoryScoped({
    directory: path.dirname(path.resolve(input.backup)),
    prefix: DRY_RUN_PREFIX,
  });
  yield* fs.chmod(folder, 0o700);
  yield* fs.writeFileString(path.join(folder, DRY_RUN_MARKER), "");
  yield* Console.log(
    `Copying the database (${formatBytes(bytes)}) into ${folder} for the dry run; the copy is removed when it ends, or by the next run if this one is stopped.`,
  );
  const copy = path.join(folder, path.basename(input.dbPath));
  for (const suffix of ["", "-wal", "-shm"])
    if (yield* fs.exists(`${input.dbPath}${suffix}`))
      yield* fs.copyFile(`${input.dbPath}${suffix}`, `${copy}${suffix}`);
  const { org, report, sweep } = yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* requireCurrentSchema();
    const org = yield* chooseOrg(input.org);
    const report = yield* runClearInTransaction(org.orgId, () => Effect.void);
    return { org, report, sweep: yield* planSweep(input.attachmentsDir) };
  }).pipe(Effect.provide(onDatabase(copy)));
  if (report.empty) yield* Console.log(`Nothing to clear in ${org.name}: every chat is empty.`);
  else yield* printClear(report, org.name, true);
  yield* printSweep(sweep, true);
  if (input.located === undefined)
    yield* Console.log(
      `\nNo backup at ${input.backup} yet. With the server stopped, make it with:\n  mkdir -m 700 "${input.backup}" && cp -a "${path.dirname(input.dbPath)}" "${input.backup}/"`,
    );
  else {
    const checked = yield* checkBackup({
      backup: input.located,
      live: yield* tableShape().pipe(Effect.provide(onDatabase(input.dbPath, true))),
      attachmentsDir: input.attachmentsDir,
    }).pipe(
      Effect.as("matches this host as it is now"),
      Effect.catchTags({
        ClearAllChatsError: (error) => Effect.succeed(`refused: ${error.message}`),
      }),
    );
    yield* Console.log(`\nBackup ${input.located.folder}: ${checked}`);
  }
  yield* Console.log(
    `\nTo clear for real: keep the server stopped, make the backup, then run this again with --apply --backup "${input.backup}".`,
  );
  return report;
}, Effect.scoped);

/** The whole command against one host's state. */
export const runClearAllChats = Effect.fn("avalon.chats.clearAll")(function* (input: {
  readonly dbPath: string;
  readonly attachmentsDir: string;
  readonly serverRuntimeStatePath: string;
  readonly org: Option.Option<AvalonOrgId>;
  readonly apply: boolean;
  /** Only the file sweep and compaction, which every applied run ends with. */
  readonly sweepFiles: boolean;
  readonly backup: string;
  readonly managedRoots: ReadonlyArray<ManagedRoot>;
}) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(input.dbPath))) return yield* fail(`No database at ${input.dbPath}.`);
  // The dry run writes nothing, the ownership lock file included, so it only looks.
  if (yield* ServerOwnership.serverOwnsState(input.serverRuntimeStatePath))
    return yield* fail(SERVER_RUNNING);
  const located = yield* locateBackup(input.backup, input.managedRoots, input.dbPath);
  // A dry run that was stopped left its copy of the database, with every chat, beside the backup.
  const path = yield* Path.Path;
  const beside = path.dirname(path.resolve(input.backup));
  const copy = path.basename(input.dbPath);
  const ours = new Set([
    DRY_RUN_MARKER,
    ...["", "-wal", "-shm", "-journal"].map((suffix) => copy + suffix),
  ]);
  for (const name of (yield* fs.exists(beside)) ? yield* fs.readDirectory(beside) : []) {
    const folder = path.join(beside, name);
    if (
      !name.startsWith(DRY_RUN_PREFIX) ||
      folder === path.resolve(input.backup) ||
      folder === located?.folder
    )
      continue;
    // By lstat, so a link with our name, or a folder inside named like the copy, is left alone.
    const plain = (target: string, type: "Directory" | "File") =>
      fs.lstat(target).pipe(
        Effect.map((info) => info.type === type),
        Effect.orElseSucceed(() => false),
      );
    if (!(yield* plain(folder, "Directory"))) continue;
    const held = yield* fs
      .readDirectory(folder)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    if (!held.includes(DRY_RUN_MARKER) || held.some((one) => !ours.has(one))) continue;
    const files = yield* Effect.forEach(held, (one) => plain(path.join(folder, one), "File"));
    if (files.includes(false)) continue;
    yield* Console.log(`Removing a stopped dry run's copy of the database: ${folder}`);
    yield* fs.remove(folder, { recursive: true });
  }
  const again = `avalon chats clear-all --sweep-files --apply --backup "${input.backup}"`;
  if (!input.apply) {
    if (!input.sweepFiles) return yield* dryRun({ ...input, located });
    const sweep = yield* Effect.gen(function* () {
      yield* requireCurrentSchema();
      return yield* planSweep(input.attachmentsDir);
    }).pipe(Effect.provide(onDatabase(input.dbPath, true)));
    yield* Console.log("Dry run: nothing was changed.");
    yield* printSweep(sweep, true);
    yield* Console.log(`\nTo delete them: ${again}`);
    return undefined;
  }
  if (located === undefined) return yield* fail(`No backup folder ${input.backup}. ${BACKUP_HINT}`);
  // Held to the end: a server can't start on this database while this runs.
  yield* ServerOwnership.holdServerOwnershipLock(input.serverRuntimeStatePath).pipe(
    Effect.catchTags({ ServerAlreadyRunningError: () => fail(SERVER_RUNNING) }),
  );
  return yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* requireCurrentSchema();
    let report: ClearAllChatsReport | undefined;
    if (!input.sweepFiles) {
      const org = yield* chooseOrg(input.org);
      const live = yield* tableShape();
      report = yield* runClearInTransaction(
        org.orgId,
        Effect.fn("avalon.chats.beforeCommit")(function* (plan) {
          if (plan.sending > 0) {
            yield* printClear(plan, org.name, true);
            return yield* fail("Nothing was changed: mail is still going out (above).");
          }
          if (plan.empty) return;
          yield* checkBackup({ backup: located, live, attachmentsDir: input.attachmentsDir });
          // Before anything is committed: every file the sweep will delete is in the backup.
          const check = yield* backupCheck(input.attachmentsDir, located);
          for (const one of (yield* planSweep(input.attachmentsDir)).remove)
            for (const file of one.files)
              if (!(yield* check.same(file)))
                return yield* fail(
                  `Nothing was changed: the backup's copy of ${file.path} isn't the same file (missing, a link, or other content). ${BACKUP_HINT}`,
                );
          yield* Console.log(
            `Backup checked: ${located.database} is a copy of this host as it is now.`,
          );
        }),
      );
      if (report.empty)
        yield* Console.log(
          `Nothing to clear in ${org.name}: every chat is already empty. Finishing what a run before may have left.`,
        );
      else yield* printClear(report, org.name, false);
    }
    yield* finish({ attachmentsDir: input.attachmentsDir, backup: located, again });
    return report;
  }).pipe(Effect.provide(onDatabase(input.dbPath)));
}, Effect.scoped);

/** Folders the backup must stay out of: the live state, and those other jobs replace or empty. */
export const managedRoots = Effect.fn("avalon.chats.managedRoots")(function* (baseDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const env = yield* HostProcess.Environment;
  const backupEnv = yield* fs
    .readFileString(path.join(home, ".config", "avalon", "backup.env"))
    .pipe(Effect.orElseSucceed(() => ""));
  const nightly = [
    env.AVALON_BACKUP_DEST,
    ...backupEnv
      .split("\n")
      .flatMap((line) => /^\s*(?:export\s+)?AVALON_BACKUP_DEST=(.*)$/.exec(line)?.[1] ?? [])
      .map((value) => value.trim().replace(/^(['"])(.*)\1$/, "$2")),
  ].filter((value): value is string => value !== undefined && value !== "");
  const temp = "a temp folder the hourly clean empties";
  return [
    { label: "the state folder", path: baseDir },
    ...nightly.map((at) => ({
      label: "the nightly backup's folder (AVALON_BACKUP_DEST)",
      path: at,
    })),
    {
      label: "update.sh's backups",
      path: env.AVALON_UPDATE_BACKUPS ?? path.join(home, "avalon-update-backups"),
    },
    { label: temp, path: "/tmp" },
    { label: temp, path: path.join(home, ".cache", "avalon-tmp") },
    ...(env.TMPDIR === undefined ? [] : [{ label: temp, path: env.TMPDIR }]),
  ] satisfies ReadonlyArray<ManagedRoot>;
});

export const chatsCommand = Command.make("chats").pipe(
  Command.withDescription("Every chat in a company, at once."),
  Command.withSubcommands([
    Command.make("clear-all", {
      ...authLocationFlags,
      org: Flag.String("org").pipe(
        Flag.withSchema(AvalonOrgId),
        Flag.withDescription("The company to clear. Needed only when the host has more than one."),
        Flag.optional,
      ),
      apply: Flag.Boolean("apply").pipe(
        Flag.withDescription("Clear for real. Without it, only reports what would go."),
        Flag.withDefault(false),
      ),
      sweepFiles: Flag.Boolean("sweep-files").pipe(
        Flag.withDescription(
          "Only delete the attachments no row names and compact the database, as every applied run ends; finishes a run that stopped.",
        ),
        Flag.withDefault(false),
      ),
      backup: Flag.String("backup").pipe(
        Flag.withDescription(
          "A plain copy of the state folder made with the server stopped, in a folder of its own (not the nightly backup's). The dry run's private copy goes beside it.",
        ),
      ),
    }).pipe(
      Command.withDescription(
        "Empties every chat in the company for good: messages, cards, groups, task discussion, files nothing else names, waiting items, open questions and queued chat work; every agent starts a new conversation. The agents' old conversations and transcripts are left on disk, without the chat files only they name. Bills, money, records, documents, contacts, tasks, schedules, connections, people, agents, settings, the audit log and memory stay. Needs the server stopped. Without --apply it only reports.",
      ),
      Command.withHandler(
        Effect.fn("avalon.chats.clearAllCommand")(
          function* (flags) {
            const avalon = yield* AvalonEnabled.AvalonEnabled.pipe(
              Effect.provide(AvalonEnabled.layer),
            );
            if (!avalon.enabled)
              return yield* fail(
                "Avalon Flow is off on this host. Run with AVALON_ENABLED=true, as the server does.",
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
              sweepFiles: flags.sweepFiles,
              backup: flags.backup,
              managedRoots: yield* managedRoots(paths.baseDir),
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
