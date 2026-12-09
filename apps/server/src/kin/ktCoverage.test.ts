// @effect-diagnostics nodeBuiltinImport:off -- this test inspects the repository layout on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..", "..", "..", "..");
const KIN_DIR = import.meta.dirname;
const KT_PATH = NodePath.join(REPO_ROOT, "docs", "kin", "KT.md");

const EXCLUDED_DIRS: Readonly<Record<string, string>> = {
  contract:
    "Contract test suite and fixtures for T3 integration seams, not a production subsystem.",
  http: "Low-level HTTP route-table logging helper, not a domain subsystem.",
};

interface ParsedKtTable {
  readonly documentedDirs: ReadonlyArray<string>;
  readonly cliRowDescription: string | undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseKtTable(markdown: string): ParsedKtTable {
  const lines = markdown.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) => /^##\s+Where the code lives\s*$/.test(line));
  if (headingIndex < 0) {
    throw new Error('Could not find "## Where the code lives" section in docs/kin/KT.md.');
  }

  const documentedDirs: Array<string> = [];
  let cliRowDescription: string | undefined;
  let inTable = false;

  for (let i = headingIndex + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^##\s+/.test(line)) break;
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) {
      if (inTable) break;
      continue;
    }
    inTable = true;
    const cells = trimmed
      .slice(1, trimmed.endsWith("|") ? -1 : undefined)
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const [whereCell, whatCell] = cells;
    if (!whereCell || !whatCell) continue;
    if (whereCell === "Where" || /^[-: ]+$/.test(whereCell)) continue;

    const codeMatches = [...whereCell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());
    const dirsInRow: Array<string> = [];
    for (const token of codeMatches) {
      const prefix = "apps/server/src/kin/";
      if (!token.startsWith(prefix)) continue;
      const rest = token.slice(prefix.length);
      for (const part of rest.split(",")) {
        const cleaned = part.trim().replace(/^apps\/server\/src\/kin\//, "");
        const dirMatch = /^([A-Za-z0-9_-]+)\/$/.exec(cleaned);
        if (dirMatch?.[1]) {
          dirsInRow.push(dirMatch[1]);
        }
      }
    }
    for (const dir of dirsInRow) {
      documentedDirs.push(dir);
      if (dir === "cli") {
        cliRowDescription = whatCell;
      }
    }
  }

  return { documentedDirs, cliRowDescription };
}

function readKinSubdirectories(kinDir: string): ReadonlyArray<string> {
  return NodeFS.readdirSync(kinDir, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith(".") && !entry.name.startsWith("_"),
    )
    .map((entry) => entry.name)
    .toSorted();
}

function readBalancedBrackets(source: string, openIndex: number): string {
  let depth = 0;
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i];
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex + 1, i);
    }
  }
  throw new Error("Unterminated bracket expression while parsing kinCommand subcommands.");
}

function splitTopLevelItems(listBody: string): ReadonlyArray<string> {
  const items: Array<string> = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  for (let i = 0; i < listBody.length; i++) {
    const ch = listBody[i];
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth -= 1;
    else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      const item = listBody.slice(start, i).trim();
      if (item.length > 0) items.push(item);
      start = i + 1;
    }
  }
  const tail = listBody.slice(start).trim();
  if (tail.length > 0) items.push(tail);
  return items;
}

function readKinCliSubcommands(cliDir: string): ReadonlyArray<string> {
  const leadPath = NodePath.join(cliDir, "lead.ts");
  const leadSource = NodeFS.readFileSync(leadPath, "utf8");

  const kinCommandStart = leadSource.indexOf("export const kinCommand");
  if (kinCommandStart < 0) {
    throw new Error("Could not find export const kinCommand in apps/server/src/kin/cli/lead.ts.");
  }
  const subcommandsMarker = "Command.withSubcommands([";
  const subcommandsIndex = leadSource.indexOf(subcommandsMarker, kinCommandStart);
  if (subcommandsIndex < 0) {
    throw new Error("Could not find Command.withSubcommands([ on kinCommand.");
  }
  const openBracketIndex = subcommandsIndex + subcommandsMarker.length - 1;
  const listBody = readBalancedBrackets(leadSource, openBracketIndex);

  const importPaths = new Map<string, string>();
  for (const match of leadSource.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']/g)) {
    const specifiers = match[1]!;
    const relPath = match[2]!;
    for (const raw of specifiers.split(",")) {
      const ident = raw
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/)
        .pop()
        ?.trim();
      if (ident) importPaths.set(ident, relPath);
    }
  }

  const names: Array<string> = [];
  for (const item of splitTopLevelItems(listBody)) {
    const inlineMatch = /^Command\.make\(\s*["']([^"']+)["']/.exec(item);
    if (inlineMatch?.[1]) {
      names.push(inlineMatch[1]);
      continue;
    }
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(item)) {
      const relPath = importPaths.get(item);
      const targetSource = relPath
        ? NodeFS.readFileSync(NodePath.resolve(cliDir, relPath), "utf8")
        : leadSource;
      const defMatch = new RegExp(
        `(?:export\\s+)?const\\s+${escapeRegExp(item)}\\s*=\\s*Command\\.make\\(\\s*["']([^"']+)["']`,
      ).exec(targetSource);
      if (!defMatch?.[1]) {
        throw new Error(`Could not resolve Command.make name for "${item}".`);
      }
      names.push(defMatch[1]);
    }
  }

  return names;
}

interface CoverageInput {
  readonly documentedDirs: ReadonlyArray<string>;
  readonly diskDirs: ReadonlyArray<string>;
  readonly exclusions: Readonly<Record<string, string>>;
  readonly cliRowDescription: string | undefined;
  readonly cliSubcommands: ReadonlyArray<string>;
}

function checkKtCoverage(input: CoverageInput): ReadonlyArray<string> {
  const problems: Array<string> = [];
  const documented = new Set(input.documentedDirs);
  const onDisk = new Set(input.diskDirs);

  for (const dir of input.diskDirs) {
    if (!documented.has(dir) && !(dir in input.exclusions)) {
      problems.push(
        `apps/server/src/kin/${dir}/ is missing from docs/kin/KT.md ("Where the code lives"); add a table row or an explicit exclusion with a reason`,
      );
    }
  }

  for (const dir of documented) {
    if (!onDisk.has(dir)) {
      problems.push(
        `docs/kin/KT.md lists apps/server/src/kin/${dir}/, which does not exist on disk; remove or update the row`,
      );
    }
  }

  for (const [dir, reason] of Object.entries(input.exclusions)) {
    if (reason.trim().length === 0) {
      problems.push(`exclusion "${dir}" must include a short reason`);
    }
    if (!onDisk.has(dir)) {
      problems.push(`exclusion "${dir}" does not exist on disk; remove it`);
    }
    if (documented.has(dir)) {
      problems.push(`exclusion "${dir}" is now documented in docs/kin/KT.md; remove it`);
    }
  }

  if (input.cliRowDescription === undefined) {
    problems.push("docs/kin/KT.md is missing the apps/server/src/kin/cli/ row");
  } else {
    for (const subcommand of input.cliSubcommands) {
      if (!new RegExp(`\\b${escapeRegExp(subcommand)}\\b`, "i").test(input.cliRowDescription)) {
        problems.push(`docs/kin/KT.md cli/ row is missing kin subcommand "${subcommand}"`);
      }
    }
  }

  return problems;
}

describe("docs/kin/KT.md coverage", () => {
  it("documents every production directory in apps/server/src/kin/ and every kin CLI subcommand", () => {
    const markdown = NodeFS.readFileSync(KT_PATH, "utf8");
    const { documentedDirs, cliRowDescription } = parseKtTable(markdown);
    const diskDirs = readKinSubdirectories(KIN_DIR);
    const cliSubcommands = readKinCliSubcommands(NodePath.join(KIN_DIR, "cli"));

    expect(cliSubcommands).toEqual(
      expect.arrayContaining(["lead", "import", "people", "pulse", "blocks", "statement"]),
    );
    expect(
      checkKtCoverage({
        documentedDirs,
        diskDirs,
        exclusions: EXCLUDED_DIRS,
        cliRowDescription,
        cliSubcommands,
      }),
    ).toEqual([]);
  });

  const base: CoverageInput = {
    documentedDirs: ["chat", "cli", "work"],
    diskDirs: ["chat", "cli", "contract", "work"],
    exclusions: { contract: "Contract tests, not a subsystem." },
    cliRowDescription: "The `kin` commands on the host (`lead`, `import`)",
    cliSubcommands: ["lead", "import"],
  };

  it("passes when every folder, exclusion, and CLI subcommand matches", () => {
    expect(checkKtCoverage(base)).toEqual([]);
  });

  it("fails for an undocumented folder on disk", () => {
    expect(
      checkKtCoverage({
        ...base,
        diskDirs: [...base.diskDirs, "newSubsystem"],
      }),
    ).toEqual([
      'apps/server/src/kin/newSubsystem/ is missing from docs/kin/KT.md ("Where the code lives"); add a table row or an explicit exclusion with a reason',
    ]);
  });

  it("fails for a stale table row that no longer exists on disk", () => {
    expect(
      checkKtCoverage({
        ...base,
        documentedDirs: [...base.documentedDirs, "removedDir"],
      }),
    ).toEqual([
      "docs/kin/KT.md lists apps/server/src/kin/removedDir/, which does not exist on disk; remove or update the row",
    ]);
  });

  it("fails for unused exclusions (removed from disk, now documented, or empty reason)", () => {
    expect(
      checkKtCoverage({
        ...base,
        exclusions: { ...base.exclusions, gone: "Was excluded." },
      }),
    ).toEqual(['exclusion "gone" does not exist on disk; remove it']);

    expect(
      checkKtCoverage({
        ...base,
        documentedDirs: [...base.documentedDirs, "contract"],
      }),
    ).toEqual(['exclusion "contract" is now documented in docs/kin/KT.md; remove it']);

    expect(
      checkKtCoverage({
        ...base,
        exclusions: { contract: "   " },
      }),
    ).toEqual(['exclusion "contract" must include a short reason']);
  });

  it("fails when a kin CLI subcommand is missing from the cli/ row", () => {
    expect(
      checkKtCoverage({
        ...base,
        cliSubcommands: ["lead", "import", "blocks"],
      }),
    ).toEqual(['docs/kin/KT.md cli/ row is missing kin subcommand "blocks"']);
  });

  it("parses comma-separated directory rows like tasksKey/, you/", () => {
    const sample = [
      "## Where the code lives",
      "",
      "| Where | What |",
      "| --- | --- |",
      "| `apps/server/src/kin/tasksKey/, you/` | Keys and agent info |",
      "| `apps/server/src/kin/cli/` | Host commands (`lead`, `blocks`) |",
      "",
      "## Next section",
    ].join("\n");
    expect(parseKtTable(sample)).toEqual({
      documentedDirs: ["tasksKey", "you", "cli"],
      cliRowDescription: "Host commands (`lead`, `blocks`)",
    });
  });
});
