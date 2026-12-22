import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Semaphore from "effect/Semaphore";

import { gitConfigEnv } from "./gitConfigEnv.ts";
import type { VcsProcessInput, VcsProcessOutput } from "../../vcs/VcsProcess.ts";

/**
 * Whether the server's Git leaves a checkout's own hooks, filters, drivers and helpers unrun. Read
 * once when a Git runner is built; Avalon Flow's server turns it on (`safeGitLayer`).
 */
const AvalonSafeGit = Context.Reference<boolean>("t3/avalon/fence/AvalonSafeGit", {
  defaultValue: () => false,
});

export const safeGitLayer = Layer.succeed(AvalonSafeGit, true);

/** A `git config --list` in the repository a command names, its output as Git printed it. */
export type ListConfig<E> = (call: {
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv | undefined;
  /** More than Git prints for most reads; past it the read fails rather than come back cut short. */
  readonly maxOutputBytes?: number;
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
  "--attr-source",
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
    } else if (arg === "--bare" || /^--(?:git-dir|work-tree)=/.test(arg)) selected.push(arg);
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
  [/^core\.sshcommand$/, () => "ssh"],
  [/^core\.(?:askpass|gitproxy|alternaterefscommand)$/, () => ""],
  [/^remote\..+\.uploadpack$/, () => "git-upload-pack"],
  [/^remote\..+\.receivepack$/, () => "git-receive-pack"],
  [/^gpg\.program$/, () => "gpg"],
  [/^gpg\.openpgp\.program$/, () => "gpg"],
  [/^gpg\.ssh\.program$/, () => "ssh-keygen"],
  [/^gpg\.ssh\.defaultkeycommand$/, () => ""],
  [/^gpg\.x509\.program$/, () => "gpgsm"],
  [/^gpg\..+\.program$/, () => ""],
  [/^protocol\.allow$/, () => "user"],
  [/^protocol\..+\.allow$/, () => "never"],
  [/^submodule\..+\.update$/, (value) => (value?.startsWith("!") ? "checkout" : (value ?? ""))],
];
/** A list Git adds to in order; an empty value clears what came before. */
const HELPER_LIST = /^credential\.(?:.+\.)?helper$/;
const HOOK_COMMAND = /^hook\.(.+)\.command$/;
const FILTER_COMMAND = /^filter\.(.+)\.(?:clean|smudge|process)$/;
const INCLUDE = /^include(?:if\..+)?\.path$/;
const CONDITIONAL_INCLUDE = /^includeif\..+\.path$/;
/** More files than any checkout's includes name; past it the read fails rather than stop short. */
const MAX_INCLUDED_FILES = 256;

/** Set on every command: none of these may run a program the checkout names. */
const ALWAYS: ReadonlyArray<readonly [string, string]> = [
  ["core.hooksPath", "/dev/null"],
  ["core.fsmonitor", "false"],
  ["core.pager", "cat"],
  ["core.editor", ":"],
  ["sequence.editor", ":"],
  // Unconditional, so a submodule's own config can't allow `ext::` either.
  ["protocol.ext.allow", "never"],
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
  // Every helper key feeds one list, so clear it once and replay the person's in their order.
  if ([...planted.keys()].some((key) => HELPER_LIST.test(key))) {
    settings.push(["credential.helper", ""]);
    for (const entry of entries)
      if (TRUSTED_SCOPES.has(entry.scope) && HELPER_LIST.test(entry.key))
        settings.push([entry.key, entry.value ?? ""]);
  }
  const loosened = new Set<string>();
  for (const [key, value] of planted) {
    const kept = trusted.get(key);
    if (HELPER_LIST.test(key)) continue;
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

/** What a module's Git directory holds besides more modules and worktrees; never searched. */
const GIT_DATA: ReadonlySet<string> = new Set([
  "objects",
  "refs",
  "logs",
  "hooks",
  "info",
  "branches",
  "lfs",
]);
/** A `HEAD` Git's `validate_headref()` accepts: a symbolic ref under `refs/`, or an object id. */
const VALID_HEAD = /^(?:ref:\s*refs\/|[0-9a-f]{40}(?:[0-9a-f]{24})?\s*$)/;

/** Git's own repository-selecting variables, which it clears before it runs in a submodule. */
const REPOSITORY_ENV =
  /^GIT_(?:DIR|WORK_TREE|IMPLICIT_WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX|SHALLOW_FILE|GRAFT_FILE|NO_REPLACE_OBJECTS|REPLACE_REF_BASE)$/i;
/** `env` with the repository Git was pointed at unset, as Git runs a submodule's Git. */
const isolated = (base: NodeJS.ProcessEnv, env: NodeJS.ProcessEnv | undefined) => ({
  ...env,
  ...Object.fromEntries(
    Object.keys(base)
      .filter((name) => REPOSITORY_ENV.test(name))
      .map((name) => [name, undefined]),
  ),
});

/** An index's listing for a large checkout: a path and some 50 bytes for each file. */
const INDEX_LISTING_BYTES = 256 * 1024 * 1024;

type StampKind = "existing" | "optional" | "link";
type Stamp = readonly [kind: StampKind, file: string, value: string];

/** The reads this file makes; they run no repository command, so they aren't read for again. */
export const READ_OPERATION = "Avalon.safeGit.repositoryConfig";

const MAX_CACHED_REPOSITORIES = 256;
const SETTLED_MS = 2_000;

export const avalonSafeGit = Effect.gen(function* () {
  const on = yield* AvalonSafeGit;
  const fs = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));
  const path = Option.getOrUndefined(yield* Effect.serviceOption(Path.Path));
  /** A repository's config, kept while none of the files it was read from changed. */
  const cache = new Map<
    string,
    {
      readonly stamps: ReadonlyArray<Stamp>;
      readonly entries: ReadonlyArray<ConfigEntry>;
    }
  >();
  /**
   * Tells a file's change. `existing` must be there; `optional` may be `absent`; `link` is the file
   * itself, not where it points. Undefined: not there when it must be, or changed moments ago.
   */
  const stamp = (kind: StampKind, file: string) =>
    fs === undefined
      ? Effect.succeed<string | undefined>(undefined)
      : Effect.gen(function* () {
          const info = yield* kind === "link" ? fs.lstat(file) : fs.stat(file);
          const changed = Option.getOrUndefined(info.mtime)?.getTime();
          // A file changed in the last moments may have changed after Git read it.
          if (changed === undefined || changed > (yield* Clock.currentTimeMillis) - SETTLED_MS)
            return undefined;
          return `${changed}:${info.size}:${Option.getOrUndefined(info.ino)}`;
        }).pipe(Effect.orElseSucceed(() => (kind === "optional" ? "absent" : undefined)));

  /** Every file the listing came from, and every file its includes name, even one not there yet. */
  const sources = (entries: ReadonlyArray<ConfigEntry>, at: string, home: string | undefined) => {
    if (path === undefined) return undefined;
    const files = new Map<string, StampKind>();
    for (const entry of entries) {
      if (entry.scope === "command") continue;
      if (!entry.origin.startsWith("file:")) return undefined;
      const rawOrigin = entry.origin.slice("file:".length);
      const file = path.isAbsolute(rawOrigin)
        ? rawOrigin
        : `${at.replace(/\/+$/, "")}/${rawOrigin}`;
      files.set(file, "existing");
      if (!INCLUDE.test(entry.key) || entry.value === undefined) continue;
      const included = entry.value.startsWith("~/")
        ? home === undefined
          ? undefined
          : `${home.replace(/\/+$/, "")}/${entry.value.slice(2)}`
        : entry.value.startsWith("~")
          ? undefined
          : path.isAbsolute(entry.value)
            ? entry.value
            : `${path.dirname(file).replace(/\/+$/, "")}/${entry.value}`;
      if (included === undefined) return undefined;
      if (!files.has(included)) files.set(included, "optional");
    }
    return files;
  };

  /**
   * Git directories under `folder` (`<common dir>/modules`): every module at any depth, a module's
   * own modules and linked worktrees, through links too. A module's name may hold slashes
   * (`modules/a/b`), so a folder is searched past a `config` of its own.
   */
  const gitDirsUnder = Effect.fnUntraced(function* (folder: string) {
    const found: Array<string> = [];
    if (fs === undefined || path === undefined) return found;
    const isDirectory = (folder: string) =>
      fs.stat(`${folder}/.`).pipe(
        Effect.map((info) => info.type === "Directory" && (info.mode & 0o111) !== 0),
        Effect.orElseSucceed(() => false),
      );
    /** Its common dir (`commondir`, or itself) holds `objects` and `refs` folders. */
    const holdsRepository = Effect.fnUntraced(function* (gitDir: string) {
      let common = gitDir;
      if (yield* fs.exists(path.join(gitDir, "commondir")).pipe(Effect.orElseSucceed(() => true))) {
        const named = Option.getOrUndefined(
          yield* fs.readFileString(path.join(gitDir, "commondir")).pipe(Effect.option),
        )?.replace(/\r?\n$/, "");
        if (!named) return false;
        common = path.resolve(gitDir, named);
      }
      return (
        (yield* isDirectory(path.join(common, "objects"))) &&
        (yield* isDirectory(path.join(common, "refs")))
      );
    });
    const visited = new Set<string>();
    const pending = [folder];
    while (pending.length > 0) {
      const next = pending.pop()!;
      const real = Option.getOrUndefined(yield* fs.realPath(next).pipe(Effect.option));
      if (real === undefined || visited.has(real)) continue;
      visited.add(real);
      const listed = yield* fs.readDirectoryEntries(next).pipe(Effect.orElseSucceed(() => []));
      const names = new Set(listed.map((entry) => entry.name));
      if (names.has("config") || names.has("config.worktree") || names.has("commondir"))
        found.push(next);
      // As Git's `is_git_directory()`: a decoy `HEAD` alone must not hide a module named `hooks`.
      const repository =
        next !== folder &&
        names.has("HEAD") &&
        (yield* holdsRepository(next)) &&
        VALID_HEAD.test(
          yield* fs.readFileString(path.join(next, "HEAD")).pipe(Effect.orElseSucceed(() => "")),
        );
      for (const entry of listed) {
        if (repository && GIT_DATA.has(entry.name)) continue;
        const child = path.join(next, entry.name);
        if (
          entry.type === "Directory" ||
          (entry.type === "SymbolicLink" &&
            (yield* fs.stat(child).pipe(Effect.option)).pipe(
              Option.exists((info) => info.type === "Directory"),
            ))
        )
          pending.push(child);
      }
    }
    return found;
  });

  /**
   * Every other repository a command may read config from: the superproject's modules, and each
   * gitlink staged in its index (populated, with no `.gitmodules` or module needed), recursively.
   * `gitlinks` tells whether any was staged; `git status` and `git diff` look into each.
   */
  const nestedGitDirs = Effect.fnUntraced(function* <E>(at: {
    readonly selectors: ReadonlyArray<string>;
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv | undefined;
    readonly base: NodeJS.ProcessEnv;
    readonly list: ListConfig<E>;
    readonly commonDir: string;
    readonly gitDir: string | undefined;
  }) {
    const gitDirs: Array<string> = [];
    let gitlinks = false;
    if (fs === undefined || path === undefined) return { gitDirs, gitlinks };
    const realOf = (folder: string) => fs.realPath(folder).pipe(Effect.orElseSucceed(() => folder));
    const seen = new Set([yield* realOf(at.gitDir ?? at.commonDir)]);
    const add = Effect.fnUntraced(function* (dir: string) {
      const real = yield* realOf(dir);
      if (seen.has(real)) return;
      seen.add(real);
      gitDirs.push(dir);
    });
    const addModules = Effect.fnUntraced(function* (commonDir: string) {
      for (const dir of yield* gitDirsUnder(path.join(commonDir, "modules"))) yield* add(dir);
    });
    yield* addModules(at.commonDir);
    const subEnv = isolated(at.base, at.env);
    const tops = new Set<string>();
    const pending = [
      { args: at.selectors, cwd: at.cwd, env: at.env, gitDir: at.gitDir ?? at.commonDir },
    ];
    while (pending.length > 0) {
      const repository = pending.pop()!;
      const top = Option.getOrUndefined(
        yield* at
          .list({
            args: [...repository.args, "rev-parse", "--show-toplevel"],
            cwd: repository.cwd,
            env: repository.env,
          })
          .pipe(Effect.option),
      )?.trim();
      // No work tree: nothing for Git to look into.
      if (!top) continue;
      const realTop = yield* realOf(top);
      if (tops.has(realTop)) continue;
      tops.add(realTop);
      const staged = yield* at.list({
        args: ["--git-dir", repository.gitDir, "--work-tree", top, "ls-files", "--stage", "-z"],
        cwd: top,
        env: repository.env,
        maxOutputBytes: INDEX_LISTING_BYTES,
      });
      for (const record of staged.split("\0")) {
        if (!record.startsWith("160000 ")) continue;
        gitlinks = true;
        const worktree = path.join(top, record.slice(record.indexOf("\t") + 1));
        // Git opens a gitlink's repository only through its `.git`, a folder or a `gitdir:` file.
        if (!(yield* fs.exists(path.join(worktree, ".git")).pipe(Effect.orElseSucceed(() => true))))
          continue;
        const located = Option.getOrUndefined(
          yield* at
            .list({
              args: [
                "rev-parse",
                "--path-format=absolute",
                "--absolute-git-dir",
                "--git-common-dir",
              ],
              cwd: worktree,
              env: subEnv,
            })
            .pipe(Effect.option),
        )?.split("\n");
        const gitDir = located?.[0]?.trim();
        if (!gitDir) continue;
        yield* add(gitDir);
        const commonDir = located?.[1]?.trim();
        if (commonDir) yield* addModules(commonDir);
        pending.push({ args: [], cwd: worktree, env: subEnv, gitDir });
      }
    }
    return { gitDirs, gitlinks };
  });

  /**
   * Every file a repository's `includeIf` names, read whether or not its condition holds now: a
   * command can make it hold (`worktree add -b`, a submodule's `gitdir:` through a link).
   */
  const dormantIncludes = Effect.fnUntraced(function* <E>(
    entries: ReadonlyArray<ConfigEntry>,
    originsAt: string,
    home: string | undefined,
    cwd: string,
    env: NodeJS.ProcessEnv | undefined,
    list: ListConfig<E>,
  ) {
    const found: Array<ConfigEntry> = [];
    if (fs === undefined || path === undefined) return found;
    const realOf = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => file));
    /** `~user/…` as Git expands it, from the user's passwd entry; one it can't expand is refused. */
    const userPath = (value: string) =>
      list({
        args: ["-c", `avalon.path=${value}`, "config", "--type=path", "--get", "avalon.path"],
        cwd,
        env,
      }).pipe(
        Effect.map((expanded) => expanded.replace(/\n$/, "")),
        Effect.filterOrFail((expanded) => expanded.startsWith("/")),
        Effect.orDie,
      );
    const visited = new Set<string>();
    const pending = [...entries];
    while (pending.length > 0) {
      const entry = pending.pop()!;
      if (
        TRUSTED_SCOPES.has(entry.scope) ||
        !CONDITIONAL_INCLUDE.test(entry.key) ||
        !entry.value ||
        !entry.origin.startsWith("file:")
      )
        continue;
      const rawOrigin = entry.origin.slice("file:".length);
      const origin = path.isAbsolute(rawOrigin)
        ? rawOrigin
        : `${originsAt.replace(/\/+$/, "")}/${rawOrigin}`;
      const target = entry.value.startsWith("~/")
        ? home === undefined
          ? undefined
          : `${home.replace(/\/+$/, "")}/${entry.value.slice(2)}`
        : entry.value.startsWith("~")
          ? yield* userPath(entry.value)
          : path.isAbsolute(entry.value)
            ? entry.value
            : `${path.dirname(origin).replace(/\/+$/, "")}/${entry.value}`;
      if (target === undefined) continue;
      if (!(yield* fs.exists(target).pipe(Effect.orElseSucceed(() => true)))) continue;
      // Its own includes resolve against the folder it was named in, not the one a link leads to.
      const real = `${yield* realOf(path.dirname(target))}\0${yield* realOf(target)}`;
      if (visited.has(real)) continue;
      visited.add(real);
      if (visited.size > MAX_INCLUDED_FILES)
        return yield* Effect.die(new Error("A checkout's config includes too many files to read."));
      const listed = yield* list({
        args: [
          "config",
          "--file",
          target,
          "--includes",
          "--list",
          "--show-scope",
          "--show-origin",
          "--null",
        ],
        cwd,
        env,
      });
      for (const included of parseList(listed)) {
        const untrusted = { ...included, scope: "local" };
        found.push(untrusted);
        pending.push(untrusted);
      }
    }
    return found;
  });

  const repositoryConfig = Effect.fnUntraced(function* <E>(
    args: ReadonlyArray<string>,
    cwd: string,
    env: NodeJS.ProcessEnv | undefined,
    base: NodeJS.ProcessEnv,
    list: ListConfig<E>,
  ) {
    const selectors = repositorySelectors(args);
    // A config Git finds some other way, or a worktree's own config, is read every time.
    const cacheable =
      fs !== undefined &&
      path !== undefined &&
      selectors.every((arg, index) => index % 2 === 1 || arg === "-C") &&
      base.GIT_DIR === undefined &&
      base.GIT_WORK_TREE === undefined &&
      base.GIT_COMMON_DIR === undefined;
    let at = cwd;
    // Git chdirs to the work tree it finds, but not for a Git directory it was given.
    let givenGitDir = base.GIT_DIR !== undefined;
    for (let index = 0; index < selectors.length; index++) {
      const arg = selectors[index]!;
      if (arg === "-C") {
        const dir = selectors[++index];
        if (path !== undefined && dir !== undefined) at = path.resolve(at, dir);
      } else if (arg === "--git-dir") {
        givenGitDir = true;
        index++;
      } else if (arg.startsWith("--git-dir=")) {
        givenGitDir = true;
      } else if (arg === "--work-tree") {
        index++;
      }
    }
    const key = [
      at,
      ...Object.entries(base).flatMap(([name, value]) =>
        /^GIT_CONFIG|^GIT_CEILING|^GIT_INDEX_FILE$|^HOME$|^XDG_CONFIG_HOME$/.test(name)
          ? [`${name}=${value}`]
          : [],
      ),
    ].join("\0");
    if (cacheable) {
      const cached = cache.get(key);
      if (cached !== undefined) {
        const current = yield* Effect.forEach(cached.stamps, ([kind, file]) => stamp(kind, file));
        if (
          current.every((value, index) => value !== undefined && value === cached.stamps[index]![2])
        )
          return cached.entries;
        cache.delete(key);
      }
    }
    const entries = yield* list({
      args: [...selectors, "config", "--list", "--show-scope", "--show-origin", "--null"],
      cwd,
      env,
    }).pipe(Effect.map(parseList));
    // Outside a repository there is no common dir, and nothing to cache.
    const located = Option.getOrUndefined(
      yield* list({
        args: [
          ...selectors,
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
          "--absolute-git-dir",
          "--show-cdup",
        ],
        cwd,
        env,
      }).pipe(Effect.option),
    )?.split("\n");
    const commonDir = located?.[0]?.trim() || undefined;
    const gitDir = located?.[1]?.trim() || undefined;
    if (commonDir === undefined || fs === undefined || path === undefined) return entries;
    const modules = path.join(commonDir, "modules");
    const nested = yield* nestedGitDirs({ selectors, cwd, env, base, list, commonDir, gitDir });
    const submoduleEntries: Array<ConfigEntry> = [];
    for (const dir of nested.gitDirs) {
      // In the module's own context, so its `includeIf "onbranch:"` follows its own HEAD.
      const own = yield* list({
        args: ["--git-dir", dir, "config", "--list", "--show-scope", "--show-origin", "--null"],
        cwd,
        env: isolated(base, env),
      }).pipe(Effect.option);
      if (Option.isSome(own)) {
        for (const entry of parseList(own.value))
          if (!TRUSTED_SCOPES.has(entry.scope)) submoduleEntries.push(entry);
        continue;
      }
      // Not a repository Git opens; read its files anyway, as untrusted as the checkout's.
      for (const file of ["config", "config.worktree"].map((name) => path.join(dir, name))) {
        if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => true)))) continue;
        const listed = yield* list({
          args: [
            "config",
            "--file",
            file,
            "--includes",
            "--list",
            "--show-scope",
            "--show-origin",
            "--null",
          ],
          cwd,
          env,
        });
        for (const entry of parseList(listed)) submoduleEntries.push({ ...entry, scope: "local" });
      }
    }
    const read = submoduleEntries.length === 0 ? entries : [...entries, ...submoduleEntries];
    const cdup = located?.[2]?.trim() ?? "";
    const originsAt =
      givenGitDir || path.isAbsolute(cdup) || cdup === ""
        ? at
        : `${at.replace(/\/+$/, "")}/${cdup}`;
    const dormant = yield* dormantIncludes(read, originsAt, base.HOME, cwd, env, list);
    const all = dormant.length === 0 ? read : [...read, ...dormant];
    const dotGit = path.join(at, ".git");
    if (
      !cacheable ||
      // Run from a subfolder, origins are relative to another folder than `at`.
      located?.[2]?.trim() !== "" ||
      !entries.some((entry) => entry.scope === "local") ||
      entries.some(
        (entry) => entry.key === "extensions.worktreeconfig" && entry.value !== "false",
      ) ||
      // Which file it includes follows HEAD, which no stamp below watches.
      entries.some((entry) => entry.key.startsWith("includeif.")) ||
      nested.gitlinks ||
      (yield* fs.exists(modules).pipe(Effect.orElseSucceed(() => true)))
    )
      return all;
    const files = sources(entries, at, base.HOME);
    if (files === undefined) return all;
    // `.git` itself, and a linked worktree's pointer to its common dir, choose which config is read.
    files.set(dotGit, "link");
    files.set(modules, "optional");
    // Staging a gitlink changes only the index, and Git then reads that repository's config.
    files.set(
      base.GIT_INDEX_FILE === undefined
        ? path.join(gitDir ?? commonDir, "index")
        : path.resolve(at, base.GIT_INDEX_FILE),
      "optional",
    );
    if (gitDir !== undefined && gitDir !== commonDir)
      files.set(path.join(gitDir, "commondir"), "optional");
    const stamps: Array<Stamp> = [];
    for (const [file, kind] of files) {
      const value = yield* stamp(kind, file);
      if (value === undefined || (file === modules && value !== "absent")) return all;
      stamps.push([kind, file, value]);
    }
    cache.set(key, { stamps, entries: all });
    for (const oldest of cache.keys()) {
      if (cache.size <= MAX_CACHED_REPOSITORIES) break;
      cache.delete(oldest);
    }
    return all;
  });

  /** The `GIT_CONFIG_*` settings a command gets on top of `env`, which already holds the host's. */
  const env = Effect.fnUntraced(function* <E>(
    input: {
      readonly operation?: string | undefined;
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
    const reads =
      at !== undefined &&
      input.operation !== READ_OPERATION &&
      !READS_NO_REPOSITORY.has(input.args[at]!);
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
        : sub === "blame" || sub === "annotate"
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
            operation: READ_OPERATION,
            command: "git",
            args: call.args,
            cwd: call.cwd,
            ...(call.env === undefined ? {} : { env: call.env }),
            // A read cut short could leave out the very key it looks for.
            outputMode: "error",
            ...(call.maxOutputBytes === undefined ? {} : { maxOutputBytes: call.maxOutputBytes }),
          }),
        )
        .pipe(Effect.map((output) => output.stdout)),
    );
    return { ...input, env: { ...input.env, ...added }, args: args(input.args) };
  });

  return { env, args, vcs };
});
