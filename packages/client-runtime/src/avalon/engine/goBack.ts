import type { AvalonEngineRestored } from "@t3tools/contracts/avalonEngine";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import type { AtomCommandResult } from "../../state/runtime.ts";

/** Asks an owner whether to go on, with who would see what that was written while they couldn't. */
export type AvalonShownAsk = (says: ReadonlyArray<string>) => Promise<boolean>;

/** Goes back to a version, asking first where the host does. Still `asks` when they rather wouldn't. */
export const avalonGoBack = async <E>(
  send: (input: {
    readonly shown?: ReadonlyArray<string>;
  }) => Promise<AtomCommandResult<AvalonEngineRestored, E>>,
  mayShow: AvalonShownAsk,
) => {
  let done = await send({});
  while (
    AsyncResult.isSuccess(done) &&
    done.value._tag === "asks" &&
    (await mayShow(done.value.says))
  )
    done = await send({ shown: done.value.says });
  return done;
};
