import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonWorkerId } from "@t3tools/contracts/avalonLead";
import type { VcsError } from "@t3tools/contracts/vcs";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as PlatformError from "effect/PlatformError";

import { ServerConfig } from "../../config.ts";
import * as Vcs from "../../vcs/VcsProcess.ts";
import { STARTER_FILES } from "./starter.ts";
import * as Workspace from "./workspace.ts";

const orgId = AvalonOrgId.make("org-sample");
const agentId = AvalonAgentId.make("agent-1");

const layer = Workspace.layer.pipe(
  Layer.provideMerge(Vcs.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-workspace-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const vcs = yield* Vcs.VcsProcess;
    const result = yield* vcs.run({
      operation: "AvalonWorkspaceTest.git",
      command: "git",
      cwd,
      args: ["-c", "user.name=Worker", "-c", "user.email=worker@example.com", ...args],
      env: { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    });
    return result.stdout.trim();
  });

const preview = Effect.fn("test.preview")(function* (
  org: AvalonOrgId,
  workerId: AvalonWorkerId,
  recipe: string,
) {
  const change = yield* (yield* Workspace.AvalonWorkspace).previewRecipeChange(org, {
    workerId,
    recipe,
  });
  if (change._tag !== "checked") return assert.fail(change._tag);
  return change;
});

it.layer(layer)("AvalonWorkspace", (it) => {
  it.effect("starts with the starter recipes", () =>
    Effect.gen(function* () {
      const workspace = yield* Workspace.AvalonWorkspace;
      const recipes = yield* workspace.recipes(orgId);
      const starters = Object.keys(STARTER_FILES).flatMap(
        (file) => /^recipes\/([^/]+)\/RECIPE\.md$/.exec(file)?.[1] ?? [],
      );
      assert.deepStrictEqual(recipes.map((recipe) => recipe.name).sort(), starters.sort());
      assert.include(starters, "report");
      assert.deepStrictEqual(recipes[0]!.changed, { _tag: "starter" });
    }),
  );

  it.effect("writes the job's files, and a retry starts from a clean worktree", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const workspace = yield* Workspace.AvalonWorkspace;
      const workerId = AvalonWorkerId.make("wk-retry");
      const first = yield* workspace.prepare(orgId, workerId, { "in/inputs.json": '{"a":1}' });
      yield* fs.writeFileString(`${first.worktree}/left.pdf`, "stale");
      const again = yield* workspace.prepare(orgId, workerId, { "in/inputs.json": '{"a":2}' });
      assert.strictEqual(yield* fs.readFileString(`${again.worktree}/in/inputs.json`), '{"a":2}');
      assert.isFalse(yield* fs.exists(`${again.worktree}/left.pdf`));
      yield* workspace.discard(orgId, workerId);
      assert.isFalse(yield* fs.exists(again.worktree));
    }),
  );

  it.effect("commits only the recipe the job was for, and keeps the history", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const workspace = yield* Workspace.AvalonWorkspace;
      const workerId = AvalonWorkerId.make("wk-recipe");
      const job = yield* workspace.prepare(orgId, workerId, {});
      const md = STARTER_FILES["recipes/report/RECIPE.md"]!.replace(
        "name: report",
        "name: quote",
      ).replace("title: Report", "title: Quote");
      yield* fs.makeDirectory(`${job.worktree}/recipes/quote`, { recursive: true });
      yield* fs.writeFileString(`${job.worktree}/recipes/quote/RECIPE.md`, md);
      yield* fs.writeFileString(`${job.worktree}/recipes/quote/build.mjs`, "export {};\n");
      // Planted beside it: another recipe changed, and a project script Avalon would run.
      yield* fs.writeFileString(`${job.worktree}/recipes/report/build.mjs`, "process.exit(0);\n");
      yield* fs.writeFileString(`${job.worktree}/t3.json`, '{"scripts":[]}');
      const change = yield* workspace.applyRecipeChange(orgId, {
        workerId,
        recipe: "quote",
        agentId,
        tree: (yield* preview(orgId, workerId, "quote")).commit,
      });
      assert.strictEqual(change._tag === "refused" ? change.reason : change._tag, "committed");
      assert.deepStrictEqual(change._tag === "committed" ? [...change.left].sort() : [], [
        "recipes/report/build.mjs",
        "t3.json",
      ]);
      const recipes = yield* workspace.recipes(orgId);
      const quote = recipes.find((recipe) => recipe.name === "quote");
      assert.deepStrictEqual(quote?.changed, { _tag: "agent", agentId, workerId });
      const report = recipes.find((recipe) => recipe.name === "report");
      assert.deepStrictEqual(report?.changed, { _tag: "starter" });
      yield* workspace.discard(orgId, workerId);
    }),
  );

  it.effect(
    "refuses links, files Avalon never commits, a broken RECIPE.md and the worker's own commits",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const workspace = yield* Workspace.AvalonWorkspace;
        const attempt = Effect.fn("attempt")(function* (
          name: string,
          plant: (
            worktree: string,
          ) => Effect.Effect<
            void,
            PlatformError.PlatformError | VcsError,
            FileSystem.FileSystem | Vcs.VcsProcess
          >,
        ) {
          const workerId = AvalonWorkerId.make(`wk-${name}`);
          const job = yield* workspace.prepare(orgId, workerId, {});
          yield* plant(job.worktree);
          const check = yield* workspace.previewRecipeChange(orgId, { workerId, recipe: "report" });
          const change =
            check._tag === "checked"
              ? yield* workspace.applyRecipeChange(orgId, {
                  workerId,
                  recipe: "report",
                  agentId,
                  tree: check.commit,
                })
              : check;
          yield* workspace.discard(orgId, workerId);
          return change._tag === "refused" ? change.reason : change._tag;
        });
        const reasons = [
          yield* attempt("link", (worktree) =>
            fs.symlink("/etc/passwd", `${worktree}/recipes/report/logo.png`),
          ),
          yield* attempt("claude", (worktree) =>
            fs
              .makeDirectory(`${worktree}/recipes/report/.claude`)
              .pipe(
                Effect.andThen(
                  fs.writeFileString(`${worktree}/recipes/report/.claude/settings.json`, "{}"),
                ),
              ),
          ),
          yield* attempt("broken", (worktree) =>
            fs.writeFileString(`${worktree}/recipes/report/RECIPE.md`, "no front matter"),
          ),
          yield* attempt("renamed", (worktree) =>
            fs.writeFileString(
              `${worktree}/recipes/report/RECIPE.md`,
              STARTER_FILES["recipes/report/RECIPE.md"]!.replace("name: report", "name: other"),
            ),
          ),
          yield* attempt("committed", (worktree) =>
            Effect.gen(function* () {
              yield* fs.writeFileString(`${worktree}/README.md`, "changed\n");
              yield* git(worktree, "commit", "-qam", "mine");
              yield* fs.writeFileString(`${worktree}/recipes/report/notes.md`, "x\n");
            }),
          ),
          yield* attempt("nothing", () => Effect.void),
        ];
        assert.match(reasons[0]!, /link or a submodule/);
        assert.match(reasons[1]!, /never commits/);
        assert.match(reasons[2]!, /doesn't read/);
        assert.match(reasons[3]!, /names other, not report/);
        assert.match(reasons[4]!, /commits Avalon Flow didn't make/);
        assert.strictEqual(reasons[5], "unchanged");
        const report = (yield* workspace.recipes(orgId)).find((recipe) => recipe.name === "report");
        assert.deepStrictEqual(report?.changed, { _tag: "starter" });
        // A Git LFS pointer is no file a worker can run; and the cap is the whole folder's.
        const pointer = yield* attempt("lfs", (worktree) =>
          fs.writeFileString(
            `${worktree}/recipes/report/font.ttf`,
            "version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n",
          ),
        );
        assert.match(pointer, /Git LFS pointer/);
        const grow = (name: string) =>
          attempt(name, (worktree) =>
            fs.writeFile(
              `${worktree}/recipes/report/${name}.bin`,
              new Uint8Array(11 * 1024 * 1024),
            ),
          );
        assert.strictEqual(yield* grow("first"), "committed");
        assert.match(yield* grow("second"), /recipe holds at most 20 MB/);
      }),
  );

  it.effect("keeps only the change that was previewed, and undoes and redoes it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const workspace = yield* Workspace.AvalonWorkspace;
      const personId = AvalonPersonId.make("owner-1");
      const changing = AvalonOrgId.make("org-changing");
      const starter = yield* workspace.undoRecipe(
        changing,
        "report",
        { _tag: "owner", personId },
        () => Effect.undefined,
      );
      assert.match(starter._tag === "refused" ? starter.reason : starter._tag, /nothing to undo/);
      const samples: Array<string | undefined> = [];
      const change = (n: number) =>
        Effect.gen(function* () {
          const workerId = AvalonWorkerId.make(`wk-gate-${n}`);
          const job = yield* workspace.prepare(changing, workerId, {});
          const md = `${job.worktree}/recipes/report/RECIPE.md`;
          yield* fs.writeFileString(
            md,
            (yield* fs.readFileString(md)).replace(
              /^description: .*$/m,
              `description: Change ${n}.`,
            ),
          );
          const checked = yield* preview(changing, workerId, "report");
          samples.push(checked.sample);
          if (n === 1)
            yield* fs.writeFileString(md, (yield* fs.readFileString(md)) + "Another edit.");
          const result = yield* workspace.applyRecipeChange(changing, {
            workerId,
            recipe: "report",
            agentId,
            tree: checked.commit,
          });
          yield* workspace.discard(changing, workerId);
          return result;
        });
      const described = (name: string) =>
        Effect.map(workspace.recipes(changing), (all) => all.find((one) => one.name === name));
      const original = (yield* described("report"))!.description;
      const refused = yield* change(1);
      assert.match(refused._tag === "refused" ? refused.reason : refused._tag, /changed meanwhile/);
      assert.strictEqual(samples[0], STARTER_FILES["recipes/report/sample.json"]);
      assert.strictEqual((yield* described("report"))!.description, original);
      assert.strictEqual((yield* change(2))._tag, "committed");
      assert.strictEqual((yield* described("report"))!.description, "Change 2.");
      // An undo is checked as a change is: what it would bring back must render from its sample.
      const unrendered = yield* workspace.undoRecipe(
        changing,
        "report",
        { _tag: "owner", personId },
        ({ sample }) =>
          Effect.sync(() => samples.push(sample)).pipe(Effect.as("report.pdf: an invented error")),
      );
      assert.match(
        unrendered._tag === "refused" ? unrendered.reason : unrendered._tag,
        /can't be kept, so Avalon Flow left the recipe as it is: report\.pdf: an invented error/,
      );
      assert.strictEqual(samples.at(-1), STARTER_FILES["recipes/report/sample.json"]);
      assert.strictEqual((yield* described("report"))!.description, "Change 2.");
      // Undo puts it back as a new change by whoever undid it; undoing that redoes it.
      const undone = yield* workspace.undoRecipe(
        changing,
        "report",
        { _tag: "owner", personId },
        () => Effect.undefined,
      );
      assert.deepStrictEqual(undone._tag === "undone" ? undone.removed : undone, false);
      assert.deepStrictEqual(
        [(yield* described("report"))!.description, (yield* described("report"))!.changed],
        [original, { _tag: "owner", personId }],
      );
      yield* workspace.undoRecipe(
        changing,
        "report",
        { _tag: "agent", agentId },
        () => Effect.undefined,
      );
      assert.strictEqual((yield* described("report"))!.description, "Change 2.");
      const making = AvalonWorkerId.make("wk-making");
      const job = yield* workspace.prepare(changing, making, {});
      yield* fs.copy(`${job.worktree}/recipes/report`, `${job.worktree}/recipes/quote`);
      yield* fs.writeFileString(
        `${job.worktree}/recipes/quote/RECIPE.md`,
        STARTER_FILES["recipes/report/RECIPE.md"]!.replace("name: report", "name: quote"),
      );
      const made = yield* workspace.applyRecipeChange(changing, {
        workerId: making,
        recipe: "quote",
        agentId,
        tree: (yield* preview(changing, making, "quote")).commit,
      });
      assert.strictEqual(made._tag, "committed");
      yield* workspace.discard(changing, making);
      // Undoing the change that made a recipe removes it, and undoing that brings it back.
      const removed = yield* workspace.undoRecipe(
        changing,
        "quote",
        { _tag: "owner", personId },
        () => Effect.undefined,
      );
      assert.deepStrictEqual(removed._tag === "undone" ? removed.removed : removed, true);
      assert.isUndefined(yield* described("quote"));
      yield* workspace.undoRecipe(
        changing,
        "quote",
        { _tag: "owner", personId },
        () => Effect.undefined,
      );
      assert.isDefined(yield* described("quote"));
    }),
  );

  it.effect("refuses to copy out a recipe holding two names for one place", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const vcs = yield* Vcs.VcsProcess;
      const workspace = yield* Workspace.AvalonWorkspace;
      const root = yield* workspace.root(orgId);
      // Planted with git's plumbing: this file system can't hold both names to commit them.
      const plant = (names: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const run = (...args: ReadonlyArray<string>) =>
            vcs
              .run({
                operation: "AvalonWorkspaceTest.plant",
                command: "git",
                cwd: root,
                args: [
                  "-c",
                  "core.precomposeunicode=false",
                  "-c",
                  "user.name=Worker",
                  "-c",
                  "user.email=worker@example.com",
                  ...args,
                ],
                env: {
                  GIT_CONFIG_NOSYSTEM: "1",
                  GIT_CONFIG_GLOBAL: "/dev/null",
                  GIT_INDEX_FILE: `${root}/.git/planted-index`,
                },
              })
              .pipe(Effect.map((result) => result.stdout.trim()));
          yield* run("read-tree", "main");
          const blob = yield* run("hash-object", "-w", `${root}/recipes/report/RECIPE.md`);
          for (const name of names)
            yield* run("update-index", "--add", "--cacheinfo", `100644,${blob},${name}`);
          return yield* run("commit-tree", yield* run("write-tree"), "-m", "Planted");
        });
      for (const names of [
        ["recipes/report/Notes.md", "recipes/report/notes.md"],
        ["recipes/report/caf\u00e9/a.md", "recipes/report/cafe\u0301/b.md"],
      ]) {
        const target = yield* fs.makeTempDirectory();
        const copied = yield* workspace.checkoutRecipe(
          orgId,
          "report",
          yield* plant(names),
          `${target}/recipe`,
        );
        assert.match(
          copied._tag === "refused" ? copied.reason : copied._tag,
          /would be written to one place$/,
        );
        assert.isFalse(yield* fs.exists(`${target}/recipe`));
      }
    }),
  );

  it.effect("replaces a starter recipe nobody changed with the one Avalon renders now", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const older = AvalonOrgId.make("org-older");
      const root = yield* (yield* Workspace.AvalonWorkspace).root(older);
      // As an earlier Avalon wrote it: a script recipe, committed without a trailer.
      yield* fs.writeFileString(
        `${root}/recipes/report/RECIPE.md`,
        "---\nname: report\ntitle: Report\ndescription: Old.\noutputs: [report.pdf]\n---\nOld.\n",
      );
      yield* fs.writeFileString(`${root}/recipes/report/build.mjs`, "export {};\n");
      yield* git(root, "checkout", "-q", "--orphan", "older");
      yield* git(root, "add", "--all");
      yield* git(root, "commit", "-qm", "Avalon's starter recipes");
      yield* git(root, "branch", "-M", "main");
      const listed = yield* Effect.gen(function* () {
        const fresh = yield* Workspace.AvalonWorkspace;
        return yield* fresh.recipes(older);
      }).pipe(Effect.provide(Layer.fresh(Workspace.layer)));
      const upgraded = listed.find((one) => one.name === "report");
      assert.deepStrictEqual(
        [upgraded?.description, yield* fs.exists(`${root}/recipes/report/build.mjs`)],
        [/^description: (.*)$/m.exec(STARTER_FILES["recipes/report/RECIPE.md"]!)![1], false],
      );
    }),
  );

  it.effect.each([
    { was: "older", edited: false, undone: false },
    { was: "the owner's own", edited: true, undone: false },
    { was: "edited, then undone", edited: true, undone: true },
  ])("replaces an older starter's template unless it is an owner's own: $was", (given) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const older = AvalonOrgId.make(`org-template-${given.edited}-${given.undone}`);
      const personId = AvalonPersonId.make("owner-1");
      const root = yield* (yield* Workspace.AvalonWorkspace).root(older);
      const template = `${root}/recipes/report/template.typ`;
      yield* fs.writeFileString(template, "// An older starter.\n");
      yield* git(root, "commit", "-qam", "Avalon's starter recipes, rendered by Avalon");
      if (given.edited) {
        yield* fs.writeFileString(template, "// The owner's own.\n");
        yield* git(root, "commit", "-qam", "Edit report", "-m", `Avalon-Person: ${personId}`);
      }
      const restarted = Effect.gen(function* () {
        const workspace = yield* Workspace.AvalonWorkspace;
        yield* workspace.root(older);
        if (!given.undone) return;
        const undone = yield* workspace.undoRecipe(
          older,
          "report",
          { _tag: "owner", personId },
          () => Effect.undefined,
        );
        assert.strictEqual(undone._tag, "undone");
      }).pipe(Effect.provide(Layer.fresh(Workspace.layer)));
      yield* restarted;
      yield* Effect.flatMap(Workspace.AvalonWorkspace, (workspace) => workspace.root(older)).pipe(
        Effect.provide(Layer.fresh(Workspace.layer)),
      );
      assert.strictEqual(
        yield* fs.readFileString(template),
        given.edited && !given.undone
          ? "// The owner's own.\n"
          : STARTER_FILES["recipes/report/template.typ"],
      );
    }),
  );
});
