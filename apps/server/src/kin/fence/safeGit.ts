import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  type ExecuteGitInput,
  type GitVcsDriver,
  RepositoryHooks,
} from "../../vcs/GitVcsDriver.ts";
import { gitConfigEnv } from "../../vcs/VcsProcess.ts";

type Execute = GitVcsDriver["Service"]["execute"];

/**
 * Whether the server's Git leaves a checkout's own hooks, filters and diff drivers unrun. Read
 * once when the driver is built; Avalon Flow's server turns it on (`safeGitLayer`).
 */
const KinSafeGit = Context.Reference<boolean>("t3/kin/fence/KinSafeGit", {
  defaultValue: () => false,
});

export const safeGitLayer = Layer.succeed(KinSafeGit, true);

/** Each reads or writes the working tree, so Git runs the repository's clean or smudge filters. */
const RUNS_FILTERS: ReadonlySet<string> = new Set([
  "status",
  "diff",
  "diff-files",
  "diff-index",
  "checkout",
  "switch",
  "restore",
  "reset",
  "stash",
  "worktree",
  "add",
  "commit",
  "merge",
  "pull",
  "rebase",
  "cherry-pick",
  "revert",
  "apply",
]);
/** Each can hand a file to a diff driver's `textconv` or `command`, or to `diff.external`. */
const SHOWS_DIFFS: ReadonlySet<string> = new Set([
  "diff",
  "diff-files",
  "diff-index",
  "diff-tree",
  "show",
  "log",
]);

const FILTER_KEYS = "^filter\\..+\\.(clean|smudge|process)$";
const FILTER_KEY = /^filter\.(.+)\.(clean|smudge|process)$/;

/** Where the subcommand sits after Git's own options (`-c k=v`, `-C dir`, `--no-pager`). */
const subcommandAt = (args: ReadonlyArray<string>) => {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "-c" || arg === "-C") index++;
    else if (!arg.startsWith("-")) return index;
  }
  return undefined;
};

/**
 * The filter commands configured inside the repository, not in the person's global or system
 * config, where Git LFS installs its own. Whoever can write the checkout can write its config.
 */
const repositoryFilters = Effect.fnUntraced(function* (input: ExecuteGitInput, execute: Execute) {
  const listed = yield* execute({
    operation: "Kin.safeGit.repositoryFilters",
    cwd: input.cwd,
    args: ["config", "--show-scope", "--null", "--get-regexp", FILTER_KEYS],
    ...(input.env === undefined ? {} : { env: input.env }),
    allowNonZeroExit: true,
  }).pipe(Effect.provideService(RepositoryHooks, { _tag: "all" }));
  // Git exits 1 when no key matches; any other failure fails the command itself next.
  if (listed.exitCode !== 0) return [];
  const parts = listed.stdout.split("\0");
  const keys = new Set<string>();
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const scope = parts[index];
    const key = parts[index + 1]!.split("\n", 1)[0]!;
    if (scope !== "global" && scope !== "system" && FILTER_KEY.test(key)) keys.add(key);
  }
  return [...keys];
});

const off = Effect.succeed<NodeJS.ProcessEnv>({});

/**
 * How the server's Git runs in a checkout someone else can write: no hooks directory (a command
 * line `core.hooksPath`, as an approved push sets, still wins), none of the repository's own
 * filters, and no diff drivers. Off, every command runs as T3 runs it.
 */
export const kinSafeGit = Effect.gen(function* () {
  if (!(yield* KinSafeGit))
    return {
      env: (
        _input: ExecuteGitInput,
        _env: NodeJS.ProcessEnv,
        _platform: NodeJS.Platform,
        _execute: Execute,
      ) => off,
      args: (args: ReadonlyArray<string>) => args,
    };
  return {
    env: Effect.fnUntraced(function* (
      input: ExecuteGitInput,
      env: NodeJS.ProcessEnv,
      platform: NodeJS.Platform,
      execute: Execute,
    ) {
      const at = subcommandAt(input.args);
      const filters = at !== undefined && RUNS_FILTERS.has(input.args[at]!);
      const settings: Array<readonly [string, string]> = [["core.hooksPath", "/dev/null"]];
      for (const key of filters ? yield* repositoryFilters(input, execute) : []) {
        settings.push([key, ""]);
        // A required filter with no command fails instead of passing content through.
        settings.push([`filter.${FILTER_KEY.exec(key)![1]}.required`, "false"]);
      }
      const added: NodeJS.ProcessEnv = {};
      for (const [key, value] of settings)
        Object.assign(added, gitConfigEnv({ ...env, ...added }, key, value, platform));
      return added;
    }),
    args: (args: ReadonlyArray<string>) => {
      const at = subcommandAt(args);
      if (at === undefined || !SHOWS_DIFFS.has(args[at]!)) return args;
      return [...args.slice(0, at + 1), "--no-ext-diff", "--no-textconv", ...args.slice(at + 1)];
    },
  };
});
