import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { type AtomCommand, runAtomCommand } from "../state/runtime.ts";

/** Starts an Avalon command outside Effect. Quiet: each caller shows its own failure. */
export const runAvalonCommand = <W, A, E>(
  registry: AtomRegistry.AtomRegistry,
  command: AtomCommand<W, A, E>,
  input: W,
) => runAtomCommand(registry, command, input, { reportFailure: false, reportDefect: false });
