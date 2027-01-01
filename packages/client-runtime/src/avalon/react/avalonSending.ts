import { useState } from "react";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { avalonListSend } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/** Sends one change at a time; `problem` is what the host said when it refused. */
export const makeAvalonSending = <R, ER>(app: Pick<AvalonHookApp<R, ER>, "avalonHostConnected">) =>
  function useAvalonSending(environmentId: AvalonScreenTarget["environmentId"]) {
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const run = async <A>(
      send: () => Promise<AtomCommandResult<A, unknown>>,
    ): Promise<A | null> => {
      setBusy(true);
      setProblem(null);
      try {
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send,
        });
        if (result.ok) return result.value;
        setProblem(result.problem);
        return null;
      } finally {
        setBusy(false);
      }
    };
    return { busy, problem, clear: () => setProblem(null), fail: setProblem, run };
  };
