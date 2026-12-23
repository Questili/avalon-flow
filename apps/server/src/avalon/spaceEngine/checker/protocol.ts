import { AvalonEngineCheckReport, AvalonEngineProblemLine } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { CheckAsk } from "../types.ts";

/** How many problems a report lists; past this it says how many more there are. */
export const MOST_LINES = 60;
export type WorkerInput = { readonly ask: CheckAsk };

const WorkerLine = Schema.Union([
  Schema.Struct({
    step: Schema.Struct({ say: Schema.String, done: Schema.Int, of: Schema.Int }),
  }),
  Schema.Struct({ problem: AvalonEngineProblemLine }),
  Schema.Struct({ report: AvalonEngineCheckReport }),
]);
export type WorkerLine = typeof WorkerLine.Type;
export type Step = Extract<WorkerLine, { readonly step: unknown }>["step"];
export const readWorkerLine = Schema.decodeUnknownOption(Schema.fromJsonString(WorkerLine));
