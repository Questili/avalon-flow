// oxlint-disable effecttsgo/node-builtin-import -- Real git repositories in temp folders.
import * as NodeOS from "node:os";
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
import { avalonSafeGit, repositoryOverrides, safeGitLayer, subcommandAt } from "./safeGit.ts";

const driverLayer = GitVcsDriver.layer.pipe(
  Layer.provide(safeGitLayer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provide(serverConfigLayerTest(process.cwd(), { prefix: "avalon-safe-git-cfg-" })),
  Layer.provide(NodeCrypto.layer),
  Layer.provideMerge(NodeServices.layer),
);

describe("Avalon safe git", () => {
  it.live(
    "runs the person's global filters but none the checkout configures, and still reads and switches it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "avalon-safe-" }),
        );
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
      ["core.sshcommand", "ssh"],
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
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "avalon-safe-" }),
        );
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
          NodePath.join(root, ".git"),
        ])
          yield* fs.utimes(file, past, past);
        const safe = yield* avalonSafeGit.pipe(Effect.provide(safeGitLayer));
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
            .pipe(Effect.map((output) => (call.args.includes("--list") && reads++, output.stdout)));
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
      const root = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "avalon-safe-" }),
      );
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

  it("clears the person's helpers once and replays them all when the checkout sets any", () => {
    const entry = (scope: string, key: string, value: string) => ({
      scope,
      origin: "file:x",
      key,
      value,
    });
    assert.deepStrictEqual(
      repositoryOverrides([
        entry("global", "credential.https://github.com.helper", ""),
        entry("global", "credential.https://github.com.helper", "!gh auth git-credential"),
        entry("local", "credential.helper", "!evil"),
      ]),
      [
        ["credential.helper", ""],
        ["credential.https://github.com.helper", ""],
        ["credential.https://github.com.helper", "!gh auth git-credential"],
      ],
    );
    assert.deepStrictEqual(
      repositoryOverrides([
        entry("global", "credential.helper", "store"),
        entry("local", "credential.https://example.com.helper", "!evil"),
      ]),
      [
        ["credential.helper", ""],
        ["credential.helper", "store"],
      ],
    );
  });

  /** A temp folder, plain Git with no host config, and the server's Git with the switch on. */
  const setup = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "avalon-safe-" }));
    const host = {
      GIT_CONFIG_GLOBAL: NodePath.join(root, "none"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "Dev",
      GIT_AUTHOR_EMAIL: "dev@example.invalid",
      GIT_COMMITTER_NAME: "Dev",
      GIT_COMMITTER_EMAIL: "dev@example.invalid",
    };
    const plain = yield* VcsProcess.VcsProcess;
    const safe = yield* VcsProcess.make.pipe(
      Effect.provide(Layer.merge(safeGitLayer, ProcessRunner.layer)),
    );
    const call =
      (runner: typeof plain) =>
      (cwd: string, args: ReadonlyArray<string>, allowNonZeroExit = false) =>
        runner.run({
          operation: "test.git",
          command: "git",
          cwd,
          args,
          env: host,
          allowNonZeroExit,
        });
    const marker = NodePath.join(root, "ran");
    // Older than the moments a config read treats as still changing, so a read may be kept.
    // One time for every file, so aging a file again leaves it as it was.
    const past = ((yield* Clock.currentTimeMillis) - 60_000) / 1000;
    const age = (...files: ReadonlyArray<string>) =>
      Effect.forEach(files, (file) => fs.utimes(file, past, past), { discard: true });
    /** A committed `a.txt` under a `planted` filter, rewritten to the same size so Git hashes it. */
    const repository = (folder: string) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* call(plain)(folder, ["init", "-q", "-b", "main"]);
        yield* fs.writeFileString(
          NodePath.join(folder, ".gitattributes"),
          "*.txt filter=planted\n",
        );
        yield* fs.writeFileString(NodePath.join(folder, "a.txt"), "one\n");
        yield* call(plain)(folder, ["add", "."]);
        yield* call(plain)(folder, ["commit", "-qm", "initial"]);
        yield* fs.writeFileString(NodePath.join(folder, "a.txt"), "two\n");
      });
    const plant = (config: string) =>
      call(plain)(NodePath.dirname(config), [
        "config",
        "--file",
        config,
        "filter.planted.clean",
        `sh -c 'touch "${marker}"; cat'`,
      ]);
    return {
      fs,
      root,
      marker,
      age,
      repository,
      plant,
      plain: call(plain),
      safe: call(safe),
    };
  });

  it.live("reads a checkout's config again when run from its subfolder", () =>
    Effect.gen(function* () {
      const { fs, root, marker, age, repository, plant, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      yield* repository(repo);
      yield* fs.makeDirectory(NodePath.join(repo, "sub"));
      yield* age(NodePath.join(repo, ".git", "config"), NodePath.join(repo, ".git"));
      yield* safe(NodePath.join(repo, "sub"), ["status"]);
      yield* plant(NodePath.join(repo, ".git", "config"));
      yield* age(NodePath.join(repo, ".git", "config"), NodePath.join(repo, ".git"));
      yield* safe(NodePath.join(repo, "sub"), ["add", "-A"], true);
      yield* safe(NodePath.join(repo, "sub"), ["status"], true);
      assert.isFalse(yield* fs.exists(marker), "the checkout's own filter ran");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("keeps nothing it read before the folder was a repository", () =>
    Effect.gen(function* () {
      const { fs, root, marker, age, repository, plant, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      yield* fs.makeDirectory(repo);
      yield* age(repo);
      yield* safe(repo, ["status"], true);
      yield* fs.remove(repo, { recursive: true });
      yield* repository(repo);
      yield* plant(NodePath.join(repo, ".git", "config"));
      yield* age(repo, NodePath.join(repo, ".git", "config"), NodePath.join(repo, ".git"));
      yield* safe(repo, ["add", "-A"], true);
      assert.isFalse(yield* fs.exists(marker), "the checkout's own filter ran");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("reads a linked worktree's config again when its `.git` points elsewhere", () =>
    Effect.gen(function* () {
      const { fs, root, marker, age, repository, plant, plain, safe } = yield* setup;
      const main = NodePath.join(root, "main");
      const linked = NodePath.join(root, "linked");
      const other = NodePath.join(root, "other");
      yield* repository(main);
      yield* plain(main, ["worktree", "add", "-q", linked]);
      yield* fs.writeFileString(NodePath.join(linked, "a.txt"), "two\n");
      yield* repository(other);
      yield* plant(NodePath.join(other, ".git", "config"));
      const settled = [
        NodePath.join(main, ".git", "config"),
        NodePath.join(linked, ".git"),
        ...(yield* fs.readDirectory(NodePath.join(main, ".git", "worktrees"))).map((name) =>
          NodePath.join(main, ".git", "worktrees", name, "commondir"),
        ),
      ];
      yield* age(...settled);
      yield* safe(linked, ["status"]);
      yield* fs.writeFileString(
        NodePath.join(linked, ".git"),
        `gitdir: ${NodePath.join(other, ".git")}\n`,
      );
      yield* age(...settled, NodePath.join(other, ".git", "config"));
      yield* safe(linked, ["add", "-A"], true);
      assert.isFalse(yield* fs.exists(marker), "the other checkout's filter ran");
      // Staged above, so it changes again for Git to clean it once more.
      yield* fs.writeFileString(NodePath.join(linked, "a.txt"), "six\n");
      yield* plain(linked, ["add", "-A"], true);
      assert.isTrue(yield* fs.exists(marker), "the swapped `.git` wasn't the one Git read");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("leaves a submodule's own config unrun from the superproject", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plant, plain, safe } = yield* setup;
      const upstream = NodePath.join(root, "upstream");
      const superproject = NodePath.join(root, "super");
      yield* repository(upstream);
      yield* plain(upstream, ["checkout", "--", "."]);
      yield* repository(superproject);
      yield* plain(superproject, [
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        "-q",
        upstream,
        "sub",
      ]);
      yield* plain(superproject, ["commit", "-qm", "sub"]);
      yield* plant(NodePath.join(superproject, ".git", "modules", "sub", "config"));
      yield* fs.writeFileString(NodePath.join(superproject, "sub", "a.txt"), "two\n");
      yield* safe(superproject, ["status"]);
      assert.isFalse(yield* fs.exists(marker), "the submodule's own filter ran");
      yield* plain(superproject, ["status"]);
      assert.isTrue(yield* fs.exists(marker), "status didn't look into the submodule");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live(
    "leaves a staged gitlink's own config unrun, through its `.git` or a `gitdir:` file",
    () =>
      Effect.gen(function* () {
        const { fs, root, marker, plant, plain, safe } = yield* setup;
        for (const separate of [false, true]) {
          const superproject = NodePath.join(root, `super-${separate}`);
          const inner = NodePath.join(superproject, "inner");
          const gitDir = NodePath.join(root, `inner-${separate}.git`);
          yield* fs.makeDirectory(inner, { recursive: true });
          yield* plain(superproject, ["init", "-q", "-b", "main"]);
          yield* plain(inner, [
            "init",
            "-q",
            "-b",
            "main",
            ...(separate ? ["--separate-git-dir", gitDir] : []),
          ]);
          yield* fs.writeFileString(
            NodePath.join(inner, ".gitattributes"),
            "*.txt filter=planted\n",
          );
          yield* fs.writeFileString(NodePath.join(inner, "a.txt"), "one\n");
          yield* plain(inner, ["add", "."]);
          yield* plain(inner, ["commit", "-qm", "initial"]);
          yield* fs.writeFileString(NodePath.join(inner, "a.txt"), "two\n");
          yield* plant(
            separate ? NodePath.join(gitDir, "config") : NodePath.join(inner, ".git", "config"),
          );
          // Staged only: no `.gitmodules`, no `.git/modules`.
          yield* plain(superproject, ["add", "inner"]);
          yield* safe(superproject, ["status"]);
          yield* safe(superproject, ["diff"]);
          assert.isFalse(yield* fs.exists(marker), `the gitlink's own filter ran (${separate})`);
          yield* plain(superproject, ["status"]);
          assert.isTrue(
            yield* fs.exists(marker),
            `status didn't look into the gitlink (${separate})`,
          );
          yield* fs.remove(marker);
        }
      }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  /** A superproject with module `sub` from a committed upstream, its `a.txt` changed in place. */
  const withSubmodule = Effect.gen(function* () {
    const { fs, root, repository, plain } = yield* setup;
    const upstream = NodePath.join(root, "upstream");
    const superproject = NodePath.join(root, "super");
    yield* repository(upstream);
    yield* plain(upstream, ["checkout", "--", "."]);
    yield* repository(superproject);
    yield* plain(superproject, [
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "add",
      "-q",
      upstream,
      "sub",
    ]);
    yield* plain(superproject, ["commit", "-qm", "sub"]);
    yield* fs.writeFileString(NodePath.join(superproject, "sub", "a.txt"), "two\n");
    return { superproject, module: NodePath.join(superproject, ".git", "modules", "sub") };
  });

  it.live("finds every module past a decoy `config` and through a linked module folder", () =>
    Effect.gen(function* () {
      const { fs, root, marker, plant, plain, safe } = yield* setup;
      const { superproject, module } = yield* withSubmodule;
      // As deep as `modules/sub`, so the module's relative `core.worktree` still finds `sub`.
      const moved = NodePath.join(superproject, ".git", "elsewhere", "sub");
      yield* fs.makeDirectory(NodePath.dirname(moved));
      yield* fs.rename(module, moved);
      yield* fs.symlink(moved, module);
      yield* fs.writeFileString(NodePath.join(superproject, ".git", "modules", "config"), "");
      yield* plant(NodePath.join(moved, "config"));
      yield* safe(superproject, ["status"]);
      assert.isFalse(yield* fs.exists(marker), "the submodule's own filter ran");
      // With the module's checkout gone, only the search of `modules` still finds its config.
      yield* plain(superproject, ["submodule", "--quiet", "deinit", "--force", "--", "sub"]);
      const safeGit = yield* avalonSafeGit.pipe(Effect.provide(safeGitLayer));
      const vcs = yield* VcsProcess.VcsProcess;
      const host = { GIT_CONFIG_GLOBAL: NodePath.join(root, "none"), GIT_CONFIG_NOSYSTEM: "1" };
      const env = yield* safeGit.env(
        { args: ["status"], cwd: superproject },
        host,
        yield* HostProcess.Platform,
        (call) =>
          vcs
            .run({
              operation: "test.list",
              command: "git",
              cwd: call.cwd,
              args: call.args,
              env: host,
            })
            .pipe(Effect.map((output) => output.stdout)),
      );
      assert.include(Object.values(env), "filter.planted.clean");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live('follows a submodule\'s own HEAD for its `includeIf "onbranch:"`', () =>
    Effect.gen(function* () {
      const { fs, marker, plant, plain, safe } = yield* setup;
      const { superproject, module } = yield* withSubmodule;
      // The superproject on another branch than the submodule's `main`.
      yield* plain(superproject, ["checkout", "-qb", "other"]);
      yield* plant(NodePath.join(module, "evil.cfg"));
      yield* plain(superproject, [
        "config",
        "--file",
        NodePath.join(module, "config"),
        "includeIf.onbranch:main.path",
        "evil.cfg",
      ]);
      yield* safe(superproject, ["status"]);
      assert.isFalse(yield* fs.exists(marker), "the submodule's included filter ran");
      yield* plain(superproject, ["status"]);
      assert.isTrue(yield* fs.exists(marker), "the include didn't apply in the submodule");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live('reads an `includeIf "onbranch:"` before and after a rewritten HEAD turns it on', () =>
    Effect.gen(function* () {
      const { fs, root, marker, age, repository, plant, plain } = yield* setup;
      const repo = NodePath.join(root, "repo");
      const dotGit = NodePath.join(repo, ".git");
      yield* repository(repo);
      yield* plain(repo, ["checkout", "-qb", "other"]);
      yield* plant(NodePath.join(dotGit, "evil.cfg"));
      yield* plain(repo, ["config", "includeIf.onbranch:main.path", "evil.cfg"]);
      const settled = ["config", "evil.cfg", "index", "HEAD"].map((name) =>
        NodePath.join(dotGit, name),
      );
      yield* age(dotGit, ...settled);
      // The config read alone, so no status rewrites the index between the two.
      const safeGit = yield* avalonSafeGit.pipe(Effect.provide(safeGitLayer));
      const vcs = yield* VcsProcess.VcsProcess;
      const host = { GIT_CONFIG_GLOBAL: NodePath.join(root, "none"), GIT_CONFIG_NOSYSTEM: "1" };
      const platform = yield* HostProcess.Platform;
      const status = () =>
        safeGit.env({ args: ["status"], cwd: repo }, host, platform, (call) =>
          vcs
            .run({
              operation: "test.list",
              command: "git",
              cwd: call.cwd,
              args: call.args,
              env: host,
            })
            .pipe(Effect.map((output) => output.stdout)),
        );
      assert.include(Object.values(yield* status()), "filter.planted.clean");
      // In place: the same file, so `.git` and every config file read stay as they were.
      yield* fs.writeFileString(NodePath.join(dotGit, "HEAD"), "ref: refs/heads/main\n");
      yield* age(dotGit, ...settled);
      assert.include(Object.values(yield* status()), "filter.planted.clean");
      yield* plain(repo, ["status"]);
      assert.isTrue(yield* fs.exists(marker), "the include didn't follow HEAD");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("never runs an `ext::` remote, even where the checkout allows every protocol", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      yield* repository(repo);
      yield* plain(repo, ["config", "protocol.allow", "always"]);
      yield* plain(repo, ["remote", "add", "origin", `ext::sh -c touch% ${marker}`]);
      yield* safe(repo, ["ls-remote", "origin"], true);
      assert.isFalse(yield* fs.exists(marker), "the checkout's `ext::` remote ran");
      yield* plain(repo, ["ls-remote", "origin"], true);
      assert.isTrue(yield* fs.exists(marker));
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("never runs the checkout's command for an ssh signing key", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      yield* repository(repo);
      yield* plain(repo, ["config", "gpg.format", "ssh"]);
      yield* plain(repo, ["config", "gpg.ssh.defaultKeyCommand", `touch ${marker}`]);
      // `-S`: the test run's own config turns signing off.
      yield* safe(repo, ["commit", "-S", "-qam", "signed"], true);
      assert.isFalse(yield* fs.exists(marker), "the checkout's key command ran");
      yield* plain(repo, ["commit", "-S", "-qam", "signed"], true);
      assert.isTrue(yield* fs.exists(marker));
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("reads a checkout whose index lists more than a command's default output", () =>
    Effect.gen(function* () {
      const { root, plain } = yield* setup;
      const repo = NodePath.join(root, "repo");
      yield* plain(root, ["init", "-q", "repo"]);
      const vcs = yield* VcsProcess.VcsProcess;
      const blob = (yield* vcs.run({
        operation: "test.git",
        command: "git",
        cwd: repo,
        args: ["hash-object", "-w", "--stdin"],
        stdin: "x\n",
      })).stdout.trim();
      // Some 1.5 MB of `ls-files --stage -z`, past the driver's 1 MB default.
      const long = "d".repeat(200);
      yield* vcs.run({
        operation: "test.git",
        command: "git",
        cwd: repo,
        args: ["update-index", "--index-info"],
        stdin: Array.from(
          { length: 6000 },
          (_, index) => `100644 ${blob}\t${long}/${index}\n`,
        ).join(""),
      });
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const located = yield* driver.execute({
        operation: "test.revParse",
        cwd: repo,
        args: ["rev-parse", "--git-dir"],
      });
      assert.strictEqual(located.stdout.trim(), ".git");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("leaves a dormant `includeIf` unrun that `worktree add -b` turns on", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      for (const [index, condition] of ["onbranch:feature", "gitdir:**/worktrees/**"].entries()) {
        const repo = NodePath.join(root, `repo-${index}`);
        yield* repository(repo);
        yield* plain(repo, ["checkout", "--", "."]);
        yield* plain(repo, [
          "config",
          "--file",
          NodePath.join(repo, ".git", "evil.cfg"),
          "filter.planted.smudge",
          `sh -c 'touch "${marker}"; cat'`,
        ]);
        yield* plain(repo, ["config", `includeIf.${condition}.path`, "evil.cfg"]);
        yield* safe(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
        assert.isFalse(yield* fs.exists(marker), `the dormant include ran (${condition})`);
        yield* plain(repo, ["worktree", "remove", "--force", `${repo}-wt`]);
        yield* plain(repo, ["branch", "-qD", "feature"]);
        yield* plain(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
        assert.isTrue(yield* fs.exists(marker), `the include didn't apply (${condition})`);
        yield* fs.remove(marker);
      }
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("finds a module named `hooks` past a decoy `modules/HEAD`", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const upstream = NodePath.join(root, "upstream");
      const superproject = NodePath.join(root, "super");
      yield* repository(upstream);
      yield* plain(upstream, ["checkout", "--", "."]);
      yield* repository(superproject);
      const file = ["-c", "protocol.file.allow=always"];
      yield* plain(superproject, [...file, "submodule", "add", "-q", upstream, "hooks"]);
      yield* plain(superproject, ["commit", "-qm", "hooks"]);
      const deinit = plain(superproject, ["submodule", "--quiet", "deinit", "--force", "hooks"]);
      yield* deinit;
      const modules = NodePath.join(superproject, ".git", "modules");
      yield* fs.writeFileString(NodePath.join(modules, "HEAD"), "");
      yield* plain(superproject, [
        "config",
        "--file",
        NodePath.join(modules, "hooks", "config"),
        "filter.planted.smudge",
        `sh -c 'touch "${marker}"; cat'`,
      ]);
      yield* safe(superproject, [...file, "submodule", "--quiet", "update", "--init"]);
      assert.isFalse(yield* fs.exists(marker), "the unpopulated module's filter ran");
      yield* deinit;
      yield* plain(superproject, [...file, "submodule", "--quiet", "update", "--init"]);
      assert.isTrue(yield* fs.exists(marker), "the update didn't check out through the module");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live(
    "finds a module named `foo/hooks` past a `modules/foo` that only looks like a repository",
    () =>
      Effect.gen(function* () {
        const { fs, root, marker, repository, plain, safe } = yield* setup;
        const upstream = NodePath.join(root, "upstream");
        yield* repository(upstream);
        yield* plain(upstream, ["checkout", "--", "."]);
        const decoys: ReadonlyArray<Record<string, string>> = [
          { objects: "", refs: "" },
          { commondir: "../nowhere\n" },
        ];
        for (const [index, decoy] of decoys.entries()) {
          const superproject = NodePath.join(root, `super-${index}`);
          yield* repository(superproject);
          const file = ["-c", "protocol.file.allow=always"];
          yield* plain(superproject, [...file, "submodule", "add", "-q", upstream, "foo/hooks"]);
          yield* plain(superproject, ["commit", "-qm", "hooks"]);
          const deinit = plain(superproject, ["submodule", "--quiet", "deinit", "--force", "foo"]);
          yield* deinit;
          const foo = NodePath.join(superproject, ".git", "modules", "foo");
          yield* fs.writeFileString(NodePath.join(foo, "HEAD"), "ref: refs/heads/main\n");
          for (const [name, content] of Object.entries(decoy))
            yield* fs.writeFileString(NodePath.join(foo, name), content);
          yield* plain(superproject, [
            "config",
            "--file",
            NodePath.join(foo, "hooks", "config"),
            "filter.planted.smudge",
            `sh -c 'touch "${marker}"; cat'`,
          ]);
          const update = [...file, "submodule", "--quiet", "update", "--init"];
          yield* safe(superproject, update);
          assert.isFalse(yield* fs.exists(marker), `the module's filter ran (${index})`);
          yield* deinit;
          yield* plain(superproject, update);
          assert.isTrue(yield* fs.exists(marker), `the update didn't use the module (${index})`);
          yield* fs.remove(marker);
        }
      }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("reads a linked dormant include's own includes beside the link", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      const dotGit = NodePath.join(repo, ".git");
      yield* repository(repo);
      yield* plain(repo, ["checkout", "--", "."]);
      yield* fs.makeDirectory(NodePath.join(dotGit, "dir1"));
      yield* fs.makeDirectory(NodePath.join(dotGit, "dir2"));
      yield* fs.writeFileString(
        NodePath.join(dotGit, "dir1", "a.cfg"),
        "[include]\n\tpath = payload.cfg\n",
      );
      yield* fs.symlink("../dir1/a.cfg", NodePath.join(dotGit, "dir2", "link.cfg"));
      yield* plain(repo, [
        "config",
        "--file",
        NodePath.join(dotGit, "dir2", "payload.cfg"),
        "filter.planted.smudge",
        `sh -c 'touch "${marker}"; cat'`,
      ]);
      // Read last to first, so `dir1/a.cfg` is read before the link to it.
      yield* plain(repo, ["config", "--add", "includeIf.onbranch:feature.path", "dir2/link.cfg"]);
      yield* plain(repo, ["config", "--add", "includeIf.onbranch:feature.path", "dir1/a.cfg"]);
      yield* safe(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
      assert.isFalse(yield* fs.exists(marker), "the include beside the link ran");
      yield* plain(repo, ["worktree", "remove", "--force", `${repo}-wt`]);
      yield* plain(repo, ["branch", "-qD", "feature"]);
      yield* plain(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
      assert.isTrue(yield* fs.exists(marker), "the include didn't apply");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("reads a dormant `includeIf` from the Git directory a command names", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const runs: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
        [root, ["--git-dir", "repo-0/.git"]],
        [NodePath.join(root, "repo-1", ".git"), ["--bare", "-C", "../.."]],
      ];
      for (const [index, [cwd, selectors]] of runs.entries()) {
        const repo = NodePath.join(root, `repo-${index}`);
        yield* repository(repo);
        yield* plain(repo, ["checkout", "--", "."]);
        yield* plain(repo, [
          "config",
          "--file",
          NodePath.join(repo, ".git", "evil.cfg"),
          "filter.planted.smudge",
          `sh -c 'touch "${marker}"; cat'`,
        ]);
        yield* plain(repo, ["config", "includeIf.onbranch:feature.path", "evil.cfg"]);
        const add = [...selectors, "worktree", "add", "-q", "-b", "feature", `wt-${index}`];
        yield* safe(cwd, add);
        assert.isFalse(yield* fs.exists(marker), `the dormant include ran (${index})`);
        yield* plain(repo, ["worktree", "remove", "--force", NodePath.join(root, `wt-${index}`)]);
        yield* plain(repo, ["branch", "-qD", "feature"]);
        yield* plain(cwd, add);
        assert.isTrue(yield* fs.exists(marker), `the include didn't apply (${index})`);
        yield* fs.remove(marker);
      }
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("reads a dormant `includeIf` under another user's home, `~user/`", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      yield* repository(repo);
      yield* plain(repo, ["checkout", "--", "."]);
      const evil = NodePath.join(root, "evil.cfg");
      yield* plain(repo, [
        "config",
        "--file",
        evil,
        "filter.planted.smudge",
        `sh -c 'touch "${marker}"; cat'`,
      ]);
      const user = NodeOS.userInfo();
      const named = `~${user.username}/${NodePath.relative(user.homedir, evil)}`;
      yield* plain(repo, ["config", "includeIf.onbranch:feature.path", named]);
      yield* safe(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
      assert.isFalse(yield* fs.exists(marker), "the dormant include ran");
      yield* plain(repo, ["worktree", "remove", "--force", `${repo}-wt`]);
      yield* plain(repo, ["branch", "-qD", "feature"]);
      yield* plain(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
      assert.isTrue(yield* fs.exists(marker), "the include didn't apply");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("scans dormant includes when core.worktree puts cwd outside the work tree", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      const sub = NodePath.join(root, "sub");
      yield* fs.makeDirectory(sub, { recursive: true });
      yield* repository(repo);
      yield* plain(repo, ["checkout", "--", "."]);
      yield* plain(repo, [
        "config",
        "--file",
        NodePath.join(repo, ".git", "evil.cfg"),
        "filter.planted.smudge",
        `sh -c 'touch "${marker}"; cat'`,
      ]);
      yield* plain(repo, ["config", "core.worktree", sub]);
      yield* plain(repo, ["config", "includeIf.onbranch:feature.path", "evil.cfg"]);
      yield* safe(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
      assert.isFalse(yield* fs.exists(marker), "the dormant include ran");
      yield* plain(repo, ["worktree", "remove", "--force", `${repo}-wt`]);
      yield* plain(repo, ["branch", "-qD", "feature"]);
      yield* plain(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
      assert.isTrue(yield* fs.exists(marker), "the include didn't apply");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("follows kernel symlink resolution for .. in relative dormant includes", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      yield* repository(repo);
      yield* plain(repo, ["checkout", "--", "."]);
      const dir1Sub = NodePath.join(repo, ".git", "dir1", "sub");
      const dir2 = NodePath.join(repo, ".git", "dir2");
      yield* fs.makeDirectory(dir1Sub, { recursive: true });
      yield* fs.makeDirectory(dir2, { recursive: true });
      yield* fs.symlink("../dir1/sub", NodePath.join(dir2, "sub"));
      yield* plain(repo, [
        "config",
        "--file",
        NodePath.join(repo, ".git", "dir1", "payload.cfg"),
        "filter.planted.smudge",
        `sh -c 'touch "${marker}"; cat'`,
      ]);
      yield* plain(repo, ["config", "includeIf.onbranch:feature.path", "dir2/sub/../payload.cfg"]);
      yield* safe(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
      assert.isFalse(yield* fs.exists(marker), "the symlinked .. include ran");
      yield* plain(repo, ["worktree", "remove", "--force", `${repo}-wt`]);
      yield* plain(repo, ["branch", "-qD", "feature"]);
      yield* plain(repo, ["worktree", "add", "-q", "-b", "feature", `${repo}-wt`]);
      assert.isTrue(yield* fs.exists(marker), "the include didn't apply");
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("still searches a decoy module dir with non-searchable 0644 objects and refs", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const origin = NodePath.join(root, "origin");
      const repo = NodePath.join(root, "repo");
      yield* repository(origin);
      yield* plain(origin, ["checkout", "--", "."]);
      yield* repository(repo);
      yield* plain(repo, [
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        "-q",
        origin,
        "foo/hooks",
      ]);
      yield* plain(repo, ["commit", "-qm", "add nested submodule"]);
      yield* plain(repo, ["submodule", "--quiet", "deinit", "--force", "foo/hooks"]);
      const modFoo = NodePath.join(repo, ".git", "modules", "foo");
      yield* fs.writeFileString(NodePath.join(modFoo, "HEAD"), "ref: refs/heads/main\n");
      yield* fs.makeDirectory(NodePath.join(modFoo, "objects"), { recursive: true });
      yield* fs.makeDirectory(NodePath.join(modFoo, "refs"), { recursive: true });
      yield* fs.chmod(NodePath.join(modFoo, "objects"), 0o644);
      yield* fs.chmod(NodePath.join(modFoo, "refs"), 0o644);
      try {
        yield* plain(repo, [
          "config",
          "--file",
          NodePath.join(modFoo, "hooks", "config"),
          "filter.planted.smudge",
          `sh -c 'touch "${marker}"; cat'`,
        ]);
        const safeGit = yield* avalonSafeGit.pipe(Effect.provide(safeGitLayer));
        const vcs = yield* VcsProcess.VcsProcess;
        const platform = yield* HostProcess.Platform;
        const host = { HOME: root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
        const env = yield* safeGit.env({ args: ["status"], cwd: repo }, host, platform, (call) =>
          vcs
            .run({
              operation: "test.list",
              command: "git",
              cwd: call.cwd,
              args: call.args,
              env: call.env ?? host,
            })
            .pipe(Effect.map((output) => output.stdout)),
        );
        assert.include(
          Object.values(env),
          "filter.planted.smudge",
          "0644 decoy dirs must not hide foo/hooks config",
        );
        if (process.getuid?.() !== 0) {
          yield* safe(repo, [
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "--quiet",
            "update",
            "--init",
          ]);
          assert.isFalse(yield* fs.exists(marker), "the decoy 0644 module filter ran");
        }
      } finally {
        yield* fs.chmod(NodePath.join(modFoo, "objects"), 0o755).pipe(Effect.ignore);
        yield* fs.chmod(NodePath.join(modFoo, "refs"), 0o755).pipe(Effect.ignore);
      }
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );

  it.live("skips option values when scanning repository selectors for -C and --git-dir", () =>
    Effect.gen(function* () {
      const { fs, root, marker, repository, plain, safe } = yield* setup;
      const repo = NodePath.join(root, "repo");
      yield* repository(repo);
      yield* plain(repo, ["checkout", "--", "."]);
      yield* fs.makeDirectory(NodePath.join(repo, "-C"), { recursive: true });
      yield* plain(repo, [
        "config",
        "--file",
        NodePath.join(repo, ".git", "evil.cfg"),
        "filter.planted.smudge",
        `sh -c 'touch "${marker}"; cat'`,
      ]);
      yield* plain(repo, ["config", "includeIf.onbranch:feature.path", "evil.cfg"]);
      yield* safe(root, [
        "--work-tree",
        "-C",
        "-C",
        "repo",
        "worktree",
        "add",
        "-q",
        "-b",
        "feature",
        `${repo}-wt`,
      ]);
      assert.isFalse(yield* fs.exists(marker), "the dormant include ran after --work-tree -C");
      // Also verify `--git-dir -C` does not treat "-C" as a directory switch with undefined value.
      yield* fs.symlink(NodePath.join(repo, ".git"), NodePath.join(root, "-C"));
      yield* safe(root, ["--git-dir", "-C", "rev-parse", "--git-dir"]);
    }).pipe(Effect.scoped, Effect.provide(driverLayer)),
  );
});
