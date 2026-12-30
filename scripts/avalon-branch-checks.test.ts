// oxlint-disable effecttsgo/node-builtin-import -- launches a child against a temporary checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  addedLines,
  APPROVED_GUARDS,
  ApprovedGuards,
  branchCommits,
  checkInstructions,
  checkPeopleChange,
  checkProductName,
  checkSharedCopy,
  checkAvalonHookCopies,
  AVALON_HOOK_FILES_IN_BOTH,
  checkMigrations,
  checkSurvival,
  declarationOf,
  avalonBranchChecks,
  type ApprovedGuard,
  type BranchCommit,
  avalonSentences,
  MIGRATIONS,
  migrationIds,
  supersededIn,
  supersededPathsIn,
} from "./avalon-branch-checks.ts";

const decodeGuards = Schema.decodeSync(ApprovedGuards);
const loader = (...ids: ReadonlyArray<string>) =>
  ids.map((id) => `  "${id}": ${id.split("_")[1]},`).join("\n");
const instructions = (version: number, body: string) =>
  `export const instructions = \`instructions-version: ${version}\n${body}\`;\n`;
const line = (n: number) => `const invented${n} = makeSomethingLongEnough(${n}, "value");`;

describe("avalon branch checks", () => {
  it("numbers new migrations after the base's highest, with no gap and no repeat", () => {
    const base = migrationIds(loader("87_TeamWork", "88_MoneyRecords"));
    assert.deepStrictEqual(
      checkMigrations(base, migrationIds(loader("87_TeamWork", "88_MoneyRecords", "89_Next"))),
      [],
    );
    // 106 taken while the base was at 88: hosts that run 106 first would skip 89 to 105.
    assert.include(
      checkMigrations(
        base,
        migrationIds(loader("87_TeamWork", "88_MoneyRecords", "106_ChatThreads")),
      )[0],
      "must be 89",
    );
    assert.include(
      checkMigrations(base, migrationIds(loader("87_TeamWork", "88_MoneyRecords", "88_Other")))[0],
      "used twice",
    );
  });

  it("moves the instructions version exactly when their text changes", () => {
    const was = instructions(43, "Old.");
    assert.deepStrictEqual(
      checkInstructions({ mergeBase: was, tip: was, head: instructions(44, "New.") }),
      [],
    );
    assert.deepStrictEqual(checkInstructions({ mergeBase: was, tip: was, head: was }), []);
    // The text changed on 43 after another branch had already taken 43.
    assert.include(
      checkInstructions({
        mergeBase: instructions(42, "Old."),
        tip: was,
        head: instructions(43, "New."),
      })[0],
      "44",
    );
    assert.include(
      checkInstructions({ mergeBase: was, tip: was, head: instructions(44, "Old.") })[0],
      "unchanged",
    );
    // A release range holds merged PRs, each of which went up by one: up to one more per PR.
    const release = { mergeBase: was, tip: was, mergedPrs: 3 };
    assert.deepStrictEqual(checkInstructions({ ...release, head: instructions(46, "New.") }), []);
    assert.include(
      checkInstructions({ ...release, head: instructions(48, "New.") })[0],
      "44 to 47",
    );
    assert.include(
      checkInstructions({ ...release, head: instructions(43, "New.") })[0],
      "44 to 47",
    );
  });

  it("moves the version when the rendering order changes", () => {
    const listed = (version: number, firstGuarding: boolean) =>
      [
        `export const instructionVersion = ${version};`,
        "",
        "const instructionSections: ReadonlyArray<InstructionSection> = [",
        `  { tag: "${firstGuarding ? "guarding" : "ordinary"}", text: \`# One\n\nFirst.\` },`,
        `  { tag: "${firstGuarding ? "ordinary" : "guarding"}", text: \`# Two\n\nSecond.\` },`,
        "];",
        "",
        'export const instructions = renderInstructions("system");',
        "",
      ].join("\n");
    const legacy = instructions(43, "\n# One\n\nFirst.\n\n# Two\n\nSecond.\n\n");
    const was = listed(43, true);
    assert.deepStrictEqual(checkInstructions({ mergeBase: legacy, tip: legacy, head: was }), []);
    assert.include(
      checkInstructions({ mergeBase: was, tip: was, head: listed(43, false) })[0],
      "44",
    );
    assert.deepStrictEqual(
      checkInstructions({ mergeBase: was, tip: was, head: listed(44, false) }),
      [],
    );
  });

  it("refuses a branch that drops most of a merged PR's lines unless it says it supersedes it", () => {
    const added = Array.from({ length: 12 }, (_, n) => line(n));
    const diff = ["+++ b/app/one.ts", ...added.map((text) => `+${text}`), "+short"].join("\n");
    const files = addedLines(diff);
    assert.strictEqual(files.get("app/one.ts")?.size, 12);
    const merged = [{ pr: 330, files }];
    const tip = () => added.join("\n");
    // A merge that dropped the files a PR had just added.
    const reverted = checkSurvival({ merged, tip, head: () => undefined, superseded: new Set() });
    assert.include(reverted[0], "removes 12 of the 12 lines #330 added");
    const said = checkSurvival({
      merged,
      tip,
      head: () => undefined,
      superseded: supersededIn("Supersedes: #330"),
    });
    assert.deepStrictEqual(said, []);
    // A rename edits lines in place; that keeps the work.
    const renamed = added.map((text) => text.replace("value", "values"));
    assert.deepStrictEqual(
      checkSurvival({ merged, tip, head: () => renamed.join("\n"), superseded: new Set() }),
      [],
    );
  });

  it("allows Supersedes-path for matching file or dir prefixes, rejects broad paths, and blocks unlisted paths", () => {
    const addedA = Array.from({ length: 12 }, (_, n) => line(n));
    const addedB = Array.from({ length: 12 }, (_, n) => line(n + 100));
    const diff = [
      "+++ b/apps/server/src/avalon/legacy/one.ts",
      ...addedA.map((text) => `+${text}`),
      "+++ b/apps/server/src/avalon/legacy-extra/two.ts",
      ...addedB.map((text) => `+${text}`),
    ].join("\n");
    const files = addedLines(diff);
    const merged = [{ pr: 410, files }];
    const tip = (path: string) =>
      path === "apps/server/src/avalon/legacy/one.ts" ? addedA.join("\n") : addedB.join("\n");

    // Matching directory prefix (with or without trailing slash) allows only files under that dir,
    // never a sibling sharing a string prefix (`legacy-extra`).
    const dirOnly = supersededPathsIn(
      "refactor: replace legacy\n\nSupersedes-path: apps/server/src/avalon/legacy/",
    );
    assert.deepStrictEqual(dirOnly.problems, []);
    assert.deepStrictEqual(dirOnly.paths, ["apps/server/src/avalon/legacy"]);
    const partial = checkSurvival({
      merged,
      tip,
      head: () => undefined,
      superseded: new Set(),
      supersededPaths: dirOnly.paths,
    });
    assert.lengthOf(partial, 1);
    assert.include(partial[0], "apps/server/src/avalon/legacy-extra/two.ts");

    // Comma- and multi-line-separated exact files and directory prefixes both match.
    const both = supersededPathsIn(
      [
        "refactor: consolidate legacy subsystems",
        "",
        "Supersedes-path: apps/server/src/avalon/legacy, apps/server/src/avalon/other/",
        "Supersedes-path: apps/server/src/avalon/legacy-extra/two.ts",
      ].join("\n"),
    );
    assert.deepStrictEqual(both.problems, []);
    assert.deepStrictEqual(
      checkSurvival({
        merged,
        tip,
        head: () => undefined,
        superseded: new Set(),
        supersededPaths: both.paths,
      }),
      [],
    );

    // Overly broad paths (including top-level app/package dirs), wildcards, absolute paths, and
    // traversal segments are rejected and never bypass.
    for (const bad of [
      ".",
      "./",
      "/",
      "*",
      "**",
      "apps/*",
      "apps/server/*",
      "apps",
      "apps/",
      "apps/server",
      "apps/server/",
      "apps/web",
      "packages/contracts",
      "ops/avalon",
      "../avalon/legacy",
      "/apps/server",
    ]) {
      const parsed = supersededPathsIn(`Supersedes-path: ${bad}`);
      assert.deepStrictEqual(parsed.paths, [], bad);
      assert.lengthOf(parsed.problems, 1, bad);
      const direct = checkSurvival({
        merged,
        tip,
        head: () => undefined,
        superseded: new Set(),
        supersededPaths: [bad],
      });
      assert.isAtLeast(direct.length, 3, bad);
    }

    // Specific two-segment files (e.g. scripts/avalon-branch-checks.ts) are accepted.
    const twoSegFile = supersededPathsIn("Supersedes-path: scripts/avalon-branch-checks.ts");
    assert.deepStrictEqual(twoSegFile.problems, []);
    assert.deepStrictEqual(twoSegFile.paths, ["scripts/avalon-branch-checks.ts"]);

    // A later commit's Supersedes-path trailer replaces an earlier typo without rewriting history.
    const fixedLater = supersededPathsIn([
      "wip: typo\n\nSupersedes-path: apps/server",
      "fix: narrow path\n\nSupersedes-path: apps/server/src/avalon/legacy",
    ]);
    assert.deepStrictEqual(fixedLater.problems, []);
    assert.deepStrictEqual(fixedLater.paths, ["apps/server/src/avalon/legacy"]);

    // Empty trailer is also rejected.
    const empty = supersededPathsIn("Supersedes-path:   ");
    assert.deepStrictEqual(empty.paths, []);
    assert.lengthOf(empty.problems, 1);
  });

  it("refuses a sentence of three or more words typed into both Avalon clients, or its twin", () => {
    const web = `
      // Comments are not copy: Couldn't load the rates.
      export const Rates = (props: { host: string }) => (
        <p className="text-xs text-muted-foreground flex-1 min-w-0">
          Couldn't load the rates. This visual asks to load from <b>{props.host}</b>.
        </p>
      );
      const done = "Saved.";
      const label = \`Open the chat with \${props.host}\`;
      const font = "New Computer Modern";
    `;
    const phone = `
      const title = "Couldn't load the rates";
      const fragment = \`\${host}\${unicode === null ? "" : \`(shown as \${unicode})\`}\\n\\nThis visual asks to load from it.\`;
      const done = "Saved.";
      const label = \`Open the chat with \${title}\`;
      const font = "New Computer Modern";
    `;
    assert.deepStrictEqual(avalonSentences(web).toSorted(), [
      "Couldn't load the rates.",
      "New Computer Modern",
      "Open the chat with",
      "This visual asks to load from",
    ]);
    const said = checkSharedCopy(new Map([["web.tsx", web]]), new Map([["phone.tsx", phone]]));
    // A twin differing only in its full stop counts; short words and a listed one are left alone.
    assert.deepStrictEqual(
      said.map((problem) => problem.split(" is typed")[0]),
      [
        'avalon copy: "Open the chat with"',
        'avalon copy: "Couldn\'t load the rates." / "Couldn\'t load the rates"',
      ],
    );
    const more = checkSharedCopy(
      new Map([["web.tsx", `const more = "Couldn't load more.";`]]),
      new Map([["phone.tsx", `const more = "Could not load more";`]]),
    );
    assert.strictEqual(more.length, 1);
  });

  it("keeps each Avalon data hook in one shared factory, by file and hook name", () => {
    const factory = `export function makeAvalonDealsHooks(app) {
  function useAvalonDeals() {}
  return { useAvalonDeals };
}
`;
    const shared = new Map([
      ["packages/client-runtime/src/avalon/react/avalonDealsHooks.ts", factory],
    ]);
    const caller = `import { makeAvalonDealsHooks } from "@t3tools/client-runtime/avalon/react/avalonDealsHooks";
export const { useAvalonDeals } = makeAvalonDealsHooks(avalonHookApp);
`;
    // Every listed pair still in both apps, so only the case under test speaks.
    const listed = (dir: string) =>
      Object.keys(AVALON_HOOK_FILES_IN_BOTH).map((name) => [`${dir}/${name}`, ""] as const);
    const check = (web: Record<string, string>, phone: Record<string, string>) =>
      checkAvalonHookCopies(
        new Map([...listed("apps/web/src/avalon"), ...Object.entries(web)]),
        new Map([...listed("apps/mobile/src/features/chats/state"), ...Object.entries(phone)]),
        shared,
      ).map((problem) => problem.split(":")[1]!.trim().split(" ")[0]);
    const web = "apps/web/src/avalon/";
    const phone = "apps/mobile/src/features/chats/state/";
    assert.deepStrictEqual(
      check({ [`${web}useAvalonDeals.ts`]: caller }, { [`${phone}useAvalonDeals.ts`]: caller }),
      [],
    );
    assert.deepStrictEqual(
      check(
        { [`${web}useAvalonPeople.ts`]: "export function useAvalonPeople() {}\n" },
        { [`${phone}useAvalonPeople.ts`]: "export function useAvalonPeople() {}\n" },
      ),
      [`${web}useAvalonPeople.ts`],
    );
    const both = caller + "export function useAvalonDealCount() {}\n";
    assert.deepStrictEqual(
      check({ [`${web}useAvalonDeals.ts`]: both }, { [`${phone}useAvalonDeals.ts`]: both }),
      ["useAvalonDealCount"],
    );
    assert.deepStrictEqual(
      check({ [`${web}AvalonDeals.tsx`]: "export function useAvalonDeals() {}\n" }, {}),
      [`${web}AvalonDeals.tsx`],
    );
    const gone = checkAvalonHookCopies(new Map(), new Map(), shared);
    assert.deepStrictEqual(gone.length, Object.keys(AVALON_HOOK_FILES_IN_BOTH).length);
  });

  it("asks a branch people will notice to say what changes for them, and prints what it says", () => {
    const check = (...commits: ReadonlyArray<BranchCommit>) =>
      checkPeopleChange({
        commits,
        guards: [],
        added: new Map(),
        before: () => undefined,
        after: () => undefined,
      });
    const screen = {
      sha: "a1",
      message: "fix(avalon): the brief",
      files: ["apps/web/src/avalon/Brief.tsx"],
    };
    const silent = check(screen);
    assert.include(silent.problems[0], "apps/web/src/avalon/Brief.tsx");
    assert.include(silent.problems[0], "`People-change: none`");
    assert.deepStrictEqual(silent.notes, []);
    // Tests, docs, migrations and non-Avalon eval cases are read by nobody.
    for (const file of [
      "apps/web/src/avalon/Brief.browser.test.tsx",
      "apps/server/src/avalon/work/money.test.ts",
      "docs/avalon/RULES.md",
      "apps/server/src/avalon/persistence/migrations/150_Next.ts",
      "evals/mcp-tool-use/cases/themes.ndjson",
    ])
      assert.deepStrictEqual(
        check({ sha: "b2", message: "test: more", files: [file] }).problems,
        [],
      );
    assert.lengthOf(
      check({ sha: "c3", message: "x", files: ["evals/mcp-tool-use/cases/avalon-owed.ndjson"] })
        .problems,
      1,
    );
    // A line on a later commit covers earlier ones; every line is printed for whoever merges.
    const said = check(
      { sha: "d4", message: "fix(avalon): one\n\nPeople-change: none", files: [] },
      screen,
      {
        sha: "e5",
        message: "fix(avalon): two\n\nPeople-change: the brief's Money title reads Cash",
        files: [],
      },
    );
    assert.deepStrictEqual(said.problems, []);
    assert.deepStrictEqual(said.notes, [
      "People-change:",
      "  d4 none",
      "  e5 the brief's Money title reads Cash",
    ]);
    // A line speaks for its own commit and earlier ones, not for a screen changed after it.
    const later = check(screen, {
      sha: "f6",
      message: "fix(avalon): x\n\nPeople-change: none",
      files: [],
    });
    assert.lengthOf(later.problems, 1);
    assert.include(later.problems[0], "commits after f6");
    assert.include(later.problems[0], "apps/web/src/avalon/Brief.tsx");
    // Every file changed after the last line is named.
    const two = check({ ...screen, sha: "f7", files: ["apps/web/src/avalon/Money.tsx"] }, screen, {
      sha: "f8",
      message: "fix(avalon): x\n\nPeople-change: none",
      files: [],
    });
    assert.lengthOf(two.problems, 1);
    assert.include(two.problems[0], "apps/web/src/avalon/Money.tsx");
    assert.include(two.problems[0], "apps/web/src/avalon/Brief.tsx");
    // The last commit restates the branch's lines, even when only tests came after them.
    const stale = check(
      { sha: "g9", message: "test: more", files: ["apps/web/src/avalon/Brief.browser.test.tsx"] },
      { ...screen, sha: "h1", message: "fix(avalon): the brief\n\nPeople-change: none" },
    );
    assert.lengthOf(stale.problems, 1);
    assert.include(stale.problems[0], "g9");
    // The word alone is not a line.
    assert.lengthOf(check({ ...screen, message: "fix: x\n\nPeople-change:" }).problems, 1);
  });

  it("refuses a change to what the owner approved unless the line names it as approved", () => {
    const guards: ReadonlyArray<ApprovedGuard> = [
      { name: "pictures", approved: "Pebbles.", files: ["apps/web/src/avalon/AvalonAvatar.tsx"] },
      { name: "name", approved: "Avalon.", added: "T3 Avalon", under: ["apps/web/src/avalon/"] },
      {
        name: "gist",
        approved: "One line.",
        declarations: { "packages/contracts/src/avalonPage.ts": ["avalonPageGist"] },
      },
    ];
    const page = (rule: string) =>
      `export const avalonPageGist = (body: string) =>\n  ${rule};\n\nexport const avalonOther = 1;\n`;
    const check = (input: {
      readonly files: ReadonlyArray<string>;
      readonly message?: string;
      readonly added?: ReadonlyArray<readonly [string, string]>;
      readonly after?: string;
    }) =>
      checkPeopleChange({
        commits: [
          {
            sha: "a1",
            message: input.message ?? "fix(avalon): x\n\nPeople-change: none",
            files: input.files,
          },
        ],
        guards,
        added: new Map((input.added ?? []).map(([file, line]) => [file, new Set([line])])),
        before: () => page("body !== ''"),
        after: () => input.after ?? page("body !== ''"),
      }).problems;
    assert.include(
      check({ files: ["apps/web/src/avalon/AvalonAvatar.tsx"] })[0],
      "approved-item pictures",
    );
    assert.deepStrictEqual(
      check({
        files: ["apps/web/src/avalon/AvalonAvatar.tsx"],
        message:
          "fix(avalon): x\n\nPeople-change: approved-item pictures: pebbles are larger in lists",
      }),
      [],
    );
    // Another item's approval does not cover this one.
    assert.lengthOf(
      check({
        files: ["apps/web/src/avalon/AvalonAvatar.tsx"],
        message: "People-change: approved-item name: x",
      }),
      1,
    );
    const titled = ["apps/web/src/avalon/Title.tsx", 'document.title = "T3 Avalon";'] as const;
    assert.include(check({ files: [titled[0]], added: [titled] })[0], "approved-item name");
    // Outside the guarded folders, or in a test, the literal is someone's fixture.
    assert.deepStrictEqual(
      check({ files: ["scripts/x.ts"], added: [["scripts/x.ts", titled[1]]] }),
      [],
    );
    const test = "apps/web/src/avalon/Title.test.tsx";
    assert.deepStrictEqual(check({ files: [test], added: [[test, titled[1]]] }), []);
    // Only the guarded declaration counts; the rest of its file is free to change.
    const avalonPage = "packages/contracts/src/avalonPage.ts";
    assert.include(
      check({ files: [avalonPage], after: page("body.length > 0") })[0],
      "avalonPageGist in packages/contracts/src/avalonPage.ts",
    );
    assert.deepStrictEqual(
      check({
        files: [avalonPage],
        after: page("body !== ''").replace("avalonOther = 1", "avalonOther = 2"),
      }),
      [],
    );
  });

  it("guards files and declarations that are in the tree", () => {
    const root = NodePath.join(import.meta.dirname, "..");
    const guards = decodeGuards(NodeFS.readFileSync(NodePath.join(root, APPROVED_GUARDS), "utf8"));
    assert.deepStrictEqual(
      guards.map(({ name }) => name),
      ["pictures", "name"],
    );
    for (const guard of guards) {
      for (const file of guard.files ?? [])
        assert.isTrue(NodeFS.existsSync(NodePath.join(root, file)), file);
      for (const [file, names] of Object.entries(guard.declarations ?? {}))
        for (const name of names)
          assert.isDefined(
            declarationOf(NodeFS.readFileSync(NodePath.join(root, file), "utf8"), name),
            `${name} in ${file}`,
          );
    }
  });

  it.effect("reads the branch's own commits and leaves merges out", () => {
    const root = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-avalon-branch-")),
    );
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
      ),
      GIT_CONFIG_GLOBAL: NodeOS.devNull,
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const git = (...args: Array<string>) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=Rhea", "-c", "user.email=rhea@ambermill.invalid", ...args],
        { cwd: root, encoding: "utf8", env },
      ).trim();
    const commit = (file: string, message: string) => {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, file), message);
      git("add", ".");
      git("commit", "-q", "-m", message);
    };
    return Effect.gen(function* () {
      git("init", "-q", "-b", "main");
      commit("README.md", "base");
      const base = git("rev-parse", "HEAD");
      git("checkout", "-q", "-b", "side");
      commit("apps/web/src/avalon/Side.tsx", "side work");
      git("checkout", "-q", "main");
      git("checkout", "-q", "-b", "mine");
      commit("apps/web/src/avalon/Brief.tsx", "fix(avalon): brief\n\nPeople-change: none");
      git("merge", "-q", "--no-ff", "-m", "Merge side\n\nPeople-change: from a merge", "side");
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const commits = yield* branchCommits(root, base).pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) => spawner.spawn(ChildProcess.setEnv(command, env))),
        ),
      );
      assert.deepStrictEqual(
        commits.map(({ message, files }) => [message.trim(), files]),
        [
          ["fix(avalon): brief\n\nPeople-change: none", ["apps/web/src/avalon/Brief.tsx"]],
          ["side work", ["apps/web/src/avalon/Side.tsx"]],
        ],
      );
    }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true }))),
    );
  });

  it.effect("checks migrations against the Avalon trunk when the ref is upstream's main", () => {
    const root = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-avalon-trunk-")),
    );
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
      ),
      GIT_CONFIG_GLOBAL: NodeOS.devNull,
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const git = (...args: Array<string>) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=Rhea", "-c", "user.email=rhea@ambermill.invalid", ...args],
        { cwd: root, encoding: "utf8", env },
      ).trim();
    const migrations = (...ids: ReadonlyArray<string>) => {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, MIGRATIONS)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, MIGRATIONS), loader(...ids));
      git("add", ".");
    };
    return Effect.gen(function* () {
      git("init", "-q", "-b", "main");
      NodeFS.writeFileSync(NodePath.join(root, "README.md"), "T3\n");
      git("add", ".");
      git("commit", "-q", "-m", "upstream");
      git("update-ref", "refs/remotes/upstream/main", "HEAD");
      migrations("1_First");
      git("commit", "-q", "-m", "feat(avalon): first");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      git("branch", "-m", "local-base");
      git("checkout", "-q", "-b", "mine");
      migrations("1_First", "3_Gap");
      git("commit", "-q", "-m", "feat(avalon): a gap\n\nPeople-change: none");
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { problems, notes } = yield* avalonBranchChecks(root, "upstream/main", 14).pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) => spawner.spawn(ChildProcess.setEnv(command, env))),
        ),
      );
      assert.deepStrictEqual(problems, [
        "Avalon migration 3_Gap must be 2: the next free number above the base's highest (1), with no gap.",
      ]);
      assert.include(notes[0], "ran against origin/main");
    }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true }))),
    );
  });

  it.effect("catches reverted lines from a PR whose branch merged main before merging back", () => {
    const root = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-avalon-survival-")),
    );
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
      ),
      GIT_CONFIG_GLOBAL: NodeOS.devNull,
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const git = (...args: Array<string>) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=Rhea", "-c", "user.email=rhea@ambermill.invalid", ...args],
        { cwd: root, encoding: "utf8", env },
      ).trim();
    const write = (file: string, content: string) => {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, file), content);
      git("add", ".");
    };
    return Effect.gen(function* () {
      git("init", "-q", "-b", "main");
      write("app/one.ts", "export const baseLineForFixture = true;\n");
      git("commit", "-q", "-m", "base");
      git("checkout", "-q", "-b", "pr-branch");
      const added = Array.from({ length: 12 }, (_, n) => line(n)).join("\n") + "\n";
      write("app/one.ts", `export const baseLineForFixture = true;\n${added}`);
      git("commit", "-q", "-m", "feat: add lines");
      // Advance main on an unrelated file, then merge main into the PR branch so the final
      // merge back into main is TREESAME to its second parent on app/one.ts.
      git("checkout", "-q", "main");
      write("README.md", "main moved\n");
      git("commit", "-q", "-m", "docs: main moved");
      git("checkout", "-q", "pr-branch");
      git("merge", "-q", "--no-ff", "-m", "Merge main into pr-branch", "main");
      git("checkout", "-q", "main");
      git(
        "merge",
        "-q",
        "--no-ff",
        "-m",
        "Merge pull request #777 from team/pr-branch",
        "pr-branch",
      );
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      git("checkout", "-q", "-b", "revert-branch");
      write("app/one.ts", "export const baseLineForFixture = true;\n");
      git("commit", "-q", "-m", "chore: accidentally drop #777\n\nPeople-change: none");
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { problems } = yield* avalonBranchChecks(root, "origin/main", 14).pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) => spawner.spawn(ChildProcess.setEnv(command, env))),
        ),
      );
      assert.isTrue(
        problems.some((problem) => problem.includes("#777") && problem.includes("app/one.ts")),
        `expected #777 survival problem, got: ${JSON.stringify(problems)}`,
      );
    }).pipe(
      Effect.provide(NodeServices.layer),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true }))),
    );
  });

  it("refuses an Avalon file that calls the product T3 Avalon, but not in a comment or fixture", () => {
    const problems = checkProductName(
      new Map([
        [
          "avalon/Welcome.tsx",
          'const title = "Welcome to Avalon";\nconst body = "Open T3 Avalon to start.";',
        ],
        ["avalon/Host.ts", 'const note = "Runs on a T3 server, as T3 Kinds do.";'],
        [
          "avalon/Label.tsx",
          '// Do not call this T3 Avalon.\n/* Nor T3 Avalon\n   here. */ const url = "https://avalon.invalid"; // T3 Avalon\nconst label = <b>T3 Avalon</b>;',
        ],
        ["avalon/fixtures/names.ts", 'export const old = "T3 Avalon";'],
        ["avalon/Names.spec.ts", 'const old = "T3 Avalon";'],
      ]),
    );
    assert.deepStrictEqual(problems, [
      'avalon name: avalon/Welcome.tsx:2 says "T3 Avalon"; the product is called Avalon.',
      'avalon name: avalon/Label.tsx:4 says "T3 Avalon"; the product is called Avalon.',
    ]);
  });
});
