// @effect-diagnostics nodeBuiltinImport:off -- copies only the runner's disposable fixture state.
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

export async function copySeed(source: string, target: string, snapshot: boolean) {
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
  if (snapshot) {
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
}
