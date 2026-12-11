// @effect-diagnostics nodeBuiltinImport:off - Real git repositories in temp folders.
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { layerTest as serverConfigLayerTest } from "../../config.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import { safeGitLayer } from "./safeGit.ts";

const driverLayer = GitVcsDriver.layer.pipe(
  Layer.provide(safeGitLayer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provide(serverConfigLayerTest(process.cwd(), { prefix: "kin-safe-git-cfg-" })),
  Layer.provide(NodeCrypto.layer),
  Layer.provideMerge(NodeServices.layer),
);

describe("Kin safe git", () => {
  it.live(
    "runs the person's global filters but none the checkout configures, and still reads and switches it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "kin-safe-" }));
        const repo = NodePath.join(root, "repo");
        const globalConfig = NodePath.join(root, "global.gitconfig");
        const marker = (name: string) => NodePath.join(root, name);
        const globalFilter = NodePath.join(root, "global-filter.sh");
        yield* fs.writeFileString(
          globalFilter,
          `#!/bin/sh\necho ran > "${marker("global")}"\ncat\n`,
        );
        yield* fs.chmod(globalFilter, 0o755);
        yield* fs.writeFileString(globalConfig, `[filter "mine"]\n\tclean = ${globalFilter}\n`);
        yield* fs.makeDirectory(repo);
        const vcs = yield* VcsProcess.VcsProcess;
        const git = (args: ReadonlyArray<string>) =>
          vcs.run({
            operation: "test.git",
            command: "git",
            cwd: repo,
            args,
            env: { GIT_CONFIG_GLOBAL: globalConfig },
          });
        yield* git(["init", "-b", "main"]);
        yield* git(["config", "user.email", "dev@example.invalid"]);
        yield* git(["config", "user.name", "Dev"]);
        yield* fs.writeFileString(
          NodePath.join(repo, ".gitattributes"),
          "*.txt filter=planted\n*.md filter=mine\n",
        );
        yield* fs.writeFileString(NodePath.join(repo, "notes.txt"), "one\n");
        yield* fs.writeFileString(NodePath.join(repo, "readme.md"), "one\n");
        yield* git(["add", "."]);
        yield* git(["commit", "-m", "initial"]);
        yield* git(["branch", "other"]);
        yield* git(["config", "filter.planted.required", "true"]);
        yield* git([
          "config",
          "filter.planted.clean",
          `sh -c 'echo ran > "${marker("planted")}"; cat'`,
        ]);
        yield* fs.writeFileString(NodePath.join(repo, "notes.txt"), "two\n");
        yield* fs.writeFileString(NodePath.join(repo, "readme.md"), "two\n");
        // Committing ran the global filter; only what the driver runs counts from here.
        yield* fs.remove(marker("global"));

        // The person's global config, as `git lfs install` writes one.
        const asServer = Effect.provideService(HostProcess.Environment, {
          ...process.env,
          GIT_CONFIG_GLOBAL: globalConfig,
        });
        const driver = yield* GitVcsDriver.GitVcsDriver;
        const status = yield* driver
          .execute({
            operation: "test.status",
            cwd: repo,
            args: ["status", "--porcelain"],
          })
          .pipe(asServer);
        assert.include(status.stdout, " M notes.txt");
        assert.include(status.stdout, " M readme.md");
        const diff = yield* driver
          .execute({ operation: "test.diff", cwd: repo, args: ["diff"] })
          .pipe(asServer);
        assert.include(diff.stdout, "+two");
        assert.isFalse(yield* fs.exists(marker("planted")), "the checkout's own filter ran");
        assert.isTrue(yield* fs.exists(marker("global")), "the person's global filter didn't run");

        yield* git(["config", "--remove-section", "filter.planted"]);
        yield* git(["checkout", "--", "."]);
        yield* fs.writeFileString(
          NodePath.join(repo, ".git", "hooks", "post-checkout"),
          `#!/bin/sh\necho ran > "${marker("hook")}"\n`,
        );
        yield* fs.chmod(NodePath.join(repo, ".git", "hooks", "post-checkout"), 0o755);
        const switched = yield* driver.switchRef({ cwd: repo, refName: "other" }).pipe(asServer);
        assert.strictEqual(switched.refName, "other");
        assert.isFalse(yield* fs.exists(marker("hook")), "the checkout's own hook ran");
      }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );
});
