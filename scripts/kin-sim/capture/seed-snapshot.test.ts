// oxlint-disable effecttsgo/node-builtin-import -- writes an isolated SQLite fixture for snapshot tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { sqlite } from "../../kin-verify/actors.ts";
import { copySeed, seedSnapshotEpoch } from "./seed-snapshot.ts";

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
  const lastSeededWrite = Date.parse("2030-06-04T02:35:45.000Z");
  const stoppedAt = lastSeededWrite + 250;
  const dbPath = (folder: string) => NodePath.join(folder, "userdata", "statev2.sqlite");
  const workspace = (folder: string) => NodePath.join(folder, "userdata", "kin", "org", "memory");
  const config = (folder: string) => NodePath.join(workspace(folder), ".git", "config");
  const remote = (folder: string) => NodePath.join(folder, "userdata", "kin-dev-memory.git");
  await NodeFSP.mkdir(NodePath.dirname(config(seed)), { recursive: true });
  await NodeFSP.writeFile(config(seed), `[remote "origin"]\n\turl = ${remote(seed)}\n`);
  const original = new DatabaseSync(dbPath(seed));
  try {
    original.exec(
      "PRAGMA journal_mode=WAL; CREATE TABLE fixture (id); INSERT INTO fixture VALUES (1);" +
        "CREATE TABLE projection_projects (workspace_root TEXT); CREATE TABLE orchestration_events (payload_json TEXT);",
    );
    original.prepare("INSERT INTO projection_projects VALUES (?)").run(workspace(seed));
    original
      .prepare("INSERT INTO orchestration_events VALUES (?)")
      .run(JSON.stringify({ workspaceRoot: workspace(seed) }));
    await copySeed(seed, snapshot, stoppedAt);
  } finally {
    original.close();
  }
  expect(await seedSnapshotEpoch(snapshot)).toBe(stoppedAt);
  expect(await seedSnapshotEpoch(snapshot)).toBeGreaterThan(lastSeededWrite);
  await copySeed(snapshot, clone);
  const first = new DatabaseSync(dbPath(clone));
  try {
    expect(
      first.prepare("SELECT workspace_root FROM projection_projects").get()?.workspace_root,
    ).toBe(workspace(clone));
    expect(first.prepare("SELECT payload_json FROM orchestration_events").get()?.payload_json).toBe(
      JSON.stringify({ workspaceRoot: workspace(clone) }),
    );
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
  expect(await NodeFSP.readFile(config(clone), "utf8")).toContain(remote(clone));
  await copySeed(snapshot, another);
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
