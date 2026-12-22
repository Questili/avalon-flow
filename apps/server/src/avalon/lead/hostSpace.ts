import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { agentFenceFolderId } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { ServerConfig } from "../../config.ts";

/** Where the agent fence keeps its runs; each thread works only in `work/<its folder>`. */
const FENCE_ROOT = "/var/lib/avalon-agent";

/** Where the agent fence's runner is installed. */
const RUNNER_ROOT = "/opt/avalon-agent";
/** The person's sign-ins and settings in their home folder, which no company clone may land in. */
const HOME_SECRETS = [".ssh", ".claude", ".codex", ".config"];

/**
 * Whether a folder a company turn names (a clone's destination) lies in or holds Avalon Flow's own
 * space: the server's data and state, the apps' homes, the fence's root outside the caller's own
 * work folder, the runner's install, or the person's sign-ins. Links are followed as far as the
 * folder exists, and names compare without case where the disk ignores it. Undecidable answers yes.
 */
export const inHostSpace = Effect.fn("AvalonHostSpace.inHostSpace")(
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
    const environment = yield* HostProcess.Environment;
    const roots = [
      config?.stateDir,
      config?.baseDir,
      path.join(home, ".t3"),
      path.join(home, ".avalon"),
      environment.AVALON_HOME?.trim() || undefined,
      environment.T3CODE_HOME?.trim() || undefined,
      // Where a person moved their agents' sign-ins and settings.
      ...["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME"].map(
        (name) => environment[name]?.trim() || undefined,
      ),
      FENCE_ROOT,
      RUNNER_ROOT,
      ...HOME_SECRETS.map((name) => path.join(home, name)),
    ].flatMap((root) => (root === undefined ? [] : [path.resolve(expandHomePath(root, home))]));
    const ownFolder =
      caller === undefined
        ? undefined
        : path.join(FENCE_ROOT, "work", agentFenceFolderId(caller, "t"));
    const own = ownFolder === undefined ? [] : [ownFolder, yield* real(ownFolder)];
    // macOS and Windows disks ignore case by default: `~/.T3` is `~/.t3`.
    const platform = yield* HostProcess.Platform;
    const fold = (folder: string) =>
      platform === "darwin" || platform === "win32" ? folder.toLowerCase() : folder;
    const within = (target: string, root: string) => {
      const [inside, outer] = [fold(target), fold(root)];
      return (
        inside === outer ||
        inside.startsWith(outer.endsWith(path.sep) ? outer : `${outer}${path.sep}`)
      );
    };
    for (const target of new Set([asked, yield* real(asked)])) {
      // A folder that holds a root (`~`, `/`) is Avalon Flow's too, the caller's own included.
      const inside = own.some((folder) => within(target, folder));
      for (const root of roots)
        for (const folder of new Set([root, yield* real(root)]))
          if (within(folder, target) || (!inside && within(target, folder))) return true;
    }
    return false;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't place a folder; treating it as Avalon Flow's own", {
      cause,
    }).pipe(Effect.as(true)),
  ),
);
