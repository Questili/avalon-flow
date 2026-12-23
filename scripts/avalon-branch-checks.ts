// Against the ref a branch merges into: merged PRs' lines kept unless superseded, Avalon migrations
// numbered on with no gap, the instructions version moved exactly when their text did, no sentence
// typed into both Avalon clients, no identity Avalon's branding rejects, a `People-change:` line, hooks only in T3's files.
//   node scripts/avalon-branch-checks.ts <ref> [--days 14] [--root <checkout>]
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { git, gitLines } from "./check-changed.ts";

/** The branch the fork ships from; with no ref, check:changed tries `<remote>/main`. */
export const SHIPPING_BRANCH = "main";
export const MIGRATIONS = "apps/server/src/avalon/persistence/AvalonMigrations.ts";
export const INSTRUCTIONS = "apps/server/src/avalon/lead/instructions.ts";
// Where a base from before the rename from Kin keeps them; remove once no open branch is that old.
const BEFORE_RENAME: Readonly<Record<string, string>> = {
  [MIGRATIONS]: "apps/server/src/kin/persistence/KinMigrations.ts",
  [INSTRUCTIONS]: "apps/server/src/kin/lead/instructions.ts",
};
const showAt = (root: string, rev: string, file: string) => {
  const read = (name: string) => git(root, ["show", `${rev}:${name}`]);
  const old = BEFORE_RENAME[file];
  return (old === undefined ? read(file) : read(file).pipe(Effect.catch(() => read(old)))).pipe(
    Effect.map((out) => out.toString()),
    Effect.option,
  );
};
const SURVIVAL_SKIP = /(?:\.test\.|\.ndjson$|pnpm-lock|instructions\.ts$|AvalonMigrations\.ts$)/;
const MIN_LINE = 25;
const MIN_ALIVE = 10;
const LOST_SHARE = 0.6;
const SAME_LINE = 0.7;

/** `"146_SendDecidedBy": SendDecidedBy` entries of the migration loader. */
export const migrationIds = (source: string) =>
  [...source.matchAll(/^\s*"(\d+)_(\w+)":/gm)].map((match) => ({
    id: Number(match[1]),
    name: match[2]!,
  }));

export const checkMigrations = (
  base: ReadonlyArray<{ readonly id: number; readonly name: string }>,
  head: ReadonlyArray<{ readonly id: number; readonly name: string }>,
) => {
  const problems: Array<string> = [];
  const highest = Math.max(0, ...base.map((one) => one.id));
  const seen = new Map<number, string>();
  for (const one of head) {
    const other = seen.get(one.id);
    if (other !== undefined)
      problems.push(`Avalon migration ${one.id} is used twice (${other}, ${one.name}).`);
    seen.set(one.id, one.name);
  }
  const known = new Set(base.map((one) => `${one.id}_${one.name}`));
  const added = head
    .filter((one) => !known.has(`${one.id}_${one.name}`))
    .toSorted((a, b) => a.id - b.id);
  // Effect's Migrator skips an id below one a host already ran, so a gap left for another
  // branch, or a number below the base's, never runs where the higher one landed first.
  added.forEach((one, index) => {
    if (one.id !== highest + 1 + index)
      problems.push(
        `Avalon migration ${one.id}_${one.name} must be ${highest + 1 + index}: the next free number above the base's highest (${highest}), with no gap.`,
      );
  });
  return problems;
};

const LEGACY_VERSION = /^export const instructions = `instructions-version: (\d+)\n/;
const SECTION_VERSION = /^export const instructionVersion = (\d+);$/m;
const SECTION_LIST = /^const instructionSections:[^\n]+ = \[\n([\s\S]+?)^\];/m;
const SECTION =
  /tag:\s*"(guarding|ordinary)",\s*text:\s*`((?:\\.|[^`])*)`(?:,\s*leadingSuffix:\s*`((?:\\.|[^`])*)`)?/gs;
const SYSTEM_RENDER = /^export const instructions = renderInstructions\("system"\);$/m;

const instructionParts = (source: string) => {
  const legacy = LEGACY_VERSION.exec(source);
  if (legacy)
    return { version: Number(legacy[1]), body: source.slice(legacy[0].length), leading: undefined };
  const version = SECTION_VERSION.exec(source);
  const list = SECTION_LIST.exec(source)?.[1];
  const render = SYSTEM_RENDER.exec(source);
  if (version === null || list === undefined || render === null) return undefined;
  const sections = [...list.matchAll(SECTION)];
  if (sections.length === 0) return undefined;
  const body = sections.map((section) => section[2]).join("\n\n");
  const leading = [
    ...sections.filter((one) => one[1] === "guarding"),
    ...sections.filter((one) => one[1] === "ordinary"),
  ]
    .map((one) => (one[3] === undefined ? one[2] : `${one[2]}\n\n${one[3]}`))
    .join("\n\n");
  return {
    version: Number(version[1]),
    body: `\n${body}\n\n\`;${source.slice(render.index + render[0].length)}`,
    leading,
    hasLeadingOnly: sections.some((section) => section[3] !== undefined),
  };
};
export const instructionsVersion = (source: string) => instructionParts(source)?.version;

/**
 * `mergeBase` is where the branch left the ref, `tip` the ref now, `head` the branch.
 * `mergedPrs` counts PRs already merged between the ref and head, as in a release range.
 */
export const checkInstructions = (input: {
  readonly mergeBase: string;
  readonly tip: string;
  readonly head: string;
  readonly mergedPrs?: number;
}) => {
  const before = instructionParts(input.mergeBase);
  const after = instructionParts(input.head);
  const tip = instructionsVersion(input.tip);
  if (before === undefined || tip === undefined || after === undefined)
    return [`${INSTRUCTIONS} must declare its instructions version and body.`];
  const { version: was } = before;
  const { version: now } = after;
  const changed =
    after.body !== before.body ||
    (before.leading !== undefined
      ? after.leading !== before.leading
      : after.hasLeadingOnly === true);
  const most = tip + 1 + (input.mergedPrs ?? 0);
  if (changed && most > tip + 1 && (now <= tip || now > most))
    return [
      `The agent instructions changed over ${input.mergedPrs} merged PRs, so their version is ${tip + 1} to ${most}, not ${now}.`,
    ];
  if (changed && most === tip + 1 && now !== tip + 1)
    return [
      `The agent instructions changed, so their version is ${tip + 1} (one above the base's ${tip}), not ${now}.${tip !== was ? " Merge the base first: it moved." : ""}`,
    ];
  if (!changed && now !== was)
    return [`The agent instructions text is unchanged, so keep version ${was}, not ${now}.`];
  return [];
};

/** Distinct added lines long enough to be someone's work, per file, from a `-U0` diff. */
export const addedLines = (diff: string, min = MIN_LINE) => {
  const files = new Map<string, Set<string>>();
  let current: Set<string> | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/^b\//, "");
      current = path === "/dev/null" ? undefined : new Set();
      if (current !== undefined) files.set(path, current);
    } else if (current !== undefined && line.startsWith("+") && !line.startsWith("+++")) {
      const text = line.slice(1).trim();
      if (text.length >= min) current.add(text);
    }
  }
  return files;
};

export type Merged = {
  readonly pr: number;
  readonly files: ReadonlyMap<string, ReadonlySet<string>>;
};

const tokens = (line: string) => new Set(line.match(/[A-Za-z0-9_$]+|[^\sA-Za-z0-9_$]/g) ?? []);
/** A line edited in place (a rename, a new argument) shares most of its tokens with the old. */
const keptAsVariant = (line: string, candidates: ReadonlyArray<ReadonlySet<string>>) => {
  const mine = tokens(line);
  return candidates.some((other) => {
    let shared = 0;
    for (const token of mine) if (other.has(token)) shared++;
    return shared / Math.max(mine.size, other.size) >= SAME_LINE;
  });
};

const WILDCARD = /[*?[\]]/;

const validateSupersededPath = (
  raw: string,
): { readonly path?: string; readonly problem?: string } => {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "." || trimmed === "./" || trimmed === "/")
    return {
      problem: `Supersedes-path: "${trimmed}" is too broad; name a specific file or subdirectory prefix.`,
    };
  if (WILDCARD.test(trimmed))
    return {
      problem: `Supersedes-path: "${trimmed}" must not contain wildcards; name an explicit file or directory prefix.`,
    };
  if (trimmed.startsWith("/") || trimmed.includes("\\"))
    return {
      problem: `Supersedes-path: "${trimmed}" must be a repo-relative forward-slash path.`,
    };
  const normalized = trimmed.replace(/\/+$/, "");
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".."))
    return {
      problem: `Supersedes-path: "${trimmed}" must be a clean repo-relative path without ".", "..", or empty segments.`,
    };
  const isTwoSegmentFile =
    segments.length === 2 && !trimmed.endsWith("/") && /\.[A-Za-z0-9]+$/.test(segments[1]!);
  if (segments.length < 3 && !isTwoSegmentFile)
    return {
      problem: `Supersedes-path: "${trimmed}" is too broad; name a specific file or a subdirectory at least three segments deep.`,
    };
  return { path: normalized };
};

export const supersededPathsIn = (messages: string | ReadonlyArray<string>) => {
  // When given individual commit messages (oldest to newest, matching `branchCommits`), the latest
  // commit declaring `Supersedes-path:` wins so a typo can be fixed in a follow-up commit without
  // rewriting git history.
  const list = typeof messages === "string" ? [messages] : messages;
  const target = list.findLast((message) => /^Supersedes-path:[ \t]*.*$/im.test(message)) ?? "";
  const paths: Array<string> = [];
  const problems: Array<string> = [];
  const seen = new Set<string>();
  for (const match of target.matchAll(/^Supersedes-path:[ \t]*(.*)$/gim)) {
    const rawList = match[1]!.trim();
    if (rawList === "") {
      problems.push(
        "Supersedes-path: value is empty; name a specific file or subdirectory prefix.",
      );
      continue;
    }
    for (const part of rawList.split(",")) {
      const entry = part.trim();
      if (entry === "") continue;
      const result = validateSupersededPath(entry);
      if (result.problem !== undefined) problems.push(result.problem);
      else if (result.path !== undefined && !seen.has(result.path)) {
        seen.add(result.path);
        paths.push(result.path);
      }
    }
  }
  return { paths, problems };
};

const pathSuperseded = (file: string, prefixes: ReadonlyArray<string>) =>
  prefixes.some((prefix) => file === prefix || file.startsWith(`${prefix}/`));

/** Each PR's added lines still on the ref's tip, and how many of those the branch removed. */
export const checkSurvival = (input: {
  readonly merged: ReadonlyArray<Merged>;
  readonly tip: (path: string) => string | undefined;
  readonly head: (path: string) => string | undefined;
  readonly superseded: ReadonlySet<number>;
  readonly supersededPaths?: ReadonlyArray<string>;
}) => {
  const problems: Array<string> = [];
  const validPaths: Array<string> = [];
  for (const raw of input.supersededPaths ?? []) {
    const result = validateSupersededPath(raw);
    if (result.problem !== undefined) problems.push(result.problem);
    else if (result.path !== undefined) validPaths.push(result.path);
  }
  const lines = (text: string | undefined) =>
    new Set((text ?? "").split("\n").map((l) => l.trim()));
  for (const { pr, files } of input.merged) {
    if (input.superseded.has(pr)) continue;
    for (const [path, added] of files) {
      if (pathSuperseded(path, validPaths)) continue;
      const onTip = lines(input.tip(path));
      const alive = [...added].filter((line) => onTip.has(line));
      if (alive.length < MIN_ALIVE) continue;
      const onHead = lines(input.head(path));
      const missing = alive.filter((line) => !onHead.has(line));
      const variants = [...onHead].filter((line) => line.length >= MIN_LINE).map(tokens);
      const lost = missing.filter((line) => !keptAsVariant(line, variants)).length;
      if (lost / alive.length > LOST_SHARE)
        problems.push(
          `${path}: this branch removes ${lost} of the ${alive.length} lines #${pr} added. Merge the base and keep its work, or say why in a commit: \`Supersedes: #${pr}\` or \`Supersedes-path: ${path}\`.`,
        );
    }
  }
  return problems;
};

export const supersededIn = (messages: string) =>
  new Set(
    [...messages.matchAll(/^Supersedes:\s*((?:#\d+[\s,]*)+)$/gim)].flatMap((match) =>
      [...match[1]!.matchAll(/#(\d+)/g)].map((one) => Number(one[1])),
    ),
  );

export const AVALON_COPY_DIRS = {
  web: "apps/web/src/avalon",
  phone: "apps/mobile/src/features",
} as const;
const MIN_WORDS = 3;
const HOLE = /\$\{(?:[^{}`]|`[^`]*`|\{[^{}]*\})*\}/;
const TEMPLATE = /`((?:[^`\\$]|\\.|\$(?!\{)|\$\{(?:[^{}`]|`[^`]*`|\{[^{}]*\})*\})*)`/g;

/**
 * The sentences a source file shows people: string literals and JSX text, split at sentence ends,
 * kept when they start with a capital and have three or more words.
 */
export const avalonSentences = (source: string) => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const texts = [
    ...[...code.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g)].map(
      (match) => match[1] ?? match[2] ?? "",
    ),
    // Template literals (one level of nesting) and JSX text, cut at each `${…}` or `{…}` hole.
    ...[...code.matchAll(TEMPLATE)].flatMap((match) => match[1]!.split(HOLE)),
    ...[...code.matchAll(/>([^<>{}]+)(?=[<{])|\}([^<>{}]+)(?=<)/g)]
      .map((match) => match[1] ?? match[2] ?? "")
      // Code between a `>` or `}` and a `<` (a comparison, a generic) is not JSX text.
      .filter((text) => !text.includes("=")),
  ];
  return texts
    .flatMap((text) =>
      text
        .replace(/\\n/g, " ")
        .replace(/\\(["'])/g, "$1")
        .split(/(?<=[.!?…])\s+/),
    )
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(
      (text) =>
        /^[A-Z]/.test(text) &&
        text.split(" ").filter((word) => /[A-Za-z]/.test(word)).length >= MIN_WORDS,
    );
};

/** Words typed into both Avalon clients on purpose, each for a reason. */
export const AVALON_COPY_IN_BOTH: Readonly<Record<string, string>> = {
  "New Computer Modern":
    "a font's name, matched against the brand's font, not words a person reads",
  "A link in “":
    "web shows the address in a box under the sentence; the phone's alert writes it into the sentence",
};

/** One key for a sentence and its drifted twin: end punctuation, capitals, "Could not", "...". */
const copyKey = (sentence: string) =>
  sentence
    .toLowerCase()
    .replace(/\bcould not\b/g, "couldn't")
    .replace(/\.\.\./g, "…")
    .replace(/[.!?:…]+$/, "");

/** A sentence typed into both Avalon clients belongs in client-runtime, which both render. */
export const checkSharedCopy = (
  web: ReadonlyMap<string, string>,
  phone: ReadonlyMap<string, string>,
) => {
  const where = (files: ReadonlyMap<string, string>) => {
    const found = new Map<string, { readonly sentence: string; readonly file: string }>();
    for (const [file, source] of files)
      for (const sentence of avalonSentences(source)) {
        const key = copyKey(sentence);
        if (!(sentence in AVALON_COPY_IN_BOTH) && !found.has(key))
          found.set(key, { sentence, file });
      }
    return found;
  };
  const onPhone = where(phone);
  return [...where(web)].flatMap(([key, { sentence, file }]) => {
    const twin = onPhone.get(key);
    if (twin === undefined) return [];
    const words =
      twin.sentence === sentence ? `"${sentence}"` : `"${sentence}" / "${twin.sentence}"`;
    return [
      `avalon copy: ${words} is typed into ${file} and ${twin.file}; move it into a client-runtime/src/avalon presentation module and render it from both.`,
    ];
  });
};

export const AVALON_SHARED_HOOKS_DIR = "packages/client-runtime/src/avalon/react";
/** Hook files still in both apps, each for a reason; an entry goes when its pair does. */
export const AVALON_HOOK_FILES_IN_BOTH: Readonly<Record<string, string>> = {
  "useAvalonHost.ts": "each app finds its host through its own connection and pairing",
  "useAvalonMoneyLive.ts": "web counts its own session as owner level; the phone reads the host",
  "useAvalonOpenChat.ts": "each app opens a chat through its own navigation and draft store",
};
/** Hooks written in both apps' copies of one file, each for a reason; an entry goes with its copy. */
export const AVALON_HOOKS_IN_BOTH: Readonly<Record<string, string>> = {};

const hookFileName = (file: string) => /\/(use[A-Z]\w*\.tsx?)$/.exec(file)?.[1];
const callsSharedHooks = (source: string) =>
  /from "@t3tools\/client-runtime\/avalon\/react\/\w+"/.test(source) &&
  /\bmakeAvalon\w*Hooks\(/.test(source);
const declaredHooks = (source: string) =>
  new Set(
    [...source.matchAll(/^export (?:async )?(?:function|const) (use[A-Z]\w*)\b/gm)].map(
      (match) => match[1]!,
    ),
  );
/** What the shared factories hand back: the names in each `makeAvalon…Hooks` return. */
export const sharedHookNames = (shared: ReadonlyMap<string, string>) =>
  new Set(
    [...shared.values()].flatMap((source) =>
      [...source.matchAll(/^ {2}return \{([^}]*)\};\n\}/gm)].flatMap((match) =>
        match[1]!
          .split(",")
          .map((name) => name.trim())
          .filter((name) => /^use[A-Z]/.test(name)),
      ),
    ),
  );

/**
 * An Avalon data hook is written once, in client-runtime's avalon/react factories. Fails on a hook file
 * named the same in both apps that doesn't call a factory, a hook written in both apps' copies of
 * one file, or an app writing a hook a factory already hands back. Name-based, never look-alike.
 */
export const checkAvalonHookCopies = (
  web: ReadonlyMap<string, string>,
  phone: ReadonlyMap<string, string>,
  shared: ReadonlyMap<string, string>,
) => {
  const problems: Array<string> = [];
  const byName = (files: ReadonlyMap<string, string>) => {
    const named = new Map<string, { readonly file: string; readonly source: string }>();
    for (const [file, source] of files) {
      const name = hookFileName(file);
      if (name !== undefined) named.set(name, { file, source });
    }
    return named;
  };
  const [onWeb, onPhone] = [byName(web), byName(phone)];
  const both = [...onWeb.keys()].filter((name) => onPhone.has(name)).toSorted();
  for (const name of both) {
    const [a, b] = [onWeb.get(name)!, onPhone.get(name)!];
    if (name in AVALON_HOOK_FILES_IN_BOTH) continue;
    if (!callsSharedHooks(a.source) || !callsSharedHooks(b.source)) {
      problems.push(
        `avalon hooks: ${a.file} and ${b.file} are one hook file in both apps; write it once in ${AVALON_SHARED_HOOKS_DIR} as a makeAvalon…Hooks factory and call it from both.`,
      );
      continue;
    }
    const twice = [...declaredHooks(a.source)].filter((hook) => declaredHooks(b.source).has(hook));
    for (const hook of twice.filter((hook) => !(hook in AVALON_HOOKS_IN_BOTH)))
      problems.push(
        `avalon hooks: ${hook} is written in both ${a.file} and ${b.file}; move it into the factory they call.`,
      );
  }
  // A checkout without the shared factories (a fixture) has no Avalon hooks to list.
  for (const name of shared.size === 0 ? [] : Object.keys(AVALON_HOOK_FILES_IN_BOTH))
    if (!both.includes(name))
      problems.push(
        `avalon hooks: ${name} is no longer in both apps; take it out of AVALON_HOOK_FILES_IN_BOTH.`,
      );
  const declaredAnywhere = new Set(
    [...web.values(), ...phone.values()].flatMap((source) => [...declaredHooks(source)]),
  );
  for (const hook of shared.size === 0 ? [] : Object.keys(AVALON_HOOKS_IN_BOTH))
    if (!declaredAnywhere.has(hook))
      problems.push(`avalon hooks: ${hook} is gone; take it out of AVALON_HOOKS_IN_BOTH.`);
  const shipped = sharedHookNames(shared);
  for (const [file, source] of [...web, ...phone])
    for (const hook of declaredHooks(source))
      if (shipped.has(hook))
        problems.push(
          `avalon hooks: ${file} writes ${hook}, which ${AVALON_SHARED_HOOKS_DIR} already hands back; use the shared one.`,
        );
  return problems;
};

const PEOPLE_READ = [
  "apps/web/src/avalon/",
  "apps/web/src/components/sidebar/",
  "apps/mobile/src/",
  "packages/client-runtime/src/avalon/",
  "apps/server/src/avalon/",
  "branding/",
];
const TEST_FILE = /(?:\.test\.|\/test\/|\/__tests__\/)/;

/** A file whose result a person or an agent reads: its change says what they will notice. */
export const readByPeople = (file: string) =>
  !TEST_FILE.test(file) &&
  !file.startsWith("apps/server/src/avalon/persistence/migrations/") &&
  (PEOPLE_READ.some((dir) => file.startsWith(dir)) ||
    /^evals\/mcp-tool-use\/cases\/avalon[^/]*\.ndjson$/.test(file));

export const APPROVED_GUARDS = "scripts/avalon-approved-guards.json";
/** Something the owner approved; see `checkPeopleChange`. */
const ApprovedGuard = Schema.Struct({
  name: Schema.String,
  approved: Schema.String,
  /** Any change to these files. */
  files: Schema.optional(Schema.Array(Schema.String)),
  /** An added line containing this text, in a file under `under` (or anywhere). */
  added: Schema.optional(Schema.String),
  under: Schema.optional(Schema.Array(Schema.String)),
  /** Any change to these top-level declarations, by file. */
  declarations: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
});
export type ApprovedGuard = typeof ApprovedGuard.Type;
export const ApprovedGuards = Schema.fromJsonString(Schema.Array(ApprovedGuard));
const decodeGuards = Schema.decodeEffect(ApprovedGuards);

/** `export const|function <name>` up to the next line that starts a new top-level statement. */
export const declarationOf = (source: string | undefined, name: string) => {
  const lines = (source ?? "").split("\n");
  const start = lines.findIndex((line) =>
    new RegExp(`^export (?:const|function) ${name}\\b`).test(line),
  );
  if (start === -1) return undefined;
  const end = lines.findIndex((line, index) => index > start && /^[^\s})\]]/.test(line));
  return lines
    .slice(start, end === -1 ? undefined : end)
    .join("\n")
    .trimEnd();
};

export type BranchCommit = {
  readonly sha: string;
  readonly message: string;
  readonly files: ReadonlyArray<string>;
};

/**
 * A branch that changes what a person or an agent reads says so in a `People-change:` line; one
 * that changes something the owner approved says `People-change: approved-item <name>: …`.
 * `added` is the branch's added lines per changed file; `before`/`after` read a file at its ends.
 */
export const checkPeopleChange = (input: {
  readonly commits: ReadonlyArray<BranchCommit>;
  readonly guards: ReadonlyArray<ApprovedGuard>;
  readonly added: ReadonlyMap<string, ReadonlySet<string>>;
  readonly before: (file: string) => string | undefined;
  readonly after: (file: string) => string | undefined;
}) => {
  const said = input.commits.flatMap((commit) =>
    [...commit.message.matchAll(/^People-change:[ \t]*(\S.*)$/gm)].map((match) => ({
      sha: commit.sha,
      text: match[1]!.trim(),
    })),
  );
  const changed = [...new Set(input.commits.flatMap((commit) => commit.files))].filter(
    (file) => !TEST_FILE.test(file),
  );
  const problems: Array<string> = [];
  // Commits are newest first; a line speaks for its own commit and those before it, not later ones.
  const newestSaid = input.commits.findIndex((commit) =>
    said.some(({ sha }) => sha === commit.sha),
  );
  const read = [
    ...new Set(
      input.commits
        .slice(0, newestSaid === -1 ? undefined : newestSaid)
        .flatMap((commit) => commit.files),
    ),
  ].filter(readByPeople);
  const ask =
    "Add a line to the last commit message: `People-change: <what a person already had that now looks, reads or works differently, or is gone>`, or `People-change: none`.";
  if (read.length > 0)
    problems.push(
      (newestSaid === -1
        ? `People-change: this branch changes what a person or an agent reads (${read.join(", ")}), and no commit says what they will notice.\n`
        : `People-change: commits after ${input.commits[newestSaid]!.sha}, the last with a People-change line, change what a person or an agent reads (${read.join(", ")}), and none says what they will notice.\n`) +
        ask,
    );
  // The last commit restates the branch's lines, so whoever merges reads them in one place.
  else if (newestSaid > 0 && changed.some(readByPeople))
    problems.push(
      `People-change: the last commit, ${input.commits[0]!.sha}, has no People-change line, and this branch changes what a person or an agent reads.\n${ask}`,
    );
  const approvedItems = new Set(
    said.flatMap(({ text }) => /^approved-item\s+(\S+?):\s*\S/.exec(text)?.[1] ?? []),
  );
  for (const guard of input.guards) {
    if (approvedItems.has(guard.name)) continue;
    const touched = [
      ...changed.filter((file) => guard.files?.includes(file)),
      ...changed.filter((file) => {
        const text = guard.added;
        if (text === undefined) return false;
        if (guard.under !== undefined && !guard.under.some((dir) => file.startsWith(dir)))
          return false;
        return [...(input.added.get(file) ?? [])].some((line) => line.includes(text));
      }),
      ...Object.entries(guard.declarations ?? {}).flatMap(([file, names]) =>
        changed.includes(file)
          ? names
              .filter(
                (name) =>
                  declarationOf(input.before(file), name) !==
                  declarationOf(input.after(file), name),
              )
              .map((name) => `${name} in ${file}`)
          : [],
      ),
    ];
    if (touched.length > 0)
      problems.push(
        `People-change: this branch changes ${[...new Set(touched)].join(", ")}, which the owner approved as it is: ${guard.approved}\n` +
          `Change it only with his yes on the before and after, then add to the last commit message: \`People-change: approved-item ${guard.name}: <what changes>\`.`,
      );
  }
  const notes =
    said.length === 0 ? [] : ["People-change:", ...said.map(({ sha, text }) => `  ${sha} ${text}`)];
  return { problems, notes };
};

/** The branch's own commits since `from`, merges left out: a merge says nothing of its own. */
export const branchCommits = Effect.fn("avalonBranchChecks.commits")(function* (
  root: string,
  from: string,
) {
  const log = (yield* git(root, [
    "log",
    "--no-merges",
    "--no-renames",
    "--name-only",
    "--format=%x1e%h%x1f%B%x1f",
    `${from}..HEAD`,
  ])).toString();
  return log
    .split("\x1e")
    .slice(1)
    .map((record) => {
      const [sha = "", message = "", files = ""] = record.split("\x1f");
      return { sha, message, files: files.split("\n").filter((file) => file !== "") };
    });
});

/** Avalon's own screens and messages: the web and phone clients', the server's and client-runtime's. */
const AVALON_NAME_DIRS = [
  AVALON_COPY_DIRS.web,
  "apps/mobile/src/features/chats",
  "apps/server/src/avalon",
  "packages/client-runtime/src/avalon",
];
// isTestPath in scripts/lib/avalonBrandEngine.ts; that module loads a native parser this script avoids.
const TEST_PATH =
  /(^|\/)(test|tests|__tests__|testkit|fixtures)\/|\.(test|spec|testkit|fixture)\.[^/]+$/;
const LITERAL_OR_COMMENT =
  /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

/** The product is Avalon; "T3 Avalon" is not its name anywhere a person reads it. Comments don't count. */
export const checkProductName = (files: ReadonlyMap<string, string>) =>
  [...files]
    .filter(([file]) => !TEST_PATH.test(file))
    .flatMap(([file, source]) =>
      source
        // A comment goes, keeping its line breaks so line numbers stay right.
        .replace(
          LITERAL_OR_COMMENT,
          (match, literal: string | undefined) => literal ?? match.replace(/[^\n]/g, ""),
        )
        .split("\n")
        .flatMap((line, index) =>
          /\bT3 Avalon\b/.test(line)
            ? [`avalon name: ${file}:${index + 1} says "T3 Avalon"; the product is called Avalon.`]
            : [],
        ),
    );

/**
 * Avalon's checks read Avalon's files at the ref. Upstream's `main` has none, so
 * against it they would skip silently; they run against the closest Avalon trunk instead.
 */
export const avalonTrunk = Effect.fn("avalonBranchChecks.avalonTrunk")(function* (
  root: string,
  ref: string,
) {
  const hasAvalon = (rev: string) => showAt(root, rev, MIGRATIONS).pipe(Effect.map(Option.isSome));
  if (yield* hasAvalon(ref)) return { ref, note: undefined };
  let closest: { ref: string; ahead: number } | undefined;
  for (const trunk of yield* gitLines(root, [
    "for-each-ref",
    "--format=%(refname:short)",
    `refs/heads/${SHIPPING_BRANCH}`,
    `refs/remotes/*/${SHIPPING_BRANCH}`,
  ])) {
    if (!(yield* hasAvalon(trunk))) continue;
    const ahead = Number(
      (yield* git(root, ["rev-list", "--count", `${trunk}..HEAD`])).toString().trim(),
    );
    if (closest === undefined || ahead < closest.ahead) closest = { ref: trunk, ahead };
  }
  if (closest === undefined)
    return yield* Effect.fail(
      `avalon branch: ${ref} has no ${MIGRATIONS}, so the migration and instructions checks can't run against it, and no Avalon trunk (main, <remote>/main) was found. Pass the Avalon branch this one merges into.`,
    );
  return {
    ref: closest.ref,
    note: `avalon branch: ${ref} has no Avalon files, so these checks ran against ${closest.ref}.`,
  };
});
/** All checks for the branch at `root` against `ref`: problems, or none, and notes to print. */
export const avalonBranchChecks = Effect.fn("avalonBranchChecks")(function* (
  root: string,
  asked: string,
  days: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const show = (rev: string, file: string) => showAt(root, rev, file);
  const onDisk = (file: string) => fs.readFileString(path.join(root, file)).pipe(Effect.option);
  const trunk = (yield* fs.exists(path.join(root, MIGRATIONS)))
    ? yield* avalonTrunk(root, asked)
    : { ref: asked, note: undefined };
  const ref = trunk.ref;
  const mergeBase = (yield* git(root, ["merge-base", "HEAD", ref])).toString().trim();
  // PRs already merged between the ref and head, newest first: a release range, not one branch.
  const prMerges = (yield* gitLines(root, [
    "log",
    "--first-parent",
    "--merges",
    "--format=%H %s",
    `${mergeBase}..HEAD`,
  ]))
    .filter((line) => /^\S+ Merge pull request #\d+/.test(line))
    .map((line) => line.split(" ")[0]!);
  const mergedPrs = prMerges.length;
  // Each merged PR passed survival against its own base; only work on top of the last one is new.
  const survivalRef = prMerges[0] ?? ref;
  const survivalBase = prMerges[0] ?? mergeBase;
  const changed = (yield* gitLines(root, [
    "diff",
    "--name-only",
    "--no-renames",
    survivalBase,
  ])).filter((file) => !SURVIVAL_SKIP.test(file));
  const problems: Array<string> = [];

  const [baseMigrations, headMigrations] = [
    yield* show(ref, MIGRATIONS),
    yield* onDisk(MIGRATIONS),
  ];
  if (Option.isSome(baseMigrations) && Option.isSome(headMigrations))
    problems.push(
      ...checkMigrations(migrationIds(baseMigrations.value), migrationIds(headMigrations.value)),
    );

  const [was, tip, now] = [
    yield* show(mergeBase, INSTRUCTIONS),
    yield* show(ref, INSTRUCTIONS),
    yield* onDisk(INSTRUCTIONS),
  ];
  if (Option.isSome(was) && Option.isSome(tip) && Option.isSome(now))
    problems.push(
      ...checkInstructions({ mergeBase: was.value, tip: tip.value, head: now.value, mergedPrs }),
    );

  const copyFiles = Effect.fn("avalonBranchChecks.copyFiles")(function* (dir: string) {
    const files = new Map<string, string>();
    for (const file of yield* gitLines(root, ["ls-files", "--", dir])) {
      if (!/\.tsx?$/.test(file) || /\.test\./.test(file)) continue;
      const text = yield* onDisk(file);
      if (Option.isSome(text)) files.set(file, text.value);
    }
    return files;
  });
  const [webFiles, phoneFiles] = [
    yield* copyFiles(AVALON_COPY_DIRS.web),
    yield* copyFiles(AVALON_COPY_DIRS.phone),
  ];
  problems.push(...checkSharedCopy(webFiles, phoneFiles));
  problems.push(
    ...checkAvalonHookCopies(webFiles, phoneFiles, yield* copyFiles(AVALON_SHARED_HOOKS_DIR)),
  );
  const named = new Map<string, string>();
  for (const dir of AVALON_NAME_DIRS)
    for (const entry of yield* copyFiles(dir)) named.set(...entry);
  problems.push(...checkProductName(named));

  // The iOS build brands a copy and fails on any upstream identity left; catch that here.
  if (yield* fs.exists(path.join(root, "branding/rules.yaml"))) {
    // Loaded here: checkouts without Avalon's branding don't carry avalon-brand.ts and its engine.
    const { avalonBrand } = yield* Effect.promise(() => import("./avalon-brand.ts"));
    const branding = yield* avalonBrand({
      repoRoot: root,
      scan: true,
      target: Option.none(),
      rules: Option.none(),
      check: false,
      updateDriftBaseline: false,
    }).pipe(
      Effect.as(undefined),
      Effect.catchTags({ AvalonBrandError: (error) => Effect.succeed(error.message) }),
    );
    if (branding !== undefined)
      problems.push(`Avalon branding (node scripts/avalon-brand.ts --scan): ${branding}`);
  }

  const guardsText = yield* onDisk(APPROVED_GUARDS);
  const guards = Option.isNone(guardsText)
    ? []
    : yield* decodeGuards(guardsText.value).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            problems.push(`${APPROVED_GUARDS}: ${error.message}`);
            return [];
          }),
        ),
      );
  const commits = yield* branchCommits(root, mergeBase);
  const declared = new Set(guards.flatMap((guard) => Object.keys(guard.declarations ?? {})));
  const before = new Map<string, string | undefined>();
  const after = new Map<string, string | undefined>();
  for (const file of declared) {
    before.set(file, Option.getOrUndefined(yield* show(mergeBase, file)));
    after.set(file, Option.getOrUndefined(yield* show("HEAD", file)));
  }
  const people = checkPeopleChange({
    commits,
    guards,
    added: addedLines(
      (yield* git(root, ["diff", "-U0", "--no-renames", mergeBase, "HEAD"])).toString(),
      1,
    ),
    before: (file) => before.get(file),
    after: (file) => after.get(file),
  });
  problems.push(...people.problems);

  if (changed.length > 0) {
    const commitBodies = (yield* git(root, [
      "log",
      "--reverse",
      "--format=%B%x00",
      `${survivalBase}..HEAD`,
    ]))
      .toString()
      .split("\0")
      .filter((body) => body.length > 0);
    const messages = commitBodies.join("\n");
    const superseded = supersededIn(messages);
    const supersededPaths = supersededPathsIn(commitBodies);
    problems.push(...supersededPaths.problems);

    // Filter to changed files not already excused by Supersedes-path, then pass them as chunked
    // literal pathspecs so git skips unrelated merges at the tree level (avoiding promisor blob
    // downloads for hundreds of untouched PRs on blobless CI checkouts) without hitting ARG_MAX.
    const activeChanged = changed.filter((file) => !pathSuperseded(file, supersededPaths.paths));
    const mergedBySha = new Map<
      string,
      { readonly pr: number; readonly files: Map<string, Set<string>> }
    >();
    const PATHSPEC_CHUNK = 200;
    for (let i = 0; i < activeChanged.length; i += PATHSPEC_CHUNK) {
      const chunk = activeChanged.slice(i, i + PATHSPEC_CHUNK);
      const chunkSet = new Set(chunk);
      const raw = (yield* git(root, [
        "--literal-pathspecs",
        "log",
        "--first-parent",
        "--full-history",
        "--merges",
        `--since=${days}.days.ago`,
        "-m",
        "--no-renames",
        "-p",
        "-U0",
        "--format=%x1e%H%x1f%s%x1f",
        survivalRef,
        "--",
        ...chunk,
      ])).toString();
      for (const record of raw.split("\x1e").slice(1)) {
        const firstSep = record.indexOf("\x1f");
        const secondSep = record.indexOf("\x1f", firstSep + 1);
        if (firstSep === -1 || secondSep === -1) continue;
        const sha = record.slice(0, firstSep).trim();
        const subject = record.slice(firstSep + 1, secondSep);
        const prMatch = /#(\d+)/.exec(subject)?.[1];
        if (!sha || prMatch === undefined) continue;
        const pr = Number(prMatch);
        if (superseded.has(pr)) continue;
        const diff = record.slice(secondSep + 1);
        const parsed = addedLines(diff);
        if (parsed.size === 0) continue;
        let entry = mergedBySha.get(sha);
        for (const [file, added] of parsed) {
          if (!chunkSet.has(file)) continue;
          if (entry === undefined) {
            entry = { pr, files: new Map() };
            mergedBySha.set(sha, entry);
          }
          entry.files.set(file, added);
        }
      }
    }
    const merged: Array<Merged> = [...mergedBySha.values()];
    const files = [...new Set(merged.flatMap((one) => [...one.files.keys()]))];
    const tipText = new Map<string, string | undefined>();
    const headText = new Map<string, string | undefined>();
    yield* Effect.forEach(
      files,
      (file) =>
        Effect.gen(function* () {
          tipText.set(file, Option.getOrUndefined(yield* show(survivalRef, file)));
          headText.set(file, Option.getOrUndefined(yield* onDisk(file)));
        }),
      { concurrency: 8 },
    );
    problems.push(
      ...checkSurvival({
        merged,
        tip: (file) => tipText.get(file),
        head: (file) => headText.get(file),
        superseded,
        supersededPaths: supersededPaths.paths,
      }),
    );
  }
  const notes = [...(trunk.note === undefined ? [] : [trunk.note]), ...people.notes];
  return { problems, notes };
});

export const avalonBranchChecksCommand = Command.make(
  "avalon-branch-checks",
  {
    ref: Argument.String("ref").pipe(Argument.withDescription("The branch this one merges into.")),
    days: Flag.Int("days").pipe(
      Flag.withDescription("How far back merged PRs count for survival."),
      Flag.withDefault(14),
    ),
    root: Flag.String("root").pipe(
      Flag.withDescription("The checkout to check; defaults to this one."),
      Flag.optional,
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = Option.isSome(input.root)
        ? input.root.value
        : yield* path.fromFileUrl(new URL("..", import.meta.url));
      const { problems, notes } = yield* avalonBranchChecks(root, input.ref, input.days);
      for (const note of notes) yield* Console.log(note);
      if (problems.length === 0) return yield* Console.log("avalon branch checks: clean");
      for (const problem of problems) yield* Console.error(problem);
      yield* Effect.sync(() => {
        process.exitCode = 1;
      });
    }).pipe(
      Effect.catch((message) =>
        Console.error(String(message)).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            }),
          ),
        ),
      ),
    ),
).pipe(
  Command.withDescription(
    "Avalon's merge-survival, migration, instructions, shared-copy, branding and People-change checks.",
  ),
);

if (import.meta.main) {
  Command.run(avalonBranchChecksCommand, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
