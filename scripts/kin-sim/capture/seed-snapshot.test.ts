// @effect-diagnostics nodeBuiltinImport:off -- writes an isolated SQLite fixture for snapshot tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { sqlite } from "../../kin-verify/actors.ts";
import { copySeed } from "./seed-snapshot.ts";

it("resets a fresh instance from a SQLite snapshot without copying processes or browser state", async () => {
  await using tmp = await NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "webrun-seed-"));
  const seed = NodePath.join(tmp.path, "seed");
  const snapshot = NodePath.join(tmp.path, "snapshot");
  const clone = NodePath.join(tmp.path, "clone");
  const another = NodePath.join(tmp.path, "another");
  for (const path of [
    "userdata/environment-id",
    "userdata/settings.json",
    "userdata/secrets/invented",
    "verify/sessions/owner.json",
    "verify/seed.json",
    "verify/capture-starts.json",
    "verify/instance.json",
    "verify/chrome/profile",
  ]) {
    const full = NodePath.join(seed, path);
    await NodeFSP.mkdir(NodePath.dirname(full), { recursive: true });
    await NodeFSP.writeFile(full, "fixture");
  }
  const { DatabaseSync } = sqlite();
  const dbPath = (folder: string) => NodePath.join(folder, "userdata", "statev2.sqlite");
  const original = new DatabaseSync(dbPath(seed));
  try {
    original.exec(
      "PRAGMA journal_mode=WAL; CREATE TABLE fixture (id); INSERT INTO fixture VALUES (1);",
    );
    await copySeed(seed, snapshot, true);
  } finally {
    original.close();
  }
  await copySeed(snapshot, clone, false);
  const first = new DatabaseSync(dbPath(clone));
  try {
    first.exec("INSERT INTO fixture VALUES (2)");
    expect(
      first
        .prepare("SELECT id FROM fixture")
        .all()
        .map(({ id }) => id),
    ).toEqual([1, 2]);
  } finally {
    first.close();
  }
  await copySeed(snapshot, another, false);
  const second = new DatabaseSync(dbPath(another), { readOnly: true });
  try {
    expect(second.prepare("SELECT id FROM fixture").get()?.id).toBe(1);
    expect(second.prepare("SELECT id FROM fixture").all()).toHaveLength(1);
  } finally {
    second.close();
  }
  expect(await NodeFSP.readdir(NodePath.join(another, "verify"))).toEqual([
    "capture-starts.json",
    "seed.json",
    "sessions",
  ]);
});
