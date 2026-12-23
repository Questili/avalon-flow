import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

export const deepImagePath = Effect.fn("AvalonTest.deepImagePath")(function* (root: string) {
  const path = yield* Path.Path;
  const darwin = (yield* HostProcess.Platform) === "darwin";
  // Darwin limits real paths to 1024 bytes. Dot segments preserve the 3200-character
  // request; JSON escaping keeps the signed URL over 4096 even after normalization.
  const segment = darwin ? "./".repeat(84) + "\u001f".repeat(32) : "d".repeat(200);
  const parts = Array.from({ length: 16 }, () => segment);
  return {
    directory: path.join(root, ...parts),
    request: (file: string) => [root, ...parts, path.basename(file)].join(path.sep),
  };
});
