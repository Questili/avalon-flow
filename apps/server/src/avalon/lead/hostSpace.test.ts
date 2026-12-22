import { assert, describe, it } from "@effect/vitest";
import { agentFenceFolderId } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { inHostSpace } from "./hostSpace.ts";

const HOME = "/home/avalon";

/** As macOS's disk answers: `/var` is a link to `/private/var`. */
const macDisk = FileSystem.layerNoop({
  realPath: (folder: string) =>
    Effect.succeed(folder === "/var" || folder.startsWith("/var/") ? `/private${folder}` : folder),
});

const place = (
  folder: string,
  options: {
    readonly caller?: string;
    readonly platform?: NodeJS.Platform;
    readonly env?: NodeJS.ProcessEnv;
    readonly disk?: boolean;
  } = {},
) =>
  inHostSpace(options.caller, folder).pipe(
    Effect.provideService(HostProcess.HomeDirectory, HOME),
    Effect.provideService(HostProcess.Platform, options.platform ?? "linux"),
    Effect.provideService(HostProcess.Environment, options.env ?? {}),
    Effect.provide(options.disk === true ? Layer.merge(Path.layer, macDisk) : Path.layer),
  );

describe("Avalon Flow's own space", () => {
  it.effect("holds the apps' homes, the runner and the person's sign-ins", () =>
    Effect.gen(function* () {
      for (const folder of [
        "~/.t3/planted",
        "~/.avalon/x",
        "/opt/avalon-agent/tools",
        "~/.ssh/repo",
        "~/.claude/x",
        "~/.codex",
        "~/.config/gh",
        "/var/lib/avalon-agent/work/other",
      ])
        assert.isTrue(yield* place(folder), folder);
      assert.isFalse(yield* place("~/code/shop"));
      assert.isTrue(yield* place("/srv/avalon/x", { env: { AVALON_HOME: "/srv/avalon" } }));
      assert.isTrue(yield* place("/srv/t3/x", { env: { T3CODE_HOME: "/srv/t3" } }));
      for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME"])
        assert.isTrue(yield* place("/srv/secrets/x", { env: { [name]: "/srv/secrets" } }), name);
    }),
  );

  it.effect("holds every folder above one of its own, the caller's own work folder included", () =>
    Effect.gen(function* () {
      for (const folder of ["~", "/", "/var/lib", "/opt", "/home"])
        assert.isTrue(yield* place(folder), folder);
      const caller = "delegated-1";
      assert.isTrue(yield* place("/var/lib/avalon-agent/work", { caller }));
      assert.isFalse(yield* place("~/code/shop", { caller }));
    }),
  );

  it.effect("ignores case where the disk does", () =>
    Effect.gen(function* () {
      for (const folder of ["~/.T3/planted", "~/.AVALON/planted", "~/.SSH/x"])
        assert.isTrue(yield* place(folder, { platform: "darwin" }), folder);
      assert.isFalse(yield* place("~/.T3/planted", { platform: "linux" }));
    }),
  );

  it.effect("leaves the caller its own work folder, through a link too", () =>
    Effect.gen(function* () {
      const caller = "delegated-1";
      const own = `/var/lib/avalon-agent/work/${agentFenceFolderId(caller, "t")}`;
      assert.isFalse(yield* place(`${own}/repo`, { caller }));
      assert.isFalse(yield* place(`/private${own}/repo`, { caller, disk: true }));
      assert.isTrue(yield* place(`/private${own}/repo`, { caller: "someone-else", disk: true }));
    }),
  );
});
