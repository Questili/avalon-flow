import * as NodeURL from "node:url";
import * as NodeV8 from "node:v8";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import { runCapped } from "../runCapped.ts";
import {
  BILL_CUTTER_OUTPUT_BYTES,
  BILL_CUTTER_RESIDENT_KIB,
  BILL_CUTTER_TIMEOUT_MS,
  MAX_BILL_BOXES,
  refuseBillPage,
  type BillCutterReply,
  type BillPageInput,
} from "./billCutterProtocol.ts";

const pages = Semaphore.makeUnsafe(1);
const entry = NodeURL.fileURLToPath(
  new URL(import.meta.url.endsWith(".ts") ? "../../bin.ts" : "./bin.mjs", import.meta.url),
);

const failed = (reason: Parameters<typeof refuseBillPage>[0], signal: NodeJS.Signals | null) => ({
  outcome: refuseBillPage(reason),
  peakKib: 0,
  signal,
});

export const cutBillPage = Effect.fn("AvalonBills.cutBillPage")(function* (
  input: BillPageInput,
  { timeoutMs = BILL_CUTTER_TIMEOUT_MS }: { readonly timeoutMs?: number } = {},
) {
  const executable = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const environment = yield* HostProcess.Environment;
  const { bytes, ...page } = input;
  if (page.boxes.length > MAX_BILL_BOXES) return failed("box", null);
  // oxlint-disable-next-line effecttsgo/global-json-in-effect -- The worker arguments only contain page numbers and boxes.
  const args = [...(isExecutable ? [] : [entry]), "__avalon-bill-cutter", JSON.stringify(page)];
  const run = yield* runCapped({
    command: executable,
    args,
    env: {
      PATH: environment.PATH,
      SystemRoot: environment.SystemRoot,
      windir: environment.windir,
      ELECTRON_RUN_AS_NODE: "1",
      // pdf.js loads a native canvas whose Tokio pool otherwise grows with the machine.
      TOKIO_WORKER_THREADS: "2",
    },
    stdin: bytes,
    timeoutMs,
    deadlineWinsUntilClose: true,
    maxStdout:
      page.kind === "photo" && page.preview === "tile" ? 128 * 1024 : BILL_CUTTER_OUTPUT_BYTES,
    maxStderr: 0,
    maxResidentKib: BILL_CUTTER_RESIDENT_KIB,
  });
  if (run._tag === "timedOut") return failed("time", run.signal);
  if (run._tag !== "exited" || run.code !== 0) return failed("damaged", run.signal);
  return yield* Effect.try({
    try: () => ({
      ...(NodeV8.deserialize(run.stdout) as BillCutterReply),
      signal: run.signal,
    }),
    catch: () => failed("damaged", run.signal),
  }).pipe(Effect.catch(Effect.succeed));
}, pages.withPermit);
