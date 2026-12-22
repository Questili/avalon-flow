import { AvalonRecordKey } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { squashAtomCommandFailure, type AtomCommandResult } from "../../state/runtime.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { AVALON_TASK_STEPS_START, createAvalonTaskSteps } from "../avalonTaskSteps.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

const sent = <A, E>(result: AtomCommandResult<A, E>) =>
  AsyncResult.isSuccess(result)
    ? ({ ok: true } as const)
    : ({ ok: false, cause: squashAtomCommandFailure(result) } as const);

export function makeAvalonTaskStepsHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  /** A Tasks row's step, taken from the row (`createAvalonTaskSteps`). */
  function useAvalonTaskSteps(target: AvalonScreenTarget) {
    const post = app.useAtomCommand(app.avalonClient.widgetAction, { reportFailure: false });
    const nudgeHolder = app.useAtomCommand(app.avalonClient.workNudge, { reportFailure: false });
    const [state, setState] = useState(AVALON_TASK_STEPS_START);
    const [steps] = useState(() =>
      createAvalonTaskSteps({
        newId: app.newId,
        post: async (input) => sent(await post({ environmentId: target.environmentId, input })),
        onChange: setState,
      }),
    );
    return {
      status: state.status,
      nudged: state.nudged,
      choose: steps.choose,
      nudge: (key: string) =>
        steps.nudge(key, async () =>
          sent(
            await nudgeHolder({
              environmentId: target.environmentId,
              input: { orgId: target.orgId, key: AvalonRecordKey.make(key) },
            }),
          ),
        ),
    };
  }

  return { useAvalonTaskSteps };
}
