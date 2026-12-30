import { ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { ScheduledTaskError } from "@t3tools/contracts/scheduledTask";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ScheduledTasks from "../../scheduledTasks/ScheduledTaskService.ts";
import * as AvalonEnabled from "../AvalonEnabled.ts";
import { AVALON_TASK_PREFIX } from "../triggers/taskIds.ts";

const isAvalonTask = (id: string) => id.startsWith(AVALON_TASK_PREFIX);

const refuse = (taskId: ScheduledTaskId) =>
  Effect.fail(
    new ScheduledTaskError({
      message: `Scheduled task ${taskId} is managed by Avalon Flow. Agents can list it but cannot change, run or delete it.`,
      taskId,
    }),
  );

const guard =
  <I extends { readonly id: ScheduledTaskId }, A>(
    write: (input: I) => Effect.Effect<A, ScheduledTaskError>,
  ) =>
  (input: I) =>
    isAvalonTask(input.id) ? refuse(input.id) : write(input);

/**
 * The scheduled-task service T3's MCP tools see. While Avalon is on, it refuses every
 * write to a `kin:` task, so no agent can edit, pause, run, re-key or delete Avalon's
 * triggers, or claim one of their ids. Avalon's own services and the client RPC use the
 * unwrapped service.
 */
export const layer = Layer.effect(
  ScheduledTasks.ScheduledTaskService,
  Effect.gen(function* () {
    const inner = yield* ScheduledTasks.ScheduledTaskService;
    if (!(yield* AvalonEnabled.AvalonEnabled).enabled) return inner;
    return ScheduledTasks.ScheduledTaskService.of({
      ...inner,
      upsert: Effect.fn("AvalonScheduledTaskFence.upsert")(function* (input) {
        const id =
          input.id ??
          (input.commandId === undefined
            ? undefined
            : ScheduledTaskId.make(`scheduled-task:${input.commandId}`));
        if (id !== undefined && isAvalonTask(id)) return yield* refuse(id);
        return yield* inner.upsert(input);
      }),
      setEnabled: guard(inner.setEnabled),
      delete: guard(inner.delete),
      runNow: guard(inner.runNow),
      rotateWebhookToken: guard(inner.rotateWebhookToken),
    });
  }),
).pipe(Layer.provide(AvalonEnabled.layer));
