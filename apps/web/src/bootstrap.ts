import { showBootError } from "./lib/bootError";
import { chunkLoadState, handleChunkLoadErrors } from "./lib/chunkReloadGuard";
import { waitForChunkReloadProbe } from "./lib/chunkReloadGuard.kin";

handleChunkLoadErrors();

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
export const boot = import("./main")
  .then(({ startup }) => startup)
  .catch(async (error: unknown) => {
    await waitForChunkReloadProbe();
    if (!chunkLoadState.reloadScheduled) showBootError(error);
  });
