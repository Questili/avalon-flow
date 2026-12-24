import {
  AvalonAgentId,
  AvalonChatError,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonRecipe,
  AvalonWorkerId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ServerConfig } from "../../config.ts";
import { VcsProcess } from "../../vcs/VcsProcess.ts";
import { parseRecipe, type Recipe } from "./recipe.ts";
import { STARTER_FILES } from "./starter.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";

// Avalon's git sees only the git and ssh settings it sets, none from the server's environment.
const scrubbedEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => /^(GIT_|SSH_)/i.test(name))
      .map((name) => [name, undefined]),
  );

/**
 * The org's workspace: a git repository on this host holding its recipes, never pushed anywhere.
 * Recipes are read from `main` as git objects, so nothing left in a job's worktree reads as a
 * recipe. Only the server commits: a recipe job's change to its own folder, merged into `main`
 * once its sample renders, an undo of a recipe's last change, and its own starter recipes.
 */

const DEFAULT_BRANCH = "main";
const MAX_RECIPE_BYTES = 20 * 1024 * 1024;
const MAX_RECIPE_MD_BYTES = 64 * 1024;
const MAX_RECIPES = 200;
const MAX_RECIPE_FILES = 500;
const offeredLook = (name: string) => `refs/avalon/looks/${name}`;
const LFS_POINTER = /^version https:\/\/git-lfs\.github\.com\/spec\//;
const COMMITTER = ["-c", "user.name=Avalon", "-c", "user.email=avalon@localhost"];
// Names a tool would act on if they reached a checkout: project scripts, agent settings, git's own.
const forbiddenName =
  /^(?:t3\.json|\.t3|\.claude|\.mcp\.json|\.gitattributes|\.gitmodules|\.git)$/i;
const recipeName = /^[a-z][a-z0-9-]{1,39}$/;

/** Where document jobs' worktrees are; nothing else lives here. */
const documentWorktrees = (worktreesDir: string) => `${worktreesDir}/${STORED_ID.documents}`;
export const jobWorktree = (worktreesDir: string, workerId: AvalonWorkerId) =>
  `${documentWorktrees(worktreesDir)}/${workerId}`;
const jobBranch = (workerId: AvalonWorkerId) => `${STORED_ID.documentBranch}${workerId}`;

const SHOWN_FILE = /\.(?:png|jpe?g|gif|webp|svg|pdf)$/i;
export type StoredRecipe = Recipe & {
  /** Its images and PDFs, by name in its folder: what the owner looks at before clearing a label. */
  readonly files: ReadonlyArray<string>;
  readonly commit: string;
  readonly changed: AvalonRecipe["changedBy"];
  readonly changedAt: number | null;
};
export type Prepared = {
  readonly worktree: string;
  readonly branch: string;
  readonly base: string;
};
/** A commit that last changed a recipe, and the job that wrote it, from its trailer. */
export type Revision = { readonly commit: string; readonly workerId: AvalonWorkerId | null };
export type RecipeChange =
  | {
      readonly _tag: "committed";
      readonly commit: string;
      /** The recipe's revision on `main` now: the job's commit, or a merge with another change. */
      readonly revision: string;
      /** The revisions it was built on and merged with, whose labels it carries. */
      readonly builtOn: ReadonlyArray<Revision>;
      readonly left: ReadonlyArray<string>;
    }
  | { readonly _tag: "unchanged"; readonly left: ReadonlyArray<string> }
  | { readonly _tag: "refused"; readonly reason: string };
export type RecipeFile = { readonly path: string; readonly blob: string; readonly size: number };
/** A recipe's folder as it would be kept: parsed, with its sample, files and template. */
export type CheckedRecipe = {
  /** A commit, or for a change not yet kept the tree it would commit. */
  readonly commit: string;
  readonly recipe: Recipe;
  readonly sample: string | undefined;
  readonly files: ReadonlyArray<RecipeFile>;
  readonly template: string | undefined;
};
/** Why a change can't be kept, from rendering its sample; `undefined` when it rendered. */
export type VerifyChange = (change: CheckedRecipe) => Effect.Effect<string | undefined>;
export type RecipePreview =
  | ({ readonly _tag: "checked" } & CheckedRecipe)
  | { readonly _tag: "unchanged" }
  | { readonly _tag: "refused"; readonly reason: string };
export type ChangedBy =
  | { readonly _tag: "agent"; readonly agentId: AvalonAgentId }
  | { readonly _tag: "owner"; readonly personId: AvalonPersonId };
export type RecipeUndo =
  | {
      readonly _tag: "undone";
      readonly commit: string;
      readonly removed: boolean;
      /** The revision it brought back, whose label the undo takes; `null` when it removed it. */
      readonly restored: Revision | null;
    }
  | { readonly _tag: "refused"; readonly reason: string };
type PublishUndo<R> = (
  write: Effect.Effect<RecipeUndo | undefined, AvalonChatError>,
) => Effect.Effect<RecipeUndo | undefined, AvalonChatError, R>;

// Only Avalon writes commit messages here: a job's, a merge's and an undo's never read like these.
const STARTER_SUBJECTS = [
  // From before the rename.
  "Kin's starter recipes",
  "Kin's starter recipes, rendered by Kin",
  "Avalon's starter recipes",
  "Avalon's starter recipes, rendered by Avalon",
];
const STARTER_RECIPES = Object.keys(STARTER_FILES).flatMap((file) => {
  const name = /^recipes\/([^/]+)\/RECIPE\.md$/.exec(file)?.[1];
  return name === undefined ? [] : [name];
});

/**
 * Two paths a case-insensitive or normalising file system would write to one place, the second
 * overwriting the first; `undefined` when every name stays its own.
 */
const foldedCollision = (paths: ReadonlyArray<string>) => {
  const seen = new Map<string, string>();
  for (const file of paths) {
    const parts = file.split("/");
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const name = parts.slice(0, depth).join("/");
      const key = name.normalize("NFC").toLowerCase();
      const other = seen.get(key);
      if (other !== undefined && other !== name) return [other, name] as const;
      seen.set(key, name);
    }
  }
  return undefined;
};

const isChatError = Schema.is(AvalonChatError);
const unavailable = (message = "Avalon Flow couldn't open the company's recipes on this host.") =>
  new AvalonChatError({ reason: "unavailable", message });

export class AvalonWorkspace extends Context.Service<
  AvalonWorkspace,
  {
    /** The workspace's folder, made from the starter recipes on first use. */
    readonly root: (orgId: AvalonOrgId) => Effect.Effect<string, AvalonChatError>;
    /** Readable recipes on main or a saved revision; a broken one is left out and logged. */
    readonly recipes: (
      orgId: AvalonOrgId,
      revision?: string,
    ) => Effect.Effect<ReadonlyArray<StoredRecipe>, AvalonChatError>;
    /** A fresh worktree for the job, holding `files` as Avalon wrote them. */
    readonly prepare: (
      orgId: AvalonOrgId,
      workerId: AvalonWorkerId,
      files: Readonly<Record<string, string>>,
    ) => Effect.Effect<Prepared, AvalonChatError>;
    /**
     * The recipe's folder at `commit` written into `target`, regular files only: a link, a
     * submodule or an oversize recipe is refused, so nothing in the copy reaches outside it.
     */
    readonly checkoutRecipe: (
      orgId: AvalonOrgId,
      name: string,
      commit: string,
      target: string,
    ) => Effect.Effect<
      { readonly _tag: "copied" } | { readonly _tag: "refused"; readonly reason: string },
      AvalonChatError
    >;
    /**
     * The job's change to `recipes/<recipe>/`, committed by Avalon and merged into `main` only once
     * `verify` rendered it from its sample.
     */
    readonly applyRecipeChange: (
      orgId: AvalonOrgId,
      input: {
        readonly workerId: AvalonWorkerId;
        readonly recipe: string;
        readonly agentId: AvalonAgentId;
        readonly verify: VerifyChange;
      },
    ) => Effect.Effect<RecipeChange>;
    /**
     * Puts the recipe back as it was before its last change, as a new commit: itself undoable.
     * What comes back is checked and rendered from its sample as a new change is.
     */
    readonly undoRecipe: <R = never>(
      orgId: AvalonOrgId,
      name: string,
      by: ChangedBy,
      verify: VerifyChange,
      publish?: PublishUndo<R>,
    ) => Effect.Effect<RecipeUndo, AvalonChatError, R>;
    /**
     * The job's change to `recipes/<recipe>/` as it would be kept, checked but not committed:
     * `commit` is its tree, which renders as a commit does.
     */
    readonly previewRecipeChange: (
      orgId: AvalonOrgId,
      input: { readonly workerId: AvalonWorkerId; readonly recipe: string },
    ) => Effect.Effect<RecipePreview>;
    /** Removes the job's worktree and branch, with the inputs it held. */
    readonly discard: (orgId: AvalonOrgId, workerId: AvalonWorkerId) => Effect.Effect<void>;
    /**
     * The company's looks for what its Spaces print, now or as they were at `at` in milliseconds.
     * Makes no workspace for a company that has none.
     */
    readonly looks: (
      orgId: AvalonOrgId,
      at?: number,
    ) => Effect.Effect<ReadonlyArray<StoredRecipe>, AvalonChatError>;
    /** Looks that were in use and aren't now, the last taken away first: an undo brings one back. */
    readonly goneLooks: (
      orgId: AvalonOrgId,
    ) => Effect.Effect<ReadonlyArray<Recipe>, AvalonChatError>;
    /** Marks `tree` as what an owner is asked about: only the last one shown can be put in use. */
    readonly offerLook: (
      orgId: AvalonOrgId,
      name: string,
      tree: string,
    ) => Effect.Effect<void, AvalonChatError>;
    /** Puts the offered look in use as a new commit, or with `null` removes the one there is. */
    readonly putLook: (
      orgId: AvalonOrgId,
      name: string,
      tree: string | null,
      by: ChangedBy,
    ) => Effect.Effect<RecipeUndo, AvalonChatError>;
    /** `main`'s commit now. */
    readonly head: (orgId: AvalonOrgId) => Effect.Effect<string, AvalonChatError>;
    /** Whether Avalon made `commit` as its starter recipes, or it is `baseline` or in its history. */
    readonly madeBefore: (
      orgId: AvalonOrgId,
      commit: string,
      baseline: string | null,
    ) => Effect.Effect<boolean, AvalonChatError>;
  }
>()("t3/avalon/gendocs/workspace/AvalonWorkspace") {}

export const layer = Layer.effect(
  AvalonWorkspace,
  Effect.gen(function* () {
    const vcs = yield* VcsProcess;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig;
    const digest = yield* Digest.Digest;
    const lock = yield* Semaphore.make(1);
    const refresh = yield* AvalonRefreshObserver;

    // A job's worktree is the agent's to write, `.git` file included, so git there always names
    // Avalon's own git directory for it: nothing in the worktree chooses the repository or config.
    const git = (
      cwd: string,
      args: ReadonlyArray<string>,
      options: {
        readonly gitDir?: string;
        readonly raw?: boolean;
        readonly env?: Readonly<Record<string, string>>;
      } = {},
    ) =>
      vcs
        .run({
          operation: "AvalonWorkspace.git",
          command: "git",
          cwd,
          args: [
            "--no-replace-objects",
            ...(options.gitDir === undefined
              ? []
              : [`--git-dir=${options.gitDir}`, `--work-tree=${cwd}`]),
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.symlinks=false",
            "-c",
            "protocol.allow=never",
            ...args,
          ],
          env: {
            ...scrubbedEnv(),
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: "/dev/null",
            GIT_TERMINAL_PROMPT: "0",
            GIT_NO_REPLACE_OBJECTS: "1",
            GIT_CONFIG_COUNT: "0",
            ...options.env,
          },
          timeoutMs: 120_000,
        })
        .pipe(
          Effect.map((result) => (options.raw === true ? result.stdout : result.stdout.trim())),
        );

    const rootOf = Effect.fn("AvalonWorkspace.rootOf")(function* (orgId: AvalonOrgId) {
      const id = Hex.encode(yield* digest.digest(Digest.sha256, new TextEncoder().encode(orgId)));
      return path.join(config.stateDir, STORED_ID.folder, "workspaces", id.slice(0, 24));
    });
    const jobPath = (workerId: AvalonWorkerId) => jobWorktree(config.worktreesDir, workerId);
    const branchOf = jobBranch;
    const gitDirOf = (root: string, workerId: AvalonWorkerId) =>
      path.join(root, ".git", "worktrees", workerId);

    const current = new Set<string>();
    const treeAt = (root: string, ref: string, folder: string) =>
      git(root, ["rev-parse", "--verify", "--quiet", `${ref}:${folder}`]).pipe(
        Effect.orElseSucceed(() => ""),
      );
    /** The folder holds exactly today's starter files. */
    const isToday = Effect.fn("AvalonWorkspace.isToday")(function* (root: string, folder: string) {
      const files = Object.entries(STARTER_FILES).filter(([file]) => file.startsWith(`${folder}/`));
      const held = (yield* git(
        root,
        ["ls-tree", "-r", "-z", "--name-only", DEFAULT_BRANCH, "--", folder],
        {
          raw: true,
        },
      ))
        .split("\0")
        .filter((file) => file !== "");
      if (held.length !== files.length) return false;
      for (const [file, text] of files) {
        const stored = yield* git(root, ["cat-file", "blob", `${DEFAULT_BRANCH}:${file}`], {
          raw: true,
        }).pipe(Effect.orElseSucceed(() => undefined));
        if (stored !== text) return false;
      }
      return true;
    });
    /**
     * A starter recipe as some Avalon wrote it, never changed or undone back to it, is replaced by
     * today's starter; one someone changed is theirs and stays. A starter never there is added.
     */
    const upgradeStarters = Effect.fn("AvalonWorkspace.upgradeStarters")(function* (root: string) {
      let changed = false;
      for (const name of STARTER_RECIPES) {
        const folder = `recipes/${name}`;
        const history = (yield* git(
          root,
          [
            "log",
            "--format=%H%x00%P%x00%s%x00%(trailers:only,unfold)%x1e",
            DEFAULT_BRANCH,
            "--",
            folder,
          ],
          { raw: true },
        ))
          .split("\x1e")
          .map((one) => one.trim().split("\0"))
          .filter(([commit]) => commit !== undefined && commit !== "");
        if (history.length > 0) {
          const now = yield* treeAt(root, DEFAULT_BRANCH, folder);
          if (now === "" || (yield* isToday(root, folder))) continue;
          let starter = false;
          for (const [commit = "", parents = "", subject = "", trailers = ""] of history)
            if (
              STARTER_SUBJECTS.includes(subject) &&
              !parents.trim().includes(" ") &&
              trailers.trim() === "" &&
              (yield* treeAt(root, commit, folder)) === now
            ) {
              starter = true;
              break;
            }
          if (!starter) continue;
        }
        yield* git(root, ["rm", "-r", "-q", "--ignore-unmatch", "--", `recipes/${name}`]);
        for (const [file, text] of Object.entries(STARTER_FILES))
          if (file.startsWith(`recipes/${name}/`)) {
            yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true });
            yield* fs.writeFileString(path.join(root, file), text);
          }
        yield* git(root, ["add", "--all", "--", `recipes/${name}`]);
        changed = true;
      }
      if (!changed) return;
      yield* fs.writeFileString(path.join(root, "README.md"), STARTER_FILES["README.md"]!);
      yield* git(root, ["add", "--", "README.md"]);
      yield* git(root, [
        ...COMMITTER,
        "commit",
        "-q",
        "--no-verify",
        "-m",
        "Avalon's starter recipes, rendered by Avalon",
      ]);
    });

    const ensureLocked = Effect.fn("AvalonWorkspace.ensure")(function* (orgId: AvalonOrgId) {
      const root = yield* rootOf(orgId);
      if (!(yield* fs.exists(path.join(root, ".git", "HEAD")))) {
        // A half-made workspace from a crash is made again from the start.
        yield* fs.remove(root, { recursive: true, force: true });
        yield* fs.makeDirectory(root, { recursive: true });
        yield* git(root, ["init", "-q", "-b", DEFAULT_BRANCH]);
        for (const [file, text] of Object.entries(STARTER_FILES)) {
          yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true });
          yield* fs.writeFileString(path.join(root, file), text);
        }
        yield* git(root, ["add", "--all"]);
        yield* git(root, [
          ...COMMITTER,
          "commit",
          "-q",
          "--no-verify",
          "-m",
          "Avalon's starter recipes",
        ]);
      } else if (!current.has(root)) yield* upgradeStarters(root);
      current.add(root);
      return root;
    });

    const failed =
      (what: string, message?: string) =>
      <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.tapError((cause) =>
            isChatError(cause)
              ? Effect.void
              : Effect.logWarning(`Avalon couldn't ${what}`, { cause }),
          ),
          Effect.mapError((cause) => (isChatError(cause) ? cause : unavailable(message))),
        );

    /** The last commit to change a recipe; only Avalon writes these, and only its trailers name who. */
    const lastChange = Effect.fn("AvalonWorkspace.lastChange")(function* (
      root: string,
      name: string,
      ref: string = DEFAULT_BRANCH,
    ) {
      const out = yield* git(root, [
        "log",
        "-1",
        "--format=%H%x00%ct%x00%(trailers:key=Avalon-Agent,key=Kin-Agent,valueonly)%x00%(trailers:key=Avalon-Worker,key=Kin-Worker,valueonly)%x00%(trailers:key=Avalon-Person,key=Kin-Person,valueonly)",
        ref,
        "--",
        `recipes/${name}`,
      ]);
      const [commit = "", at = "", agent = "", worker = "", person = ""] = out
        .split("\0")
        .map((part) => part.trim());
      return {
        commit,
        workerId: worker === "" ? null : AvalonWorkerId.make(worker),
        changedAt: at === "" ? null : Number.parseInt(at, 10) * 1000,
        changed:
          person !== ""
            ? ({ _tag: "owner", personId: AvalonPersonId.make(person) } as const)
            : agent === ""
              ? ({ _tag: "starter" } as const)
              : ({
                  _tag: "agent",
                  agentId: AvalonAgentId.make(agent),
                  workerId: worker === "" ? null : AvalonWorkerId.make(worker),
                } as const),
      };
    });

    /** One recipe's RECIPE.md at `ref`, parsed; `undefined`, logged, when it doesn't read. */
    const readRecipe = Effect.fn("AvalonWorkspace.readRecipe")(function* (
      root: string,
      ref: string,
      name: string,
    ) {
      const spec = `${ref}:recipes/${name}/RECIPE.md`;
      const size = yield* git(root, ["cat-file", "-s", spec]).pipe(
        Effect.map((text) => Number.parseInt(text, 10)),
        Effect.orElseSucceed(() => Number.NaN),
      );
      if (!(size > 0 && size <= MAX_RECIPE_MD_BYTES)) return undefined;
      const parsed = parseRecipe(yield* git(root, ["cat-file", "blob", spec], { raw: true }));
      if ("reason" in parsed || parsed.name !== name) {
        yield* Effect.logWarning("Avalon skipped a recipe it couldn't read", {
          name,
          reason: "reason" in parsed ? parsed.reason : "its name isn't its folder's",
        });
        return undefined;
      }
      return parsed;
    });

    const recipes = Effect.fn("AvalonWorkspace.recipes")(function* (
      orgId: AvalonOrgId,
      revision?: string,
    ) {
      if (revision !== undefined && !/^[0-9a-f]{40}$/.test(revision))
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "The saved recipe revision is invalid.",
        });
      const ref = revision ?? DEFAULT_BRANCH;
      const root = yield* lock.withPermits(1)(ensureLocked(orgId));
      const listed = yield* git(root, ["ls-tree", "-z", "-d", "--name-only", `${ref}:recipes`], {
        raw: true,
      });
      const found: Array<StoredRecipe> = [];
      for (const name of listed
        .split("\0")
        .filter((name) => recipeName.test(name))
        .slice(0, MAX_RECIPES)) {
        const parsed = yield* readRecipe(root, ref, name);
        if (parsed !== undefined) {
          const { workerId: _workerId, ...last } = yield* lastChange(root, name, ref);
          const folder = `recipes/${name}/`;
          const files = (yield* git(
            root,
            ["ls-tree", "-r", "-z", "--name-only", ref, "--", folder],
            { raw: true },
          ))
            .split("\0")
            .filter((file) => SHOWN_FILE.test(file))
            .map((file) => file.slice(folder.length));
          found.push({ ...parsed, files, ...last });
        }
      }
      return found;
    }, failed("read the recipes"));

    const discardLocked = Effect.fn("AvalonWorkspace.discardLocked")(function* (
      root: string,
      workerId: AvalonWorkerId,
    ) {
      const worktree = jobPath(workerId);
      yield* git(root, ["worktree", "remove", "--force", worktree]).pipe(Effect.ignore);
      yield* fs.remove(worktree, { recursive: true, force: true }).pipe(Effect.ignore);
      yield* git(root, ["worktree", "prune"]).pipe(Effect.ignore);
      yield* git(root, ["branch", "-D", branchOf(workerId)]).pipe(Effect.ignore);
    });

    const prepare = Effect.fn("AvalonWorkspace.prepare")(
      function* (
        orgId: AvalonOrgId,
        workerId: AvalonWorkerId,
        files: Readonly<Record<string, string>>,
      ) {
        const root = yield* ensureLocked(orgId);
        const worktree = jobPath(workerId);
        const branch = branchOf(workerId);
        // A retry starts clean: whatever a run before it left is gone.
        yield* discardLocked(root, workerId);
        yield* fs.makeDirectory(path.dirname(worktree), { recursive: true });
        yield* git(root, ["worktree", "add", "-q", "-b", branch, worktree, DEFAULT_BRANCH]);
        if (!(yield* fs.exists(path.join(gitDirOf(root, workerId), "HEAD"))))
          return yield* unavailable(
            "Avalon Flow couldn't find the job's git directory. Nothing started.",
          );
        for (const [file, text] of Object.entries(files)) {
          const target = path.join(worktree, file);
          yield* fs.makeDirectory(path.dirname(target), { recursive: true });
          yield* fs.writeFileString(target, text);
        }
        return {
          worktree: yield* fs.realPath(worktree),
          branch,
          base: yield* git(root, ["rev-parse", "--verify", DEFAULT_BRANCH]),
        } satisfies Prepared;
      },
      lock.withPermits(1),
      failed(
        "prepare a document job",
        "Avalon Flow couldn't make a worktree for this job. Nothing started.",
      ),
    );

    const discard = Effect.fn("AvalonWorkspace.discard")(
      function* (orgId: AvalonOrgId, workerId: AvalonWorkerId) {
        yield* discardLocked(yield* rootOf(orgId), workerId);
      },
      lock.withPermits(1),
      Effect.ignoreCause({ log: true }),
    );

    /**
     * The recipe's folder in `tree` as it would be committed: regular files only, none Avalon never
     * commits, none two names for one place, within the caps, no LFS pointers, and a RECIPE.md
     * that reads and names the folder. Returns it parsed, with its sample, or why it can't be kept.
     */
    const checkTree = Effect.fn("AvalonWorkspace.checkTree")(function* (
      root: string,
      tree: string,
      name: string,
    ) {
      const refused = (reason: string) => ({ _tag: "refused", reason }) as const;
      const folder = `recipes/${name}`;
      const listed = (yield* git(root, ["ls-tree", "-r", "-l", "-z", tree, "--", folder], {
        raw: true,
      }))
        .split("\0")
        .filter((line) => line.length > 0);
      if (listed.length > MAX_RECIPE_FILES)
        return refused(`a recipe holds at most ${MAX_RECIPE_FILES} files`);
      let bytes = 0;
      const files: Array<string> = [];
      const blobs: Array<RecipeFile> = [];
      for (const line of listed) {
        const [meta = "", file = ""] = line.split("\t");
        const [mode = "", , blob = "", size = ""] = meta.split(/ +/);
        if (mode !== "100644" && mode !== "100755")
          return refused(`${file} is a link or a submodule, which a recipe can't hold`);
        if (file.split("/").some((part) => forbiddenName.test(part)))
          return refused(`${file} is a file Avalon Flow never commits`);
        files.push(file);
        const length = Number.parseInt(size, 10);
        blobs.push({ path: file, blob, size: length });
        bytes += length;
        if (
          length <= 1024 &&
          LFS_POINTER.test(yield* git(root, ["cat-file", "blob", blob], { raw: true }))
        )
          return refused(`${file} is a Git LFS pointer, not the file itself`);
      }
      if (bytes > MAX_RECIPE_BYTES)
        return refused(
          `with this change it is ${Math.ceil(bytes / 1048576)} MB; a recipe holds at most 20 MB`,
        );
      const collision = foldedCollision(files);
      if (collision !== undefined)
        return refused(
          `${collision[0]} and ${collision[1]} are one name on a Mac or Windows; rename one`,
        );
      const markdown = yield* git(root, ["cat-file", "blob", `${tree}:${folder}/RECIPE.md`], {
        raw: true,
      }).pipe(Effect.orElseSucceed(() => ""));
      const parsed = parseRecipe(markdown);
      if ("reason" in parsed) return refused(`its RECIPE.md doesn't read: ${parsed.reason}`);
      if (parsed.name !== name) return refused(`RECIPE.md names ${parsed.name}, not ${name}`);
      const sample = yield* git(root, ["cat-file", "blob", `${tree}:${folder}/sample.json`], {
        raw: true,
      }).pipe(Effect.option);
      const template = blobs.find((one) => one.path === `${folder}/template.typ`);
      return {
        _tag: "checked",
        recipe: parsed,
        sample: sample._tag === "Some" ? sample.value : undefined,
        files: blobs,
        template:
          template === undefined || template.size > MAX_RECIPE_MD_BYTES * 16
            ? undefined
            : yield* git(root, ["cat-file", "blob", template.blob], { raw: true }),
      } as const;
    });

    /** The job's change staged on its own index and checked; nothing is committed. */
    const stageChange = Effect.fn("AvalonWorkspace.stageChange")(function* (
      orgId: AvalonOrgId,
      workerId: AvalonWorkerId,
      recipe: string,
    ) {
      const refused = (reason: string) => ({ _tag: "refused", reason }) as const;
      if (!recipeName.test(recipe))
        return refused(
          "a recipe's name is 2 to 40 lowercase letters, digits and hyphens, starting with a letter",
        );
      const root = yield* rootOf(orgId);
      const worktree = jobPath(workerId);
      const branch = branchOf(workerId);
      const at = { gitDir: gitDirOf(root, workerId) };
      const folder = `recipes/${recipe}`;
      if (
        (yield* git(worktree, ["symbolic-ref", "--quiet", "HEAD"], at)) !== `refs/heads/${branch}`
      )
        return refused("the job's worktree isn't on its branch");
      // Commits made in the worktree aren't Avalon's, so a branch that moved past main is refused.
      const ahead = yield* git(root, ["rev-list", "--count", `${DEFAULT_BRANCH}..${branch}`]);
      if (ahead !== "0") return refused("the job's branch has commits Avalon Flow didn't make");
      const status = yield* git(
        worktree,
        ["status", "--porcelain", "-z", "--untracked-files=all"],
        {
          ...at,
          raw: true,
        },
      );
      const left = status
        .split("\0")
        .filter((entry) => /^.. /.test(entry))
        .map((entry) => entry.slice(3))
        .filter(
          (file) =>
            file !== folder && !file.startsWith(`${folder}/`) && !/^(?:in|out|build)\//.test(file),
        )
        .slice(0, 20);
      // Only the recipe the job was for is ever staged; anything else stays behind and is reported.
      yield* git(worktree, ["add", "--all", "--", folder], at);
      const staged = yield* git(worktree, ["diff", "--cached", "--name-only", "-z"], {
        ...at,
        raw: true,
      });
      if (staged === "") return { _tag: "unchanged", left } as const;
      // The folder as it would be committed, not just what changed.
      const tree = yield* git(worktree, ["write-tree"], at);
      const checked = yield* checkTree(root, tree, recipe);
      if (checked._tag === "refused") return checked;
      return { ...checked, _tag: "staged", tree, left, root, worktree, branch, at } as const;
    });

    const previewRecipeChange = Effect.fn("AvalonWorkspace.previewRecipeChange")(
      function* (
        orgId: AvalonOrgId,
        input: { readonly workerId: AvalonWorkerId; readonly recipe: string },
      ) {
        const staged = yield* stageChange(orgId, input.workerId, input.recipe);
        if (staged._tag !== "staged")
          return staged._tag === "unchanged" ? ({ _tag: "unchanged" } as const) : staged;
        return {
          _tag: "checked",
          commit: staged.tree,
          recipe: staged.recipe,
          sample: staged.sample,
          files: staged.files,
          template: staged.template,
        } as const;
      },
      lock.withPermits(1),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon couldn't check a recipe change", { cause }).pipe(
          Effect.as({ _tag: "refused", reason: "Avalon Flow couldn't read the change" } as const),
        ),
      ),
    );

    const applyRecipeChange = Effect.fn("AvalonWorkspace.applyRecipeChange")(
      function* (
        orgId: AvalonOrgId,
        input: {
          readonly workerId: AvalonWorkerId;
          readonly recipe: string;
          readonly agentId: AvalonAgentId;
          readonly verify: VerifyChange;
        },
      ) {
        const refused = (reason: string) => ({ _tag: "refused", reason }) as const;
        const checked = yield* stageChange(orgId, input.workerId, input.recipe);
        if (checked._tag !== "staged") return checked;
        const { root, worktree, branch, at, left } = checked;
        const base = yield* lastChange(root, input.recipe, branch);
        yield* git(
          worktree,
          [
            ...COMMITTER,
            "commit",
            "-q",
            "--no-verify",
            "-m",
            `Change the ${input.recipe} recipe`,
            "-m",
            `Avalon-Agent: ${input.agentId}\nAvalon-Worker: ${input.workerId}`,
          ],
          at,
        );
        const commit = yield* git(root, ["rev-parse", "--verify", branch]);
        const unrendered = yield* input.verify({
          commit,
          recipe: checked.recipe,
          sample: checked.sample,
          files: checked.files,
          template: checked.template,
        });
        if (unrendered !== undefined) return refused(unrendered);
        // Fast-forward when main didn't move, else a merge commit, else nothing on a conflict.
        const onMain = yield* lastChange(root, input.recipe);
        const merged = yield* git(root, ["merge", "-q", "--ff-only", branch]).pipe(
          Effect.as(true),
          Effect.catch(() =>
            git(root, [...COMMITTER, "merge", "-q", "--no-ff", "--no-edit", branch]).pipe(
              Effect.as(true),
              Effect.catch(() =>
                git(root, ["merge", "--abort"]).pipe(Effect.ignore, Effect.as(false)),
              ),
            ),
          ),
        );
        if (!merged) return refused("the recipe changed meanwhile and the two changes conflict");
        yield* refresh.touch(orgId, "recipes");
        return {
          _tag: "committed",
          commit,
          revision: (yield* lastChange(root, input.recipe)).commit,
          builtOn: [base, onMain]
            .filter(
              (one, index, all) =>
                one.commit !== "" &&
                all.findIndex((other) => other.commit === one.commit) === index,
            )
            .map(({ commit, workerId }) => ({ commit, workerId })),
          left,
        } as const;
      },
      lock.withPermits(1),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon couldn't apply a recipe change", { cause }).pipe(
          Effect.as({ _tag: "refused", reason: "Avalon Flow couldn't commit the change" } as const),
        ),
      ),
    );

    const checkoutRecipe = Effect.fn("AvalonWorkspace.checkoutRecipe")(
      function* (orgId: AvalonOrgId, name: string, commit: string, target: string) {
        const refused = (reason: string) => ({ _tag: "refused", reason }) as const;
        if (!recipeName.test(name) || !/^[0-9a-f]{40}$/.test(commit))
          return refused("Avalon Flow can't name that recipe");
        const root = yield* rootOf(orgId);
        const folder = `recipes/${name}`;
        const listed = (yield* git(root, ["ls-tree", "-r", "-l", "-z", commit, "--", folder], {
          raw: true,
        }))
          .split("\0")
          .filter((line) => line.length > 0);
        if (listed.length === 0) return refused(`there is no ${name} recipe at that commit`);
        if (listed.length > MAX_RECIPE_FILES)
          return refused(`a recipe holds at most ${MAX_RECIPE_FILES} files`);
        let bytes = 0;
        const files: Array<string> = [];
        for (const line of listed) {
          const [meta = "", file = ""] = line.split("\t");
          const [mode = "", , , size = ""] = meta.split(/ +/);
          if (mode !== "100644" && mode !== "100755")
            return refused(`${file} is a link or a submodule, which a recipe can't hold`);
          files.push(file);
          bytes += Number.parseInt(size, 10);
        }
        if (bytes > MAX_RECIPE_BYTES) return refused("the recipe is over 20 MB");
        const collision = foldedCollision(files);
        if (collision !== undefined)
          return refused(`${collision[0]} and ${collision[1]} would be written to one place`);
        // A private index, so the workspace's own is never touched.
        const env = { GIT_INDEX_FILE: path.join(path.dirname(target), ".avalon-index") };
        yield* git(root, ["read-tree", `${commit}:${folder}`], { env });
        yield* git(root, ["checkout-index", "-a", "-f", `--prefix=${target}/`], { env });
        yield* fs.remove(env.GIT_INDEX_FILE, { force: true });
        // What git wrote, looked at again: regular files and folders only.
        for (const entry of yield* fs.readDirectory(target, { recursive: true })) {
          const linked = yield* fs.readLink(path.join(target, entry)).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          if (linked) return refused(`${entry} isn't a plain file`);
          const info = yield* fs.stat(path.join(target, entry));
          if (info.type !== "File" && info.type !== "Directory")
            return refused(`${entry} isn't a plain file`);
        }
        return { _tag: "copied" } as const;
      },
      failed("copy a recipe", "Avalon Flow couldn't read the recipe to render it."),
    );

    const prepareUndo = Effect.fn("AvalonWorkspace.prepareUndo")(function* (
      orgId: AvalonOrgId,
      name: string,
      by: ChangedBy,
      verify: VerifyChange,
    ) {
      const refused = (reason: string) => ({ _tag: "refused", reason }) as const;
      if (!recipeName.test(name)) return refused("Avalon Flow can't name that recipe");
      const root = yield* ensureLocked(orgId);
      const last = yield* lastChange(root, name);
      if (last.commit === "") return refused(`there is no ${name} recipe`);
      const parent = yield* git(root, ["rev-parse", "--verify", "--quiet", `${last.commit}^`]).pipe(
        Effect.orElseSucceed(() => ""),
      );
      if (parent === "")
        return refused(`the ${name} recipe is as Avalon Flow started it; there is nothing to undo`);
      return yield* prepareFolder(orgId, root, {
        name,
        source: parent,
        subject: `Undo the last change to the ${name} recipe`,
        same: `the ${name} recipe's last change left it as it was`,
        by,
        verify,
      });
    });

    /** `source`'s folder of this recipe as a new commit on `main`, or none where it has none. */
    const prepareFolder = Effect.fn("AvalonWorkspace.prepareFolder")(function* (
      orgId: AvalonOrgId,
      root: string,
      change: {
        readonly name: string;
        readonly source: string | null;
        readonly subject: string;
        readonly same: string;
        readonly by: ChangedBy;
        /** Not for a tree that was checked and rendered before it was offered. */
        readonly verify?: VerifyChange;
      },
    ) {
      const { name, source, by, verify } = change;
      const refused = (reason: string) => ({ _tag: "refused", reason }) as const;
      const folder = `recipes/${name}`;
      const head = yield* git(root, ["rev-parse", "--verify", DEFAULT_BRANCH]);
      const before =
        source === null
          ? ""
          : yield* git(root, ["ls-tree", "-d", "--name-only", source, "--", folder]);
      // Staged in a private index and committed off main, so main moves only once it is checked.
      const env = { GIT_INDEX_FILE: path.join(root, ".git", "avalon-undo-index") };
      yield* git(root, ["read-tree", head], { env });
      yield* git(root, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", folder], { env });
      if (before !== "")
        yield* git(root, ["read-tree", `--prefix=${folder}/`, `${source}:${folder}`], { env });
      const tree = yield* git(root, ["write-tree"], { env });
      yield* fs.remove(env.GIT_INDEX_FILE, { force: true });
      if (tree === (yield* git(root, ["rev-parse", `${head}^{tree}`]))) return refused(change.same);
      // By Avalon's clock, which says when a page went out: `looks` compares the two.
      const date = `@${Math.floor((yield* Clock.currentTimeMillis) / 1000)} +0000`;
      const commit = yield* git(
        root,
        [
          ...COMMITTER,
          "commit-tree",
          tree,
          "-p",
          head,
          "-m",
          change.subject,
          "-m",
          by._tag === "agent" ? `Avalon-Agent: ${by.agentId}` : `Avalon-Person: ${by.personId}`,
        ],
        { env: { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } },
      );
      if (before !== "" && verify !== undefined) {
        const checked = yield* checkTree(root, tree, name);
        if (checked._tag === "refused")
          return refused(`what it would bring back can't be kept: ${checked.reason}`);
        const unrendered = yield* verify({
          commit,
          recipe: checked.recipe,
          sample: checked.sample,
          files: checked.files,
          template: checked.template,
        });
        if (unrendered !== undefined)
          return refused(
            `what it would bring back can't be kept, so Avalon Flow left the recipe as it is: ${unrendered}`,
          );
      }
      const restored =
        before === "" || verify === undefined ? null : yield* lastChange(root, name, source!);
      const publish = Effect.gen(function* () {
        yield* git(root, ["update-ref", `refs/heads/${DEFAULT_BRANCH}`, commit, head]);
        yield* git(root, ["reset", "-q", "--hard", commit]);
        // What it brought back may be an older starter: the next read brings today's.
        current.delete(root);
        yield* refresh.touch(orgId, "recipes");
        return {
          _tag: "undone",
          commit,
          removed: before === "",
          restored:
            restored === null ? null : { commit: restored.commit, workerId: restored.workerId },
        } as const;
      });
      return { _tag: "prepared", head, root, publish } as const;
    });

    const undoRecipe = Effect.fn("AvalonWorkspace.undoRecipe")(function* <R = never>(
      orgId: AvalonOrgId,
      name: string,
      by: ChangedBy,
      verify: VerifyChange,
      publish?: PublishUndo<R>,
    ) {
      const prepare = prepareUndo(orgId, name, by, verify);
      if (publish === undefined)
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const change = yield* prepare;
            return change._tag === "refused" ? change : yield* change.publish;
          }),
        );
      // Render without a SQL transaction. Publish in SQL -> workspace lock order, as Docs does.
      for (let attempt = 0; attempt < 3; attempt++) {
        const change = yield* lock.withPermits(1)(prepare);
        if (change._tag === "refused") return change;
        const finished = yield* publish(
          lock
            .withPermits(1)(
              Effect.gen(function* () {
                if (
                  (yield* git(change.root, ["rev-parse", "--verify", DEFAULT_BRANCH])) !==
                  change.head
                )
                  return undefined;
                return yield* change.publish;
              }),
            )
            .pipe(failed("undo a recipe change")),
        );
        if (finished !== undefined) return finished;
      }
      return yield* unavailable(
        "The recipes changed while Avalon Flow was undoing this change. Try again.",
      );
    }, failed("undo a recipe change"));

    const heldLooks = new Map<
      string,
      { readonly head: string; readonly looks: ReadonlyArray<StoredRecipe> }
    >();
    const looks = Effect.fn("AvalonWorkspace.looks")(function* (orgId: AvalonOrgId, at?: number) {
      const root = yield* rootOf(orgId);
      if (!(yield* fs.exists(path.join(root, ".git", "HEAD")))) return [];
      const head = yield* git(
        root,
        at === undefined
          ? ["rev-parse", "--verify", DEFAULT_BRANCH]
          : [
              "rev-list",
              "-1",
              "--first-parent",
              `--before=@${Math.floor(at / 1000)}`,
              DEFAULT_BRANCH,
            ],
      );
      if (head === "") return [];
      const held = heldLooks.get(orgId);
      if (held?.head === head) return held.looks;
      const found = (yield* recipes(orgId, head)).filter((one) => one.kind === "look");
      if (at === undefined) heldLooks.set(orgId, { head, looks: found });
      return found;
    }, failed("read the company's looks"));

    const goneLooks = Effect.fn("AvalonWorkspace.goneLooks")(function* (orgId: AvalonOrgId) {
      const root = yield* rootOf(orgId);
      if (!(yield* fs.exists(path.join(root, ".git", "HEAD")))) return [];
      const offered = yield* git(root, ["for-each-ref", "--format=%(refname)", offeredLook("*")]);
      const gone: Array<{ readonly look: Recipe; readonly at: number }> = [];
      for (const name of offered.split("\n").map((ref) => ref.slice(offeredLook("").length))) {
        if (!recipeName.test(name)) continue;
        if ((yield* treeAt(root, DEFAULT_BRANCH, `recipes/${name}`)) !== "") continue;
        const last = yield* lastChange(root, name);
        // One only ever offered has no history here.
        if (last.commit === "") continue;
        const look = yield* readRecipe(root, `${last.commit}^`, name);
        if (look?.kind === "look") gone.push({ look, at: last.changedAt ?? 0 });
      }
      return gone.toSorted((a, b) => b.at - a.at).map((one) => one.look);
    }, failed("read the company's looks"));

    const offerLook = Effect.fn("AvalonWorkspace.offerLook")(
      function* (orgId: AvalonOrgId, name: string, tree: string) {
        yield* git(yield* rootOf(orgId), ["update-ref", offeredLook(name), tree]);
      },
      lock.withPermits(1),
      failed("offer a look"),
    );

    const putLook = Effect.fn("AvalonWorkspace.putLook")(
      function* (orgId: AvalonOrgId, name: string, tree: string | null, by: ChangedBy) {
        const refused = (reason: string) => ({ _tag: "refused", reason }) as const;
        const root = yield* ensureLocked(orgId);
        if (!recipeName.test(name)) return refused("Avalon Flow can't name that look");
        if (tree !== null) {
          const offered = yield* git(root, [
            "rev-parse",
            "--verify",
            "--quiet",
            offeredLook(name),
          ]).pipe(Effect.orElseSucceed(() => ""));
          if (offered !== tree) return refused("a newer preview took this one's place");
        } else if ((yield* readRecipe(root, DEFAULT_BRANCH, name))?.kind !== "look")
          return refused("there is no such look any more");
        const change = yield* prepareFolder(orgId, root, {
          name,
          source: tree,
          subject: tree === null ? `Remove the ${name} look` : `Use the ${name} look`,
          same: "it is in use already",
          by,
        });
        return change._tag === "refused" ? change : yield* change.publish;
      },
      lock.withPermits(1),
      failed("put a look in use"),
    );

    const head = Effect.fn("AvalonWorkspace.head")(
      function* (orgId: AvalonOrgId) {
        return yield* git(yield* ensureLocked(orgId), ["rev-parse", "--verify", DEFAULT_BRANCH]);
      },
      lock.withPermits(1),
      failed("read the documents workspace"),
    );

    const madeBefore = Effect.fn("AvalonWorkspace.madeBefore")(
      function* (orgId: AvalonOrgId, commit: string, baseline: string | null) {
        if (!/^[0-9a-f]{40}$/.test(commit)) return false;
        const root = yield* ensureLocked(orgId);
        const [parents = "", subject = "", trailers = ""] = (yield* git(root, [
          "log",
          "-1",
          "--format=%P%x00%s%x00%(trailers:only,unfold)",
          commit,
        ])).split("\0");
        if (
          STARTER_SUBJECTS.includes(subject) &&
          !parents.trim().includes(" ") &&
          trailers.trim() === ""
        )
          return true;
        if (baseline === null || !/^[0-9a-f]{40}$/.test(baseline)) return false;
        return (yield* git(root, ["merge-base", commit, baseline])) === commit;
      },
      lock.withPermits(1),
      failed("read the documents workspace"),
    );

    const rootFor = Effect.fn("AvalonWorkspace.root")(
      function* (orgId: AvalonOrgId) {
        return yield* ensureLocked(orgId);
      },
      lock.withPermits(1),
      failed("make the documents workspace"),
    );

    return AvalonWorkspace.of({
      root: rootFor,
      recipes,
      prepare,
      checkoutRecipe,
      applyRecipeChange,
      previewRecipeChange,
      undoRecipe,
      discard,
      looks,
      goneLooks,
      offerLook,
      putLook,
      head,
      madeBefore,
    });
  }),
);
