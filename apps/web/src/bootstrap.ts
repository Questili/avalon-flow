import "./avalon/avalonFromKin";
import "./avalon/avalonSlowStart";
import { showBootError } from "./lib/bootError";
import { chunkLoadState, handleChunkLoadErrors } from "./lib/chunkReloadGuard";
import { waitForChunkReloadProbe } from "./lib/chunkReloadGuard.avalon";

handleChunkLoadErrors();

// Safari has no Symbol.dispose, so a lowered `using` finds no disposer there and throws.
for (const name of ["dispose", "asyncDispose"] as const) {
  if (!(name in Symbol)) {
    Object.defineProperty(Symbol, name, { value: Symbol.for(`Symbol.${name}`) });
  }
}

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
export const boot = import("./main")
  .then(({ startup }) => startup)
  .catch(async (error: unknown) => {
    await waitForChunkReloadProbe();
    if (!chunkLoadState.reloadScheduled) showBootError(error);
  });
