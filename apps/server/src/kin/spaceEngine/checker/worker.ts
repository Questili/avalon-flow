import * as NodeOS from "node:os";

import type { CheckAsk } from "../types.ts";
import { fullCheck } from "./full.ts";
import type { WorkerInput, WorkerLine } from "./protocol.ts";

const LOW_PRIORITY = 10;

/** stdin carries one question; stdout carries a line for each step and then the report. */
export const runCheckWorker = async () => {
  try {
    NodeOS.setPriority(LOW_PRIORITY);
  } catch {
    // Some hosts refuse; the memory and time limits still hold.
  }
  const chunks: Array<Uint8Array> = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Uint8Array);
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as WorkerInput;
  const ask: CheckAsk = input.ask;
  const tell = (line: WorkerLine) => process.stdout.write(`${JSON.stringify(line)}\n`);
  const report = fullCheck(ask, {
    onStep: (step) => tell({ step }),
    onProblem: (problem) => tell({ problem }),
  });
  tell({ report });
};
