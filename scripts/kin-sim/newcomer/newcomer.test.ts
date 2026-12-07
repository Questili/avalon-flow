// @effect-diagnostics nodeBuiltinImport:off -- isolated journal and PID fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Command } from "effect/cli";
import { PNG } from "pngjs";
import { afterEach, describe, expect, vi } from "vite-plus/test";
import { boss } from "./boss.ts";
import { hands } from "./hands.ts";
import { blankTruth, readLines, sessionPaths, type Entry, type Truth } from "./journal.ts";
import { actions, validate, type Look } from "./protocol.ts";
import { recorder } from "./record.ts";
import { signalRecordedProcess } from "./session.ts";
import { summarize, taskRanges } from "./tasks.ts";

const dirs: string[] = [];
async function fixture() {
  const parent = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "newcomer-test-"));
  dirs.push(parent);
  const paths = await sessionPaths(NodePath.join(parent, "session"));
  await NodeFSP.mkdir(paths.dir);
  await NodeFSP.mkdir(paths.truthDir);
  return paths;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => NodeFSP.rm(dir, { recursive: true, force: true })));
});

describe("worker input", () => {
  it.each(actions.filter((action) => action !== "look-closer"))(
    "requires --expect before %s",
    (command) => {
      expect(() => validate({ command, args: [] })).toThrow(/requires --expect/);
      expect(() => validate({ command, args: [], expect: "   " })).toThrow(/requires --expect/);
    },
  );
  it("accepts passive commands without expectation and caps explicit waits", () => {
    expect(validate({ command: "look", args: [] }).command).toBe("look");
    expect(validate({ command: "wait", args: [15_000], expect: "Wait and see" }).args).toEqual([
      15_000,
    ]);
    expect(() => validate({ command: "wait", args: [15_001], expect: "Nothing" })).toThrow(/15000/);
  });
});

it("journals a click, with the same sequence and extra evidence only in truth", async () => {
  const paths = await fixture();
  const png = (red: number) => {
    const picture = new PNG({ width: 2, height: 1 });
    picture.data.set([red, 0, 0, 255, 0, 0, 0, 255]);
    return PNG.sync.write(picture);
  };
  let now = 0;
  let screen = { png: png(0), address: "http://localhost/before", title: "Before" };
  const target = {
    tag: "button",
    name: "Open",
    role: "button",
    testId: "boss-only",
    box: { x: 0, y: 0, width: 2, height: 1 },
    visibleSize: { width: 2, height: 1 },
    hitArea: 2,
    hitRect: { x: 0, y: 0, width: 2, height: 1 },
    sampleStep: 1,
  };
  const act = vi.fn(async () => {
    screen = { png: png(255), address: "http://localhost/after", title: "After" };
  });
  const capture = recorder(
    paths,
    {
      look: async () => screen,
      targetAt: async () => target,
      act,
      diagnostics: async () => ({
        consoleErrors: ["boss-only error"],
        failedRequests: [],
        ruleHits: { slow: 1 },
      }),
      view: { width: 2, height: 1 },
    },
    {
      now: () => now,
      pause: async (ms) => {
        now += ms;
      },
    },
    false,
  );
  const input = { command: "click", args: [1, 0], expect: "It opens" } as const;
  await capture(input);
  const [journal] = await readLines<Entry>(paths.journal);
  const [truth] = await readLines<Truth>(paths.truth);
  expect(act).toHaveBeenCalledWith({ command: "click", args: [1, 0] }, { x: 1, y: 0 }, 10_000);
  expect(journal).toEqual({
    seq: 1,
    time: expect.any(String),
    ...input,
    before: {
      picture: NodePath.join(paths.dir, "00001-before.png"),
      address: "http://localhost/before",
      title: "Before",
      width: 2,
      height: 1,
    },
    after: {
      picture: NodePath.join(paths.dir, "00001-after.png"),
      address: "http://localhost/after",
      title: "After",
      width: 2,
      height: 1,
    },
  });
  expect(truth).toMatchObject({
    seq: journal?.seq,
    after: {
      address: "http://localhost/after",
      picture: NodePath.join(paths.truthDir, "session-00001-after.png"),
    },
    target,
    pointer: { x: 1, y: 0 },
    changed: true,
    pixelChangeShare: 0.5,
    firstChangeMs: 0,
    settledMs: 300,
    screenWaitMs: 300,
    settleCapped: false,
    consoleErrors: ["boss-only error"],
    ruleHits: { slow: 1 },
  });
  expect(NodePath.dirname(paths.truth)).not.toBe(paths.dir);
});

const to = (address: string): Look => ({
  picture: "/shot.png",
  title: "",
  width: 2,
  height: 1,
  address,
});
const time = (ms: number) => `2026-12-07T00:00:00.${String(ms).padStart(3, "0")}Z`;
const row = (seq: number, input: Partial<Truth> = {}): Truth => ({
  ...blankTruth,
  seq,
  time: time(seq * 100),
  command: "click",
  args: [],
  expect: "Something changes",
  before: to("A"),
  after: to("A"),
  ...input,
});
const [task] = taskRanges([
  { kind: "begin", id: "a", goal: "Open settings", best: 2, time: time(50) },
  { kind: "hint", level: 1, text: "It is here", time: time(110) },
  { kind: "hint", level: 3, text: "Use Settings", time: time(120) },
  { kind: "hint", level: 3, text: "Use Back", time: time(130) },
  { kind: "end", id: "a", result: "wrong", time: time(850) },
]);

it("counts an unchanged action once and deduplicates back and Escape address revisits", () => {
  const output = summarize(
    [
      row(1, { changed: false }),
      row(2, { after: to("B"), changed: true }),
      row(3, { command: "back", before: to("B"), after: to("A"), changed: true }),
      row(4, { after: to("B"), changed: true }),
      row(5, { command: "key", args: ["Escape"], before: to("B"), after: to("A"), changed: true }),
      row(6, { command: "hover", changed: null }),
      row(7, { command: "say", changed: false }),
    ],
    task!,
    time(999),
  );
  expect(output).toMatchObject({ actions: 6, deadActions: 1, reversals: 2, hintedBacks: 1 });
  expect(output.expectations.map(({ outcome }) => outcome)).toEqual([
    "did not change",
    "changed",
    "changed",
    "changed",
    "changed",
    "not observed",
  ]);
});

it("computes task arithmetic, hint counts and diagnostic boundaries", () => {
  const output = summarize(
    [
      row(0, { consoleErrors: ["before task"] }),
      row(1, { screenWaitMs: 120, changed: true }),
      row(2, { command: "type", screenWaitMs: 250, consoleErrors: ["in action"] }),
      row(3, { command: "look", screenWaitMs: 400, consoleErrors: ["between actions"] }),
      row(4, { command: "wait", screenWaitMs: 350, changed: false }),
      row(9, { consoleErrors: ["after task"] }),
    ],
    task!,
    time(999),
  );
  expect(output).toMatchObject({
    actions: 3,
    typingActions: 1,
    best: 2,
    actionsOverBest: 1,
    ratioToBest: 1.5,
    totalMs: 800,
    screenWaitMs: 720,
    longestScreenWaitMs: 350,
    hintsByLevel: { 1: 1, 2: 0, 3: 2 },
    result: "wrong",
    consoleErrors: [
      { seq: 2, message: "in action" },
      { seq: 3, message: "between actions" },
    ],
  });
});

it("stop signals only the recorded, verified positive PID", async () => {
  const paths = await fixture();
  const signal = vi.fn();
  await NodeFSP.writeFile(paths.pid, "4321\n");
  await signalRecordedProcess(paths.pid, 4321, signal);
  await expect(signalRecordedProcess(paths.pid, 9876, signal)).rejects.toThrow(/stale/);
  for (const invalid of ["-1", "0", "1", "4321 9876"]) {
    await NodeFSP.writeFile(paths.pid, invalid);
    await expect(signalRecordedProcess(paths.pid, Number(invalid), signal)).rejects.toThrow(
      /invalid/,
    );
  }
  expect(signal.mock.calls).toEqual([[4321, "SIGTERM"]]);
});

const runHands = Command.runWith(hands, { version: "0.0.0", renderErrors: false });
const runBoss = Command.runWith(boss, { version: "0.0.0", renderErrors: false });

it.effect("the CLI refuses a click before reaching an unopened session without --expect", () =>
  Effect.gen(function* () {
    const error = yield* runHands(["click", "4", "5", "--session", "/unopened"]).pipe(
      Effect.provide(NodeServices.layer),
      Effect.flip,
    );
    expect(error).toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ _tag: "MissingOption", option: "expect" }),
      ]),
    });
  }),
);

it.effect("the boss CLI records task boundaries and renders the result", () =>
  Effect.gen(function* () {
    const paths = yield* Effect.promise(fixture);
    yield* Effect.promise(() => NodeFSP.writeFile(paths.journal, ""));
    yield* Effect.promise(() => NodeFSP.writeFile(paths.truth, ""));
    const run = (args: string[]) =>
      runBoss([...args, "--session", paths.dir]).pipe(Effect.provide(NodeServices.layer));
    yield* run(["task-begin", "--id", "demo", "--goal", "Open Settings"]);
    yield* run(["hint", "--level", "2", "--text", "Use the sidebar"]);
    yield* run(["task-end", "--id", "demo", "--result", "gave-up"]);
    yield* run(["summary"]);
    const summary = yield* Effect.promise(() =>
      NodeFSP.readFile(NodePath.join(paths.dir, "summary.md"), "utf8"),
    );
    expect(summary).toContain("Result: gave-up");
    expect(summary).toContain("Hints: level 1: 0 · level 2: 1 · level 3: 0");
    const error = yield* run(["sheet", "--task", "demo"]).pipe(Effect.flip);
    expect(error.message).toContain("no after-pictures");
  }),
);
