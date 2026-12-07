import { showBootError } from "./lib/bootError";
import {
  chunkLoadState,
  handleChunkLoadErrors,
  isChunkLoadError,
  reloadOnceForChunkLoadError,
} from "./lib/chunkReloadGuard";

handleChunkLoadErrors();

const hasKinFastBoot =
  typeof document !== "undefined" && document.getElementById("kin-boot-data") !== null;

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
export const boot = (
  hasKinFastBoot
    ? import("./kin/kinFastBoot").then(({ startKinFastBoot }) => startKinFastBoot())
    : import("./main").then(({ startup }) => startup)
).catch((error: unknown) => {
  if (isChunkLoadError(error) && reloadOnceForChunkLoadError()) {
    chunkLoadState.reloadScheduled = true;
    return;
  }
  if (!chunkLoadState.reloadScheduled) showBootError(error);
});
