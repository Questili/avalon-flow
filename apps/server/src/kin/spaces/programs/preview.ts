import { iso } from "../../dayText.ts";
import * as Effect from "effect/Effect";
import { evaluate } from "./values.ts";
import { decide, type Checkpoint } from "./decide.ts";
import { invalid } from "./store.ts";
import type { Process, Values } from "./model.ts";

export const simulate = (def: Process, fields: Values, now: number) =>
  Effect.try({
    try: () => {
      const steps: string[] = [];
      let checkpoint: Checkpoint | undefined;
      for (let index = 0; index < 64; index++) {
        const next = decide(def, fields, now, checkpoint);
        if (next.kind === "skipped") return { steps, finished: true, skipped: true };
        if (next.kind === "expired") return { steps, finished: true };
        if (next.kind === "done") {
          const figures = Object.entries(def.figures ?? {}).map(([label, term]) => ({
            label,
            value: evaluate(term, fields, next.variables),
          }));
          return { steps, figures, finished: true };
        }
        if (next.kind === "wait") return { steps, waitUntil: iso(next.at), finished: false };
        steps.push(next.effect.action);
        const { saveAs, action } = next.effect;
        if (action === "requestApproval" || saveAs)
          return { steps, finished: false, waitingFor: saveAs ?? "review" };
        checkpoint = next.checkpoint;
      }
      return { steps, finished: false };
    },
    catch: () => invalid("Check the example values, conditions and calculations. Nothing ran."),
  });
