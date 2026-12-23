// oxlint-disable effecttsgo/node-builtin-import -- finds the server's own entry and names a check by its content.
import * as NodeCrypto from "node:crypto";
import * as NodeURL from "node:url";

import type { AvalonEngineCheckProgress } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { runCapped } from "../../runCapped.ts";
import type { CheckAsk, CheckReport } from "../types.ts";
import { ENGINE_ID } from "./engineId.ts";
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

const oneAtATime = Semaphore.makeUnsafe(1);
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
    .update(JSON.stringify([ask.sources, ask.before, ask.depth, report]))
    .digest("hex")
    .slice(0, 32);

const askProcess = Effect.fn("AvalonSpaceEngine.askChecker")(function* (
  ask: CheckAsk,
  limits: CheckerLimits,
  onStep: (step: AvalonEngineCheckProgress) => void,
) {
  const executable = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const environment = yield* HostProcess.Environment;
  const started = performance.now();
  const decoder = new TextDecoder();
  const input: WorkerInput = { ask };
  let pending = "";
  let report: CheckReport | undefined;
  const known = new Map<string, CheckReport["problems"][number]>();
  const read = (chunk: Uint8Array) => {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const read = readWorkerLine(line);
      if (Option.isNone(read)) continue;
      if ("report" in read.value) report = read.value.report;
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
  if (ended._tag === "timedOut")
    return unfinished("The check ran out of time and was stopped.", ms, problems);
  if (ended._tag === "tooLarge")
    return unfinished(
      "The check needed more memory than it may use and was stopped.",
      ms,
      problems,
    );
  if (ended._tag === "processError") return unfinished("The check could not be started.", ms);
  if (ended.code !== 0 || ended.signal !== null || report === undefined) {
    yield* Effect.logWarning("The Space checker ended without a report", {
      code: ended.code,
      signal: ended.signal,
      stderr: ended.stderr.slice(-2_000),
    });
    return unfinished("The check stopped before it finished.", ms, problems);
  }
  if (report.engine !== ENGINE_ID)
    return unfinished("The engine changed while the check ran. Check again.", ms);
  return report;
});

/** Checks Spaces in a separate process and says what it is doing. The last item is always the report. */
export const checkSpaces = (
  ask: CheckAsk,
  limits: CheckerLimits = CHECKER_LIMITS[ask.depth],
): Stream.Stream<AvalonEngineCheckProgress> =>
  Stream.callback<AvalonEngineCheckProgress>((queue) =>
    Effect.gen(function* () {
      if (waiting > 0)
        Queue.offerUnsafe(queue, {
          _tag: "working",
          say: "Waiting for another check to finish",
          done: 0,
          of: 1,
        });
      waiting++;
      const report = yield* oneAtATime
        .withPermit(askProcess(ask, limits, (step) => Queue.offerUnsafe(queue, step)))
        .pipe(Effect.ensuring(Effect.sync(() => waiting--)));
      yield* Queue.offer(queue, { _tag: "finished", checkId: checkIdOf(ask, report), report });
      yield* Queue.end(queue);
    }),
  );
