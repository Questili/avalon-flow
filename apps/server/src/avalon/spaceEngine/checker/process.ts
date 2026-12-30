// oxlint-disable effecttsgo/node-builtin-import -- finds the server's own entry and names a check by its content.
import * as NodeCrypto from "node:crypto";
import * as NodeURL from "node:url";

import type { AvalonEngineCheckProgress } from "@t3tools/contracts/avalonEngine";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { runCapped } from "../../runCapped.ts";
import type { CheckAsk, CheckReport } from "../types.ts";
import { ENGINE_ID } from "./engineId.ts";
import type { Pass } from "./passes.ts";
import { MOST_LINES, readWorkerLine, type WorkerInput } from "./protocol.ts";

export type CheckerLimits = {
  /** Against a hang only: how much is looked at is counted in situations. Stopped here, there is no answer at all. */
  readonly timeoutMs: number;
  readonly heapMb: number;
  readonly residentMb: number;
};
export const CHECKER_LIMITS: Record<CheckAsk["depth"], CheckerLimits> = {
  quick: { timeoutMs: 30_000, heapMb: 1_024, residentMb: 1_536 },
  full: { timeoutMs: 660_000, heapMb: 3_072, residentMb: 4_096 },
};
const OUTPUT_BYTES = 8 * 1024 * 1024;

type Hears = (step: AvalonEngineCheckProgress) => void;
const oneAtATime = Semaphore.makeUnsafe(1);
/** What takes a moment doesn't wait for what takes minutes. */
const atOnce = Semaphore.makeUnsafe(2);
let waiting = 0;
// In a bundle import.meta.url is a chunk beside bin.mjs; development and tests use the source.
const entry = NodeURL.fileURLToPath(
  new URL(import.meta.url.endsWith(".ts") ? "../../../bin.ts" : "./bin.mjs", import.meta.url),
);

const unfinished = (
  why: string,
  ms: number,
  problems: CheckReport["problems"] = [],
): CheckReport => ({
  result: problems.length > 0 ? "failed" : "unfinished",
  problems: problems.slice(0, MOST_LINES),
  notices: [],
  unchecked: [
    why,
    ...(problems.length > MOST_LINES
      ? [`${problems.length - MOST_LINES} more problems are not listed.`]
      : []),
  ],
  states: 0,
  ms: Math.max(0, Math.round(ms)),
  engine: ENGINE_ID,
});

/** The same question answered the same way has the same id; any difference gives another. */
const checkIdOf = (ask: CheckAsk, report: CheckReport) =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify([ask.sources, ask.before, ask.live ?? ask.before, ask.depth, report]))
    .digest("hex")
    .slice(0, 32);

type Told = {
  readonly report: CheckReport;
  /** It said itself how it went. False when it was stopped, and the report only says so. */
  readonly answered: boolean;
  readonly pass?: Pass;
};
/** Only a search can answer, and none was wanted. */
type Asks = { readonly key: string };

const askProcess = Effect.fn("AvalonSpaceEngine.askChecker")(function* (
  input: WorkerInput,
  limits: CheckerLimits,
  onStep: Hears,
) {
  const executable = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const environment = yield* HostProcess.Environment;
  const started = performance.now();
  const decoder = new TextDecoder();
  let pending = "";
  let report: CheckReport | undefined;
  let key: string | undefined;
  let pass: Pass | undefined;
  const known = new Map<string, CheckReport["problems"][number]>();
  const read = (chunk: Uint8Array) => {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const read = readWorkerLine(line);
      if (Option.isNone(read)) continue;
      if ("report" in read.value) report = read.value.report;
      else if ("key" in read.value) key = read.value.key;
      else if ("pass" in read.value) pass = read.value.pass;
      else if ("problem" in read.value) {
        const { problem } = read.value;
        known.set(`${problem.place}\0${problem.say}`, problem);
      } else onStep({ _tag: "working", ...read.value.step });
    }
  };
  const ended = yield* runCapped({
    command: executable,
    args: [...(isExecutable ? [] : [entry]), "__avalon-space-check"],
    env: {
      PATH: environment.PATH,
      SystemRoot: environment.SystemRoot,
      windir: environment.windir,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_OPTIONS: `--max-old-space-size=${limits.heapMb}`,
    },
    // oxlint-disable-next-line effecttsgo/global-json-in-effect -- sources are plain text and versions, which always print
    stdin: JSON.stringify(input),
    timeoutMs: limits.timeoutMs,
    maxStdout: OUTPUT_BYTES,
    maxStderr: 16_384,
    maxResidentKib: limits.residentMb * 1024,
    onStdout: read,
  });
  const ms = performance.now() - started;
  const problems = [...known.values()];
  const cut = (why: string, of: CheckReport["problems"] = []): Told => ({
    report: unfinished(why, ms, of),
    answered: false,
  });
  if (ended._tag === "timedOut") return cut("The check ran out of time and was stopped.", problems);
  if (ended._tag === "tooLarge")
    return cut("The check needed more memory than it may use and was stopped.", problems);
  if (ended._tag === "processError") return cut("The check could not be started.");
  const isDone = ended.code === 0 && ended.signal === null;
  if (isDone && report === undefined && key !== undefined) return { key } satisfies Asks;
  if (!isDone || report === undefined) {
    yield* Effect.logWarning("The Space checker ended without a report", {
      code: ended.code,
      signal: ended.signal,
      stderr: ended.stderr.slice(-2_000),
    });
    return cut("The check stopped before it finished.", problems);
  }
  if (report.engine !== ENGINE_ID)
    return cut("The engine changed while the check ran. Check again.");
  return { report, answered: true, ...(pass === undefined ? {} : { pass }) } satisfies Told;
});

/** Where passes stay between checks. */
export type KeptPasses = {
  readonly read: Effect.Effect<ReadonlyArray<Pass>>;
  readonly keep: (pass: Pass) => Effect.Effect<void>;
};
const NONE_KEPT: KeptPasses = { read: Effect.succeed([]), keep: () => Effect.void };
type How = { readonly limits: CheckerLimits; readonly passes: KeptPasses };

type Search = {
  readonly asked: string;
  readonly hears: Set<Hears>;
  readonly ended: Deferred.Deferred<Told | undefined>;
};
/** The searches that are running, by what each was asked. */
const searching = new Map<string, Search>();
const askedOf = (ask: CheckAsk) => JSON.stringify([ask.sources, ask.before, ask.was, ask.written]);

/** The long part, one at a time. Whoever asks the same meanwhile hears this one. */
const searched = Effect.fn("AvalonSpaceEngine.search")(function* (
  ask: CheckAsk,
  key: string | undefined,
  { limits, passes }: How,
  hear: Hears,
) {
  const ended = Deferred.makeUnsafe<Told | undefined>();
  const hears = new Set([hear]);
  if (key !== undefined) searching.set(key, { asked: askedOf(ask), hears, ended });
  if (waiting > 0)
    hear({ _tag: "working", say: "Waiting for another check to finish", done: 0, of: 1 });
  waiting++;
  return yield* Effect.gen(function* () {
    const known = yield* passes.read;
    const told = yield* oneAtATime.withPermit(
      askProcess({ ask, known, searches: true }, limits, (step) => {
        for (const each of hears) each(step);
      }),
    );
    if ("key" in told) return yield* Effect.die("A search was asked for and none was made");
    if (told.pass !== undefined) yield* passes.keep(told.pass);
    return told;
  }).pipe(
    Effect.onExit((exit) =>
      Effect.suspend(() => {
        waiting--;
        if (key !== undefined) searching.delete(key);
        return Deferred.succeed(ended, Exit.isSuccess(exit) ? exit.value : undefined);
      }),
    ),
  );
});

/** First what is known in a moment, beside whatever else runs. Then a search, when nothing answers it. */
const answered = Effect.fn("AvalonSpaceEngine.check")(function* (
  ask: CheckAsk,
  how: How,
  hear: Hears,
) {
  if (ask.depth === "quick") return (yield* searched(ask, undefined, how, hear)).report;
  let theirs: ReadonlyArray<Pass> = [];
  let report: Effect.Success<ReturnType<typeof searched>>["report"] | undefined;
  while (report === undefined) {
    const known = [...theirs, ...(yield* how.passes.read)];
    const looked = yield* atOnce.withPermit(
      askProcess({ ask, known, searches: false }, how.limits, hear),
    );
    if ("report" in looked && looked.answered) {
      if (looked.pass !== undefined) yield* how.passes.keep(looked.pass);
      report = looked.report;
      break;
    }
    const key = "key" in looked ? looked.key : undefined;
    const same = key === undefined ? undefined : searching.get(key);
    if (same === undefined) {
      report = (yield* searched(ask, key, how, hear)).report;
      break;
    }
    same.hears.add(hear);
    const told = yield* Deferred.await(same.ended).pipe(
      Effect.ensuring(Effect.sync(() => same.hears.delete(hear))),
    );
    // What it found wrong is told in the words of whoever asked, so it is theirs alone.
    if (told !== undefined && same.asked === askedOf(ask)) report = told.report;
    theirs = told?.pass === undefined ? [] : [told.pass];
  }
  return report;
});

/** Checks Spaces in a separate process and says what it is doing. The last item is always the report. */
export const checkSpaces = (
  ask: CheckAsk,
  {
    limits = CHECKER_LIMITS[ask.depth],
    passes = NONE_KEPT,
  }: { readonly limits?: CheckerLimits; readonly passes?: KeptPasses } = {},
): Stream.Stream<AvalonEngineCheckProgress> =>
  Stream.callback<AvalonEngineCheckProgress>((queue) =>
    Effect.gen(function* () {
      const report = yield* answered(ask, { limits, passes }, (step) =>
        Queue.offerUnsafe(queue, step),
      );
      yield* Queue.offer(queue, { _tag: "finished", checkId: checkIdOf(ask, report), report });
      yield* Queue.end(queue);
    }),
  );
