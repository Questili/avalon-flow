// oxlint-disable effecttsgo/node-builtin-import -- checks the actual tape format on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { TapeIndex, TapeStore } from "./tape.ts";
import type { TapeEntry } from "../types.ts";

it("matches exact payload before arrival-order fallback within the same person", () => {
  const method = "kin.work.list";
  const entries: ReadonlyArray<TapeEntry> = [
    { t: 5, kind: "request", conn: "a", person: "owner", id: "x", method, payload: { a: 1 } },
    { t: 7, kind: "request", conn: "b", person: "other", id: "x", method, payload: { a: 1 } },
    {
      t: 10,
      kind: "request",
      conn: "a",
      person: "owner",
      id: "y",
      method,
      payload: { a: 2, b: 3 },
    },
    { t: 11, kind: "item", conn: "b", id: "x", payload: "different person" },
    { t: 20, kind: "item", conn: "a", id: "x", payload: "first" },
    { t: 35, kind: "item", conn: "a", id: "y", payload: "exact" },
    { t: 45, kind: "exit", conn: "a", id: "y", payload: { _tag: "Success", value: null } },
  ];
  const index = new TapeIndex(entries);
  expect(index.take("unknown", method, { a: 1 })).toBeUndefined();
  expect(index.take("owner", method, { b: 3, a: 2 })).toEqual([
    { kind: "item", t: 25, value: "exact" },
    { kind: "exit", t: 35, exit: { _tag: "Success", value: null } },
  ]);
  expect(index.take("owner", method, { a: 900 })).toEqual([
    { kind: "item", t: 15, value: "first" },
  ]);
  expect(index.take("owner", method, { a: 1 })).toBeUndefined();
  expect(index.take("other", method, { a: 1 })).toEqual([
    { kind: "item", t: 4, value: "different person" },
  ]);
});

it("writes NDJSON without overwriting, loads it atomically and unloads", () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-tape-test-"));
  const tape = new TapeStore(() => 1_000);
  const path = NodePath.join(dir, "tape.ndjson");
  const info = { commit: "test-commit", seed: "lifecycle" };
  try {
    tape.start(path, info);
    expect(tape.state.recording).toBe(true);
    expect(() => tape.start(path, info)).toThrow("already recording");
    const base = { seq: 1, at: 1_100, conn: "c1", person: "owner" };
    tape.capture({ ...base, kind: "connection", note: "open" });
    tape.capture({ ...base, kind: "request", id: "x", method: "kin.work.list", payload: {} });
    tape.capture({
      ...base,
      kind: "exit",
      id: "x",
      payload: { _tag: "Failure", cause: [{ _tag: "Fail", error: { reason: "fixture" } }] },
    });
    tape.capture({ ...base, kind: "connection", note: "close" });
    tape.stop();
    expect(() => tape.start(path, info)).toThrow(/EEXIST/);
    const lines = NodeFS.readFileSync(path, "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toMatchObject({ tape: 1, ...info, recordedAt: expect.any(String) });
    tape.load(path);
    const invalid = NodePath.join(dir, "invalid.ndjson");
    NodeFS.writeFileSync(invalid, "{}\n");
    expect(() => tape.load(invalid)).toThrow();
    expect(tape.state).toEqual({ path: NodeFS.realpathSync(path), recording: false, loaded: true });
    expect(tape.take("owner", "kin.work.list", {})).toEqual([
      {
        kind: "exit",
        t: 0,
        exit: { _tag: "Failure", cause: [{ _tag: "Fail", error: { reason: "fixture" } }] },
      },
    ]);
    tape.unload();
    expect(() => tape.take("owner", "kin.work.list", {})).toThrow("No tape is loaded");
  } finally {
    tape.stop();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

it("seeks at a recorded request boundary and makes consumed requests playable again", () => {
  const method = "kin.work.list";
  const index = new TapeIndex([
    { t: 10, kind: "request", conn: "fixture", id: "1", method, payload: { first: true } },
    { t: 20, kind: "item", conn: "fixture", id: "1", payload: "first" },
    { t: 30, kind: "request", conn: "fixture", id: "2", method, payload: {} },
    { t: 31, kind: "item", conn: "fixture", id: "2", payload: "second" },
  ]);
  expect(index.take(undefined, method, { first: true })).toEqual([
    { kind: "item", t: 10, value: "first" },
  ]);
  expect(index.take(undefined, method, {})).toEqual([{ kind: "item", t: 1, value: "second" }]);
  expect(index.take(undefined, method, {})).toBeUndefined();
  index.seek(25);
  expect(index.take(undefined, method, { first: true })).toEqual([
    { kind: "item", t: 1, value: "second" },
  ]);
  index.seek(0);
  expect(index.take(undefined, method, { first: true })).toEqual([
    { kind: "item", t: 10, value: "first" },
  ]);
});
