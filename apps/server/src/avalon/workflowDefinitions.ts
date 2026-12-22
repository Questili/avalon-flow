import * as Effect from "effect/Effect";

import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as AvalonEnabled from "./AvalonEnabled.ts";

const refuse = Effect.fn("AvalonWorkflowDefinitions.refuse")(() =>
  Effect.succeed({
    changed: false,
    problems: [{ message: "Workflow definitions are disabled on Avalon Flow hosts." }],
  }),
);

export const guardWorkflowDefinitions = Effect.fn("AvalonWorkflowDefinitions.guard")(function* () {
  const definitions = yield* WorkflowDefinitions;
  const { enabled } = yield* AvalonEnabled.AvalonEnabled;
  return enabled ? { ...definitions, save: refuse, remove: refuse } : definitions;
}, Effect.provide(AvalonEnabled.layer));
