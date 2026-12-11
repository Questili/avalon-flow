// @effect-diagnostics nodeBuiltinImport:off - Real git repositories in temp folders.
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { layerTest as serverConfigLayerTest } from "../../config.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import { kinSafeGit, repositoryOverrides, safeGitLayer, subcommandAt } from "./safeGit.ts";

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

  it("finds the subcommand past every option that takes a value", () => {
    for (const option of ["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--config-env"])
      assert.strictEqual(subcommandAt([option, "status", "diff"]), 2, option);
    assert.strictEqual(subcommandAt(["--git-dir=x", "--no-pager", "log"]), 2);
  });

  it("replaces what the checkout set with the person's own, or with nothing that runs", () => {
    const entry = (scope: string, key: string, value: string) => ({
      scope,
      origin: "file:x",
      key,
      value,
    });
    const settings = repositoryOverrides([
      entry("global", "credential.helper", "store"),
      entry("local", "credential.helper", "!evil"),
      entry("global", "filter.lfs.clean", "git-lfs clean -- %f"),
      entry("local", "filter.lfs.clean", "evil"),
      entry("local", "filter.planted.smudge", "evil"),
      entry("worktree", "core.sshcommand", "evil"),
      entry("local", "hook.pre-commit.command", "evil"),
      entry("local", "merge.ours.driver", "evil"),
      entry("local", "remote.origin.uploadpack", "evil"),
      entry("local", "gpg.ssh.program", "evil"),
      entry("local", "diff.planted.textconv", "evil"),
      entry("local", "user.name", "Dev"),
    ]);
    assert.deepStrictEqual(settings, [
      ["credential.helper", ""],
      ["credential.helper", "store"],
      ["filter.lfs.clean", "git-lfs clean -- %f"],
      ["filter.planted.smudge", ""],
      ["core.sshcommand", ""],
      ["hook.pre-commit.enabled", "false"],
      ["merge.ours.driver", ""],
      ["remote.origin.uploadpack", "git-upload-pack"],
      ["gpg.ssh.program", "ssh-keygen"],
      ["diff.planted.textconv", "cat"],
      ["filter.planted.required", "false"],
    ]);
  });

  it.live(
    "reads a checkout's config once until a file it came from changes, and fails when it can't",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "kin-safe-" }));
        const vcs = yield* VcsProcess.VcsProcess;
        yield* vcs.run({ operation: "test.git", command: "git", cwd: root, args: ["init", "-q"] });
        yield* fs.writeFileString(NodePath.join(root, "extra.cfg"), "");
        yield* vcs.run({
          operation: "test.git",
          command: "git",
          cwd: root,
          args: ["config", "include.path", "../extra.cfg"],
        });
        // Files changed in the last moments are read again every time, so these are older.
        // In seconds, as Node reads a number.
        const past = ((yield* Clock.currentTimeMillis) - 60_000) / 1000;
        for (const file of [
          NodePath.join(root, ".git", "config"),
          NodePath.join(root, "extra.cfg"),
        ])
          yield* fs.utimes(file, past, past);
        const safe = yield* kinSafeGit.pipe(Effect.provide(safeGitLayer));
        const platform = yield* HostProcess.Platform;
        let reads = 0;
        // Only this checkout's config: the host's own may have changed moments ago.
        const host = { HOME: root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
        const list = (call: { readonly args: ReadonlyArray<string>; readonly cwd: string }) =>
          vcs
            .run({
              operation: "test.list",
              command: "git",
              cwd: call.cwd,
              args: call.args,
              env: host,
            })
            .pipe(Effect.map((output) => (reads++, output.stdout)));
        const status = () => safe.env({ args: ["status"], cwd: root }, host, platform, list);
        yield* status();
        yield* status();
        assert.strictEqual(reads, 1);
        // An included file that held nothing when first read still counts.
        yield* fs.writeFileString(
          NodePath.join(root, "extra.cfg"),
          '[core]\n\tsshCommand = "evil"\n',
        );
        const env = yield* status();
        assert.strictEqual(reads, 2);
        assert.include(Object.values(env), "core.sshcommand");
        const failed = yield* safe
          .env({ args: ["-C", "missing", "status"], cwd: root }, {}, platform, list)
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(failed));
      }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("leaves a checkout's own ssh command, credential helper and diff driver unrun", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "kin-safe-" }));
      const repo = NodePath.join(root, "repo");
      const marker = NodePath.join(root, "ran");
      const plain = yield* VcsProcess.VcsProcess;
      const git = (args: ReadonlyArray<string>) =>
        plain.run({
          operation: "test.git",
          command: "git",
          cwd: repo,
          args,
          env: { GIT_CONFIG_GLOBAL: NodePath.join(root, "none") },
        });
      yield* fs.makeDirectory(repo);
      yield* git(["init", "-q", "-b", "main"]);
      yield* git(["config", "user.email", "dev@example.invalid"]);
      yield* git(["config", "user.name", "Dev"]);
      yield* fs.writeFileString(NodePath.join(repo, ".gitattributes"), "*.txt diff=planted\n");
      yield* fs.writeFileString(NodePath.join(repo, "a.txt"), "one\n");
      yield* git(["add", "."]);
      yield* git(["commit", "-qm", "initial"]);
      const evil = `sh -c 'touch "${marker}"; cat "$1"' -`;
      yield* git(["config", "diff.planted.textconv", evil]);
      yield* git(["config", "core.sshCommand", `touch "${marker}"`]);
      yield* git(["config", "credential.helper", `!touch "${marker}"`]);
      yield* git(["remote", "add", "origin", "ssh://example.invalid/repo.git"]);
      yield* fs.writeFileString(NodePath.join(repo, "a.txt"), "two\n");

      // The server's own VcsProcess, built with the switch on.
      const safe = yield* VcsProcess.make.pipe(
        Effect.provide(Layer.merge(safeGitLayer, ProcessRunner.layer)),
      );
      const run = (args: ReadonlyArray<string>) =>
        safe.run({
          operation: "test.safe",
          command: "git",
          cwd: repo,
          args,
          allowNonZeroExit: true,
          env: { GIT_CONFIG_GLOBAL: NodePath.join(root, "none"), GIT_TERMINAL_PROMPT: "0" },
        });
      const diff = yield* run(["diff"]);
      assert.include(diff.stdout, "+two");
      yield* run(["log", "-p", "-1"]);
      yield* run(["blame", "a.txt"]);
      yield* run(["ls-remote", "origin"]);
      assert.isFalse(yield* fs.exists(marker), "the checkout's own command ran");
      // Without the switch, the same checkout's driver runs: the test sees what it guards.
      yield* git(["diff"]);
      assert.isTrue(yield* fs.exists(marker));
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );
});
