// oxlint-disable effecttsgo/node-builtin-import -- isolated journal and PID fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Command } from "effect/cli";
import sharp from "sharp";
import { PNG } from "pngjs";
import { afterEach, describe, expect, vi } from "vite-plus/test";
import { auditWorker } from "./audit.ts";
import { editNotes } from "./notes.ts";
import { interruptions } from "./interruption.ts";
import { jobPolicy } from "./job-policy.ts";
import { closerPicture, glancePicture } from "./pictures.ts";
import { replyLines, workerInput, words } from "./shell.ts";
import { resolveTemperament } from "./temperament.ts";
import { boss } from "./boss.ts";
import { writeSheet } from "./sheet.ts";
import { hands } from "./hands.ts";
import {
  blankTruth,
  readLines,
  sessionPaths,
  writeLine,
  type Entry,
  type Truth,
} from "./journal.ts";
import { actions, validate, type Look } from "./protocol.ts";
import { recorder } from "./record.ts";
import { phoneTarget } from "./phone-geometry.ts";
import android from "./fixtures/android-chats.json" with { type: "json" };
import { signalRecordedProcess } from "./session.ts";
import { crossingCost, summarize, taskRanges, type TaskEvent } from "./tasks.ts";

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

it("keeps phone accessibility names, ids and state out of replies and the worker journal", async () => {
  const paths = await fixture();
  const view = { width: 411, height: 914 };
  const png = PNG.sync.write(new PNG(view));
  let now = 0;
  const capture = recorder(
    paths,
    {
      view,
      unit: "dp",
      sampleAfterDispatch: true,
      look: async () => ({ png, address: "http://127.0.0.1:10600", title: "Avalon Flow Dev" }),
      targetAt: async (point) => phoneTarget(android, "android", view, point),
      act: async () => {},
      diagnostics: async () => ({
        consoleErrors: [],
        failedRequests: [],
        ruleHits: null,
      }),
    },
    {
      now: () => now,
      pause: async (ms) => {
        now += ms;
      },
    },
  );
  const { after } = await capture({ command: "tap", args: [40, 140], expect: "It opens" });
  const worker = replyLines({ ok: true, ...(after ? { look: after } : {}) }).join("\n");
  expect(worker).toContain('"unit":"dp"');
  expect(worker).not.toContain("Android private AX label");
  expect(await NodeFSP.readFile(paths.journal, "utf8")).not.toContain("Android private AX label");
  const [truth] = await readLines<Truth>(paths.truth);
  expect(truth?.target).toMatchObject({ name: "Android private AX label", enabled: false });
  expect(truth?.outcome).toBe("nothing");
  expect(truth?.sampleIntervalsMs?.length).toBeGreaterThanOrEqual(3);
  expect(truth?.sampleIntervalsMs?.every((interval) => interval === 100)).toBe(true);
});

it("scores a transient response that vanished before the final frame as responded, not nothing", async () => {
  const paths = await fixture();
  const view = { width: 40, height: 20 };
  const idlePng = PNG.sync.write(new PNG(view));
  const flash = new PNG(view);
  flash.data.fill(255);
  const flashPng = PNG.sync.write(flash);
  let now = 0;
  let calls = 0;
  const capture = recorder(
    paths,
    {
      view,
      look: async () => {
        calls++;
        // Call 1 = before; call 2 = transient response; calls 3+ = settled back to idlePng.
        return {
          png: calls === 2 ? flashPng : idlePng,
          address: "http://127.0.0.1:10600",
          title: "Avalon Flow",
        };
      },
      targetAt: async () => ({
        tag: "button",
        role: "button",
        name: "Copy",
        testId: null,
        box: { x: 0, y: 0, width: 40, height: 20 },
        visibleSize: { width: 40, height: 20 },
        hitArea: 800,
        hitRect: { x: 0, y: 0, width: 40, height: 20 },
        sampleStep: 1,
      }),
      act: async () => {},
      diagnostics: async () => ({
        consoleErrors: [],
        failedRequests: [],
        ruleHits: null,
      }),
    },
    {
      now: () => now,
      pause: async (ms) => {
        now += ms;
      },
    },
  );
  await capture({ command: "click", args: [10, 10], expect: "Shows a brief confirmation" });
  const [truth] = await readLines<Truth>(paths.truth);
  expect(truth?.firstChangeMs).not.toBeNull();
  expect(truth?.outcome).toBe("responded");
  expect(truth?.changed).toBe(true);
  expect(truth?.swallowedClick).toBe(false);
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
      row(1, { outcome: "nothing", changed: false }),
      row(2, { after: to("B"), outcome: "responded", changed: true }),
      row(3, {
        command: "back",
        before: to("B"),
        after: to("A"),
        outcome: "responded",
        changed: true,
      }),
      row(4, { after: to("B"), outcome: "responded", changed: true }),
      row(5, {
        command: "key",
        args: ["Escape"],
        before: to("B"),
        after: to("A"),
        outcome: "responded",
        changed: true,
      }),
      row(6, { command: "hover", outcome: "decoration-only", changed: false }),
      row(7, { command: "say", outcome: null, changed: false }),
    ],
    task!,
    time(999),
  );
  expect(output).toMatchObject({
    actions: 6,
    respondedActions: 4,
    decorationOnlyActions: 1,
    nothingActions: 1,
    deadActions: 2,
    reversals: 2,
    hintedBacks: 1,
  });
  expect(output.expectations.map(({ outcome }) => outcome)).toEqual([
    "nothing",
    "responded",
    "responded",
    "responded",
    "responded",
    "decoration only",
  ]);
});

it("counts phone back and home/reopen, but not the boss opening a notification", () => {
  const report = summarize(
    [
      row(1, { command: "back" }),
      row(2, { command: "home-and-return" }),
      row(3, { command: "open-app" }),
      row(4, {
        command: "open-notification",
        interruption: "Notification",
        interruptionSource: "notification",
      }),
      row(5, { command: "resumed" }),
    ],
    { begin: task!.begin, hints: [] },
    time(999),
  );
  expect(report).toMatchObject({
    actions: 3,
    reversals: 1,
    restarts: 2,
    interruptions: [{ source: "notification", actions: 0, resumedSeq: 5 }],
  });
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

it("announces an unchanged screen at the deadline, not at the 300ms settle", async () => {
  const paths = await fixture();
  const png = PNG.sync.write(new PNG({ width: 2, height: 1 }));
  let now = 0;
  const act = vi.fn(async () => {});
  const capture = recorder(
    paths,
    {
      look: async () => ({
        png,
        address: "http://localhost:9821/kin/settings?tab=a#private-fragment",
        title: "Fixture",
      }),
      targetAt: async () => null,
      act,
      diagnostics: async () => ({ consoleErrors: [], failedRequests: [], ruleHits: null }),
      view: { width: 2, height: 1 },
    },
    {
      now: () => now,
      pause: async (ms) => {
        now += ms;
      },
    },
    true,
    resolveTemperament({ temperament: "hurried" }),
  );
  await capture({ command: "start", args: [] });
  const outcome = await capture({ command: "click", args: [0, 0], expect: "Something happens." });
  expect(now).toBe(3000);
  expect(outcome).toMatchObject({
    waitAnnouncementMs: 3000,
    after: { address: "localhost:9821", picture: expect.any(String) },
  });
  expect(act).toHaveBeenCalledTimes(1);
  const [header, click] = await readLines<Truth>(paths.truth);
  expect(header?.temperament).toMatchObject({ temperament: "hurried", announceWaits: 3000 });
  expect(click).toMatchObject({
    after: { address: "http://localhost:9821/kin/settings?tab=a#private-fragment" },
    changed: false,
    waitAnnouncementMs: 3000,
    screenWaitMs: 3000,
    settleCapped: false,
  });
  expect(await NodeFSP.readFile(paths.journal, "utf8")).not.toContain("private-fragment");
});

it("keeps the worker's chosen notes, refusing the 16th and overlong or multiline entries", async () => {
  const paths = await fixture();
  for (let i = 1; i <= 15; i++) await editNotes(paths.dir, ["add", `line ${i}`]);
  await expect(editNotes(paths.dir, ["add", "not saved"])).rejects.toThrow("Choose one to drop");
  await expect(editNotes(paths.dir, ["add", "🥭".repeat(161)])).rejects.toThrow(
    "Invalid arguments",
  );
  await expect(editNotes(paths.dir, ["add", "one\ntwo"])).rejects.toThrow("Invalid arguments");
  await expect(editNotes(paths.dir, ["drop", 16])).rejects.toThrow("No note");
  await editNotes(paths.dir, ["drop", 6]);
  await editNotes(paths.dir, ["add", "new last"]);
  const notes = await editNotes(paths.dir, ["list"]);
  expect(notes).toHaveLength(15);
  expect(notes[0]).toBe("1. line 1");
  expect(notes[5]).toBe("6. line 7");
  expect(notes.at(-1)).toBe("15. new last");
  expect(await NodeFSP.readFile(NodePath.join(paths.dir, "notes.md"), "utf8")).not.toContain(
    "line 6\n",
  );
});

it("enforces clock and action limits at the worker gate and resets attempts", () => {
  let now = Date.parse(time(100));
  const policy = jobPolicy(
    resolveTemperament({ temperament: "calm", jobClock: 1, jobActions: 1 }),
    () => now,
  );
  const first = { kind: "begin", id: "job", goal: "try", time: time(100) } as const;
  const click = { command: "click", args: [1, 1], expect: "Open" } as const;
  expect(policy.next([first], { command: "look", args: [] }).refused).toBe(false);
  expect(policy.next([first], click).refused).toBe(false);
  expect(policy.remaining()).toBe("Remaining: 1s · 0 actions.");
  expect(policy.next([first], { command: "look", args: [] }).refused).toBe(true);
  expect(policy.next([first], { command: "resumed", args: [] }).refused).toBe(true);
  expect(policy.next([first], { command: "done", args: ["done"] }).refused).toBe(false);
  const retry: TaskEvent[] = [
    first,
    { kind: "end", id: "job", result: "wrong", time: time(200) },
    { ...first, attempt: 2, time: time(250) },
  ];
  now = Date.parse(time(250));
  expect(policy.next(retry, { command: "look", args: [] }).refused).toBe(false);
  now += 1000;
  expect(policy.next(retry, click).refused).toBe(true);
  expect(policy.next(retry, { command: "give-up", args: ["time"] }).refused).toBe(false);
});

it("delivers each pending interruption once and records wait choices in order", () => {
  const policy = jobPolicy(resolveTemperament({ temperament: "hurried" }), () => 0);
  const click = { command: "click", args: [2, 3], expect: "Move" } as const;
  const events = [
    { kind: "interrupt", time: time(100), text: "One thing" },
    { kind: "interrupt", time: time(110), text: "Another thing" },
  ] as const;
  policy.announce(7, click);
  expect(policy.next(events, click)).toEqual({
    interruption: "One thing",
    refused: false,
    waitChoice: { afterSeq: 7, choice: "repeat" },
  });
  policy.announce(8, click);
  expect(policy.next(events, { command: "wait", args: [600], expect: "It loads" })).toEqual({
    interruption: "Another thing",
    refused: false,
    waitChoice: { afterSeq: 8, choice: "wait" },
  });
  policy.announce(9, click);
  expect(policy.next(events, { command: "look", args: [] })).toEqual({
    refused: false,
    waitChoice: { afterSeq: 9, choice: "something else" },
  });
  expect(policy.next(events, click)).toEqual({ refused: false });
  expect(
    interruptions([
      row(1, { interruption: "First", after: to("B") }),
      row(2, { before: to("B"), after: to("A"), command: "back", finishedAt: time(250) }),
      row(3, { interruption: "Second", command: "look" }),
      row(4, { command: "resumed", finishedAt: time(475) }),
    ]),
  ).toMatchObject([
    { actions: 2, elapsedMs: 150, resumedSeq: 2 },
    { actions: 0, elapsedMs: 175, resumedSeq: 4 },
  ]);
});

it("checks worker calls, flags shell operators and forbidden reads, and never follows image links", async () => {
  const paths = await fixture();
  const picture = NodePath.join(paths.dir, "00001-after.png");
  const link = NodePath.join(paths.dir, "00002-after.png");
  await NodeFSP.symlink(NodePath.join(paths.truthDir, "private.png"), link);
  const command = `hands --session '${paths.dir}' click 10 20 --expect 'open; safe inside quotes'`;
  const call = (name: string, input: Record<string, string>) => ({ type: "tool_use", name, input });
  const transcript = NodePath.join(NodePath.dirname(paths.dir), "transcript.jsonl");
  await NodeFSP.writeFile(
    transcript,
    [
      { type: "user", message: { content: [{ type: "tool_result" }] } },
      {
        type: "assistant",
        message: {
          content: [
            call("Bash", { command }),
            call("Read", { file_path: picture }),
            call("Bash", { command: `hands box --session '${paths.dir}'` }),
            call("Bash", { command: `hands shell --session '${paths.dir}'` }),
            call("Bash", { command: command + " && cat /private" }),
            call("Bash", { command: command.replace("'open; safe inside quotes'", '"$(uname)"') }),
            call("Read", { file_path: link }),
            call("Read", { file_path: NodePath.join(paths.truthDir, "00001-after.png") }),
          ],
        },
      },
      call("hands", { line: "note list" }),
      call("hands", { line: "start --instance live" }),
      call("Grep", { pattern: "anything" }),
    ]
      .map((item) => JSON.stringify(item))
      .join("\n"),
  );
  const audited = await auditWorker(paths, transcript);
  expect(audited.checked).toBe(11);
  expect(audited.findings[0]?.input).toEqual({ command: `hands shell --session '${paths.dir}'` });
  expect(audited.findings.map((item) => [item.line, item.tool])).toEqual([
    [2, "Bash"],
    [2, "Bash"],
    [2, "Bash"],
    [2, "Read"],
    [2, "Read"],
    [4, "hands"],
    [5, "Grep"],
  ]);
  expect(() => workerInput(words("look; stop"))).toThrow("Shell operators");
  expect(() => workerInput(words("stop"))).toThrow("Unknown hands command");
  expect(() => workerInput(words("look --session /another"))).toThrow("Invalid arguments");
});

it("reduces small-feature contrast while preserving large letter strokes, and clamps full-size crops", async () => {
  const source = new PNG({ width: 600, height: 360 });
  source.data.fill(255);
  // Equal-contrast strokes: small 13px text has narrow stems, large 40px text has wide ones.
  const stroke = (x: number, width: number, height: number) => {
    for (let y = 30; y < 30 + height; y++) {
      for (let column = x; column < x + width; column++) {
        const i = (y * 600 + column) * 4;
        source.data.fill(0, i, i + 3);
      }
    }
  };
  stroke(30, 2, 13);
  stroke(90, 9, 40);
  const png = PNG.sync.write(source);
  const view = { width: 600, height: 360 };
  const reduced = await glancePicture(png, view);
  expect(reduced).toMatchObject({ imageWidth: 200, imageHeight: 120 });
  const output = PNG.sync.read(reduced.png);
  const darkest = (x: number) =>
    Math.min(
      ...[x - 1, x, x + 1].flatMap((col) =>
        Array.from({ length: 18 }, (_, i) => output.data[((i + 8) * 200 + col) * 4]!),
      ),
    );
  expect(darkest(10)).toBeGreaterThan(140);
  expect(darkest(31)).toBeLessThan(60);
  const crop = await closerPicture(png, view, { x: 599, y: 359 });
  expect(crop).toMatchObject({ imageWidth: 480, imageHeight: 320, origin: { x: 120, y: 40 } });
});

it("keeps the newest three worker pictures without pruning originals", async () => {
  const paths = await fixture();
  let shade = 0;
  const capture = recorder(
    paths,
    {
      look: async () => {
        const png = new PNG({ width: 2, height: 1 });
        png.data.fill(shade++);
        return { png: PNG.sync.write(png), address: "http://localhost:1/kin", title: "Fixture" };
      },
      targetAt: async () => null,
      act: async () => {},
      diagnostics: async () => ({ consoleErrors: [], failedRequests: [], ruleHits: null }),
      view: { width: 2, height: 1 },
    },
    undefined,
    true,
    resolveTemperament({ temperament: "distracted" }),
  );
  for (let i = 0; i < 5; i++) await capture({ command: "look", args: [] });
  const files = (await NodeFSP.readdir(paths.dir)).filter((file) => file.endsWith(".png")).sort();
  expect(files).toEqual(["00003-after.png", "00004-after.png", "00005-after.png"]);
  expect(
    (await NodeFSP.readdir(paths.truthDir)).filter((file) => file.endsWith(".png")),
  ).toHaveLength(5);
});

it("counts only actions after the previous job and before the marked relevant action", () => {
  const [a, b, retry] = taskRanges([
    { kind: "begin", id: "a", goal: "A", time: time(0) },
    { kind: "end", id: "a", result: "done", time: time(200) },
    { kind: "begin", id: "b", goal: "B", time: time(350) },
    { kind: "end", id: "b", result: "wrong", time: time(600) },
    { kind: "mark-start", id: "b", attempt: 1, seq: 5, time: time(650) },
    { kind: "begin", id: "b", attempt: 2, goal: "B again", time: time(700) },
  ]);
  expect(crossingCost([row(1), row(3), row(4), row(5), row(6)], a, b!)).toEqual({
    actions: 2,
    previousJob: "a",
    relevantSeq: 5,
  });
  expect(crossingCost([row(1)], b, retry!)).toBeNull();
});

it("splits a tall sheet without joining attempts of the same job", async () => {
  const paths = await fixture();
  const picture = NodePath.join(paths.truthDir, "session-00001-after.png");
  await sharp({ create: { width: 40, height: 240, channels: 3, background: "#eee" } })
    .png()
    .toFile(picture);
  const after = { ...to("A"), picture, width: 40, height: 240 };
  for (let i = 1; i <= 13; i++)
    await writeLine(
      paths.truth,
      row(i, {
        time: time(100 + i),
        after,
      }),
    );
  await writeLine(paths.truth, row(14, { time: time(400), after }));
  const events: TaskEvent[] = [
    { kind: "begin", id: "portraits", goal: "First attempt", time: time(90) },
    { kind: "end", id: "portraits", result: "wrong", time: time(250) },
    { kind: "begin", id: "portraits", attempt: 2, goal: "Second attempt", time: time(300) },
  ];
  for (const event of events) await writeLine(paths.timeline, event);
  const files = await writeSheet(paths, "portraits");
  expect(files.map((file) => NodePath.basename(file))).toEqual([
    "session-portraits-attempt-1-1.png",
    "session-portraits-attempt-1-2.png",
    "session-portraits-attempt-2-1.png",
  ]);
  for (const file of files) expect((await sharp(file).metadata()).height).toBeLessThanOrEqual(6000);
});
