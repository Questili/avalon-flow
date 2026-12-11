import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Semaphore from "effect/Semaphore";

import {
  type ExecuteGitInput,
  type GitVcsDriver,
  RepositoryHooks,
} from "../../vcs/GitVcsDriver.ts";
import { gitConfigEnv, type VcsProcessInput, type VcsProcessOutput } from "../../vcs/VcsProcess.ts";

/**
 * Whether the server's Git leaves a checkout's own hooks, filters, drivers and helpers unrun. Read
 * once when a Git runner is built; Avalon Flow's server turns it on (`safeGitLayer`).
 */
const KinSafeGit = Context.Reference<boolean>("t3/kin/fence/KinSafeGit", {
  defaultValue: () => false,
});

export const safeGitLayer = Layer.succeed(KinSafeGit, true);

/** A `git config --list` in the repository a command names, its output as Git printed it. */
export type ListConfig<E> = (call: {
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv | undefined;
}) => Effect.Effect<string, E>;

/** Global options that take the next argument as their value (`git -C dir status`). */
const TAKES_VALUE: ReadonlySet<string> = new Set([
  "-c",
  "-C",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
]);
/** Global options that pick the repository, so its config is read from the same one. */
const SELECTS_REPOSITORY: ReadonlySet<string> = new Set(["-C", "--git-dir", "--work-tree"]);

/** Where the subcommand sits after Git's own options (`-c k=v`, `-C dir`, `--no-pager`). */
export const subcommandAt = (args: ReadonlyArray<string>) => {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (TAKES_VALUE.has(arg)) index++;
    else if (!arg.startsWith("-")) return index;
  }
  return undefined;
};

/** The repository-selecting options before the subcommand, as given. */
const repositorySelectors = (args: ReadonlyArray<string>) => {
  const end = subcommandAt(args) ?? args.length;
  const selected: Array<string> = [];
  for (let index = 0; index < end; index++) {
    const arg = args[index]!;
    if (TAKES_VALUE.has(arg)) {
      if (SELECTS_REPOSITORY.has(arg) && index + 1 < end) selected.push(arg, args[index + 1]!);
      index++;
    } else if (/^--(?:git-dir|work-tree)=/.test(arg)) selected.push(arg);
  }
  return selected;
};

/** These read no repository's config, or are the config read itself. */
const READS_NO_REPOSITORY: ReadonlySet<string> = new Set([
  "version",
  "help",
  "init",
  "clone",
  "config",
]);

/** Each can hand a file to a diff driver's `textconv` or `command`, or to `diff.external`. */
const SHOWS_DIFFS: ReadonlySet<string> = new Set([
  "diff",
  "diff-files",
  "diff-index",
  "diff-tree",
  "show",
  "log",
  "whatchanged",
  "format-patch",
  "range-diff",
]);

/** Scopes the person or the server set; the repository's own (`local`, `worktree`) can't be trusted. */
const TRUSTED_SCOPES: ReadonlySet<string> = new Set(["system", "global", "command"]);

/**
 * Keys whose value Git runs as a command, with what replaces a value the repository set when no
 * trusted scope sets one. Keys are Git's canonical spelling: section and name lowercased.
 */
const RUNS_COMMANDS: ReadonlyArray<readonly [RegExp, (value: string | undefined) => string]> = [
  [/^filter\..+\.(?:clean|smudge|process)$/, () => ""],
  [/^filter\..+\.required$/, () => "false"],
  [/^merge\..+\.driver$/, () => ""],
  [/^diff\..+\.textconv$/, () => "cat"],
  [/^diff\..+\.command$/, () => ""],
  [/^diff\.external$/, () => ""],
  [/^core\.(?:sshcommand|askpass|gitproxy|alternaterefscommand)$/, () => ""],
  [/^remote\..+\.uploadpack$/, () => "git-upload-pack"],
  [/^remote\..+\.receivepack$/, () => "git-receive-pack"],
  [/^gpg\.program$/, () => "gpg"],
  [/^gpg\.openpgp\.program$/, () => "gpg"],
  [/^gpg\.ssh\.program$/, () => "ssh-keygen"],
  [/^gpg\.x509\.program$/, () => "gpgsm"],
  [/^gpg\..+\.program$/, () => ""],
  [/^protocol\.ext\.allow$/, () => "never"],
  [/^submodule\..+\.update$/, (value) => (value?.startsWith("!") ? "checkout" : (value ?? ""))],
];
/** A list Git adds to in order; an empty value clears what came before. */
const HELPER_LIST = /^credential\.(?:.+\.)?helper$/;
const HOOK_COMMAND = /^hook\.(.+)\.command$/;
const FILTER_COMMAND = /^filter\.(.+)\.(?:clean|smudge|process)$/;
const INCLUDE = /^include(?:if\..+)?\.path$/;

/** Set on every command: none of these may run a program the checkout names. */
const ALWAYS: ReadonlyArray<readonly [string, string]> = [
  ["core.hooksPath", "/dev/null"],
  ["core.fsmonitor", "false"],
  ["core.pager", "cat"],
  ["core.editor", ":"],
  ["sequence.editor", ":"],
];

interface ConfigEntry {
  readonly scope: string;
  readonly origin: string;
  readonly key: string;
  readonly value: string | undefined;
}

/** `git config --list --show-scope --show-origin --null`: scope, origin, then key and value. */
const parseList = (listed: string): ReadonlyArray<ConfigEntry> => {
  const parts = listed.split("\0");
  const entries: Array<ConfigEntry> = [];
  for (let index = 0; index + 2 < parts.length; index += 3) {
    const pair = parts[index + 2]!;
    const split = pair.indexOf("\n");
    entries.push({
      scope: parts[index]!,
      origin: parts[index + 1]!,
      key: split < 0 ? pair : pair.slice(0, split),
      value: split < 0 ? undefined : pair.slice(split + 1),
    });
  }
  return entries;
};

/** What the command line sets so none of the repository's own commands run. */
export const repositoryOverrides = (entries: ReadonlyArray<ConfigEntry>) => {
  const trusted = new Map<string, Array<string | undefined>>();
  const planted = new Map<string, string | undefined>();
  for (const entry of entries) {
    if (TRUSTED_SCOPES.has(entry.scope))
      trusted.set(entry.key, [...(trusted.get(entry.key) ?? []), entry.value]);
    else planted.set(entry.key, entry.value);
  }
  const settings: Array<readonly [string, string]> = [];
  const loosened = new Set<string>();
  for (const [key, value] of planted) {
    const kept = trusted.get(key);
    if (HELPER_LIST.test(key)) {
      settings.push([key, ""]);
      for (const helper of kept ?? []) settings.push([key, helper ?? ""]);
      continue;
    }
    const hook = HOOK_COMMAND.exec(key);
    if (hook !== null) {
      settings.push([`hook.${hook[1]}.enabled`, "false"]);
      continue;
    }
    const rule = RUNS_COMMANDS.find(([pattern]) => pattern.test(key));
    if (rule === undefined) continue;
    const last = kept?.at(-1);
    settings.push([key, last ?? rule[1](value)]);
    const filter = FILTER_COMMAND.exec(key);
    // A required filter with no command fails instead of passing content through.
    if (filter !== null && last === undefined) loosened.add(filter[1]!);
  }
  for (const name of loosened) settings.push([`filter.${name}.required`, "false"]);
  return settings;
};

const MAX_CACHED_REPOSITORIES = 256;
const SETTLED_MS = 2_000;

export const kinSafeGit = Effect.gen(function* () {
  const on = yield* KinSafeGit;
  const fs = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));
  const path = Option.getOrUndefined(yield* Effect.serviceOption(Path.Path));
  /** A repository's config, kept while none of the files it was read from changed. */
  const cache = new Map<
    string,
    {
      readonly stamps: ReadonlyArray<readonly [string, string]>;
      readonly entries: ReadonlyArray<ConfigEntry>;
    }
  >();
  /** Tells a config file's change: links followed, `absent` before it exists. */
  const stamp = (file: string) =>
    fs === undefined
      ? Effect.succeed<string | undefined>(undefined)
      : Effect.gen(function* () {
          const info = yield* fs.stat(file);
          const changed = Option.getOrUndefined(info.mtime)?.getTime();
          // A file changed in the last moments may have changed after Git read it.
          if (changed === undefined || changed > (yield* Clock.currentTimeMillis) - SETTLED_MS)
            return undefined;
          return `${changed}:${info.size}:${Option.getOrUndefined(info.ino)}`;
        }).pipe(Effect.orElseSucceed(() => "absent"));

  /** Every file the listing came from, and every file its includes name, even one not there yet. */
  const sources = (entries: ReadonlyArray<ConfigEntry>, at: string, home: string | undefined) => {
    if (path === undefined) return undefined;
    const files = new Set<string>();
    for (const entry of entries) {
      if (entry.scope === "command") continue;
      if (!entry.origin.startsWith("file:")) return undefined;
      const file = path.resolve(at, entry.origin.slice("file:".length));
      files.add(file);
      if (!INCLUDE.test(entry.key) || entry.value === undefined) continue;
      if (entry.value.startsWith("~/")) {
        if (home === undefined) return undefined;
        files.add(path.join(home, entry.value.slice(2)));
      } else files.add(path.resolve(path.dirname(file), entry.value));
    }
    return [...files];
  };

  const repositoryConfig = Effect.fnUntraced(function* <E>(
    args: ReadonlyArray<string>,
    cwd: string,
    env: NodeJS.ProcessEnv | undefined,
    base: NodeJS.ProcessEnv,
    list: ListConfig<E>,
  ) {
    const selectors = repositorySelectors(args);
    const read = list({
      args: [...selectors, "config", "--list", "--show-scope", "--show-origin", "--null"],
      cwd,
      env,
    }).pipe(Effect.map(parseList));
    // A config Git finds some other way, or a worktree's own config, is read every time.
    const cacheable =
      fs !== undefined &&
      path !== undefined &&
      selectors.every((arg, index) => index % 2 === 1 || arg === "-C") &&
      base.GIT_DIR === undefined &&
      base.GIT_WORK_TREE === undefined &&
      base.GIT_COMMON_DIR === undefined;
    if (!cacheable) return yield* read;
    const at = selectors.reduce(
      (folder, arg, index) => (index % 2 === 1 ? path.resolve(folder, arg) : folder),
      cwd,
    );
    const key = [
      at,
      ...Object.entries(base).flatMap(([name, value]) =>
        /^GIT_CONFIG|^GIT_CEILING|^HOME$|^XDG_CONFIG_HOME$/.test(name) ? [`${name}=${value}`] : [],
      ),
    ].join("\0");
    const cached = cache.get(key);
    if (cached !== undefined) {
      const current = yield* Effect.forEach(cached.stamps, ([file]) => stamp(file));
      if (
        current.every((value, index) => value !== undefined && value === cached.stamps[index]![1])
      )
        return cached.entries;
      cache.delete(key);
    }
    const entries = yield* read;
    const files = entries.some(
      (entry) => entry.key === "extensions.worktreeconfig" && entry.value !== "false",
    )
      ? undefined
      : sources(entries, at, base.HOME);
    if (files === undefined) return entries;
    const stamps: Array<readonly [string, string]> = [];
    for (const file of files) {
      const value = yield* stamp(file);
      if (value === undefined) return entries;
      stamps.push([file, value]);
    }
    cache.set(key, { stamps, entries });
    for (const oldest of cache.keys()) {
      if (cache.size <= MAX_CACHED_REPOSITORIES) break;
      cache.delete(oldest);
    }
    return entries;
  });

  /** The `GIT_CONFIG_*` settings a command gets on top of `env`, which already holds the host's. */
  const env = Effect.fnUntraced(function* <E>(
    input: {
      readonly args: ReadonlyArray<string>;
      readonly cwd: string;
      readonly env?: NodeJS.ProcessEnv | undefined;
    },
    base: NodeJS.ProcessEnv,
    platform: NodeJS.Platform,
    list: ListConfig<E>,
  ) {
    if (!on) return {};
    const at = subcommandAt(input.args);
    const reads = at !== undefined && !READS_NO_REPOSITORY.has(input.args[at]!);
    const settings = [
      ...ALWAYS,
      ...(reads
        ? repositoryOverrides(yield* repositoryConfig(input.args, input.cwd, input.env, base, list))
        : []),
    ];
    const added: NodeJS.ProcessEnv = {};
    for (const [key, value] of settings)
      Object.assign(added, gitConfigEnv({ ...base, ...added }, key, value, platform));
    return added;
  });

  const args = (given: ReadonlyArray<string>) => {
    if (!on) return given;
    const at = subcommandAt(given);
    if (at === undefined) return given;
    const sub = given[at]!;
    // `stash show` takes diff options; `stash` and its other commands refuse them.
    const after = SHOWS_DIFFS.has(sub)
      ? at + 1
      : sub === "stash" && given[at + 1] === "show"
        ? at + 2
        : sub === "blame"
          ? -(at + 1)
          : undefined;
    if (after === undefined) return given;
    if (after < 0) return [...given.slice(0, -after), "--no-textconv", ...given.slice(-after)];
    return [...given.slice(0, after), "--no-ext-diff", "--no-textconv", ...given.slice(after)];
  };

  /** A `VcsProcess` command as the server runs it; anything but Git runs as given. */
  const vcs = Effect.fnUntraced(function* <E>(
    input: VcsProcessInput,
    platform: NodeJS.Platform,
    run: (input: VcsProcessInput) => Effect.Effect<VcsProcessOutput, E>,
    // The read takes a slot like any Git command, so a burst of first reads stays bounded.
    slots: Semaphore.Semaphore,
  ) {
    if (!on || input.command !== "git") return input;
    const added = yield* env(input, { ...process.env, ...input.env }, platform, (call) =>
      slots
        .withPermits(1)(
          run({
            operation: "Kin.safeGit.repositoryConfig",
            command: "git",
            args: call.args,
            cwd: call.cwd,
            ...(call.env === undefined ? {} : { env: call.env }),
          }),
        )
        .pipe(Effect.map((output) => output.stdout)),
    );
    return { ...input, env: { ...input.env, ...added }, args: args(input.args) };
  });

  /** `GitVcsDriver`'s settings, its config read through its own `execute`. */
  const driverEnv = (
    input: ExecuteGitInput,
    base: NodeJS.ProcessEnv,
    platform: NodeJS.Platform,
    execute: GitVcsDriver["Service"]["execute"],
  ) => env(input, base, platform, listWith(execute));

  return { env, driverEnv, args, vcs };
});

/** `GitVcsDriver.execute` as a config reader: every hook allowed, as reading config runs none. */
const listWith =
  (execute: GitVcsDriver["Service"]["execute"]) => (call: Parameters<ListConfig<never>>[0]) =>
    execute({
      operation: "Kin.safeGit.repositoryConfig",
      cwd: call.cwd,
      args: call.args,
      ...(call.env === undefined ? {} : { env: call.env }),
    } satisfies ExecuteGitInput).pipe(
      Effect.map((output) => output.stdout),
      Effect.provideService(RepositoryHooks, { _tag: "all" }),
    );
