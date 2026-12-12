// oxlint-disable effecttsgo/node-builtin-import -- copies only the runner's disposable fixture state.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { sqlite } from "../../kin-verify/actors.ts";

const necessary = [
  "userdata/environment-id",
  "userdata/settings.json",
  "userdata/secrets",
  "verify/sessions",
  "verify/seed.json",
  "verify/capture-starts.json",
] as const;

const optional = [
  "userdata/kin",
  "userdata/kin-dev-memory.git",
  "userdata/kin-fake-mail.json",
  "userdata/attachments",
] as const;

async function copyPath(source: string, target: string) {
  await NodeFSP.cp(source, target, {
    recursive: true,
    errorOnExist: true,
    force: false,
    filter: async (path) => {
      const stat = await NodeFSP.lstat(path);
      if (!stat.isDirectory() && !stat.isFile())
        throw new Error("Seed snapshots cannot contain links");
      return true;
    },
  });
}

async function relocateMemory(source: string, target: string) {
  const memory = NodePath.join(target, "userdata", "kin");
  const orgs = await NodeFSP.readdir(memory, { withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
  const oldRemote = NodePath.join(source, "userdata", "kin-dev-memory.git");
  const newRemote = NodePath.join(target, "userdata", "kin-dev-memory.git");
  await Promise.all(
    orgs
      .filter((org) => org.isDirectory())
      .map(async (org) => {
        const config = NodePath.join(memory, org.name, "memory", ".git", "config");
        const before = await NodeFSP.readFile(config, "utf8").catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
          throw error;
        });
        if (before.includes(oldRemote))
          await NodeFSP.writeFile(config, before.replaceAll(oldRemote, newRemote));
      }),
  );
}

function relocateDatabase(source: string, target: string, database: string) {
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(NodePath.join(target, database));
  const from = source + NodePath.sep;
  const to = target + NodePath.sep;
  const jsonPath = (path: string) => JSON.stringify(path).slice(1, -1);
  try {
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
        .all()
        .map(({ name }) => name),
    );
    db.exec("BEGIN");
    if (tables.has("projection_projects"))
      db.prepare(
        "UPDATE projection_projects SET workspace_root = ? || substr(workspace_root, length(?) + 1) WHERE substr(workspace_root, 1, length(?)) = ?",
      ).run(to, from, from, from);
    for (const table of [
      "orchestration_events",
      "orchestration_v2_projection_provider_sessions",
      "orchestration_v2_projection_checkpoint_scopes",
    ]) {
      if (!tables.has(table)) continue;
      db.prepare(
        `UPDATE ${table} SET payload_json = replace(payload_json, ?, ?) WHERE instr(payload_json, ?) > 0`,
      ).run(jsonPath(from), jsonPath(to), jsonPath(from));
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
}

const epochFile = (snapshot: string) => NodePath.join(snapshot, "verify", "capture-epoch");

export async function seedSnapshotEpoch(snapshot: string) {
  const value = Number((await NodeFSP.readFile(epochFile(snapshot), "utf8")).trim());
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error("Seed snapshot has an invalid clock epoch");
  return value;
}

export async function copySeed(source: string, target: string, snapshotEpoch?: number) {
  await NodeFSP.mkdir(NodePath.join(target, "userdata"), { recursive: true, mode: 0o700 });
  await NodeFSP.mkdir(NodePath.join(target, "verify"), { recursive: true, mode: 0o700 });
  for (const path of necessary)
    await copyPath(NodePath.join(source, path), NodePath.join(target, path));
  for (const path of optional) {
    const input = NodePath.join(source, path);
    const exists = await NodeFSP.stat(input).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    );
    if (exists) await copyPath(input, NodePath.join(target, path));
  }
  const database = "userdata/statev2.sqlite";
  if (snapshotEpoch !== undefined) {
    const { DatabaseSync, backup } = sqlite();
    const db = new DatabaseSync(NodePath.join(source, database), { readOnly: true });
    try {
      await backup(db, NodePath.join(target, database));
    } finally {
      db.close();
    }
  } else {
    await copyPath(NodePath.join(source, database), NodePath.join(target, database));
  }
  relocateDatabase(source, target, database);
  await relocateMemory(source, target);
  if (snapshotEpoch !== undefined)
    await NodeFSP.writeFile(epochFile(target), `${snapshotEpoch}\n`, { flag: "wx", mode: 0o600 });
}
