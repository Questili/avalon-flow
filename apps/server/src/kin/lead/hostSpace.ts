import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { agentFenceFolderId } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { ServerConfig } from "../../config.ts";

/** Where the agent fence keeps its runs; each thread works only in `work/<its folder>`. */
const FENCE_ROOT = "/var/lib/kin-agent";

/**
 * Whether a folder a company turn names (a clone's destination) lies in Avalon Flow's own space:
 * the server's data and state, either app's home folder, or the fence's root outside the
 * caller's own work folder. Links are followed as far as the folder exists. Undecidable answers yes.
 */
export const inHostSpace = Effect.fn("KinHostSpace.inHostSpace")(
  function* (caller: string | undefined, folder: unknown) {
    if (typeof folder !== "string" || folder.trim() === "") return false;
    const path = Option.getOrUndefined(yield* Effect.serviceOption(Path.Path));
    const fs = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));
    const config = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));
    if (path === undefined) return true;
    const home = yield* HostProcess.HomeDirectory;
    const asked = path.resolve(expandHomePath(folder.trim(), home));
    // The deepest folder that exists, with its links resolved, then the rest as asked.
    const real = Effect.fnUntraced(function* (target: string) {
      if (fs === undefined) return target;
      const folders: Array<string> = [];
      for (let folder = target; !folders.includes(folder); folder = path.dirname(folder))
        folders.push(folder);
      for (const folder of folders) {
        const resolved = yield* fs.realPath(folder).pipe(Effect.option);
        if (Option.isSome(resolved))
          return path.join(resolved.value, path.relative(folder, target));
      }
      return target;
    });
    const roots = [
      config?.stateDir,
      config?.baseDir,
      path.join(home, ".t3"),
      path.join(home, ".kin"),
      FENCE_ROOT,
    ].filter((root) => root !== undefined);
    const own =
      caller === undefined
        ? undefined
        : path.join(FENCE_ROOT, "work", agentFenceFolderId(caller, "t"));
    const within = (target: string, root: string) =>
      target === root || target.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`);
    for (const target of new Set([asked, yield* real(asked)])) {
      if (own !== undefined && within(target, own)) continue;
      for (const root of roots)
        if (within(target, root) || within(target, yield* real(root))) return true;
    }
    return false;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Kin couldn't place a folder; treating it as Avalon Flow's own", {
      cause,
    }).pipe(Effect.as(true)),
  ),
);
