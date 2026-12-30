import { AvalonEngineCheckReport, AvalonEngineProblemLine } from "@t3tools/contracts/avalonEngine";
import * as Schema from "effect/Schema";

import type { CheckAsk } from "../types.ts";
import { Pass } from "./passes.ts";

/** How many problems a report lists; past this it says how many more there are. */
export const MOST_LINES = 60;
export type WorkerInput = {
  readonly ask: CheckAsk;
  /** Passes kept here that may answer it, beside those that ship. */
  readonly known: ReadonlyArray<Pass>;
  /** Whether to search when none does. */
  readonly searches: boolean;
};

const WorkerLine = Schema.Union([
  Schema.Struct({
    step: Schema.Struct({ say: Schema.String, done: Schema.Int, of: Schema.Int }),
  }),
  Schema.Struct({ problem: AvalonEngineProblemLine }),
  Schema.Struct({ pass: Pass }),
  Schema.Struct({ report: AvalonEngineCheckReport }),
  /** Only a search can answer: what it would be asked. */
  Schema.Struct({ key: Schema.String }),
]);
export type WorkerLine = typeof WorkerLine.Type;
export type Step = Extract<WorkerLine, { readonly step: unknown }>["step"];
export const readWorkerLine = Schema.decodeUnknownOption(Schema.fromJsonString(WorkerLine));
