// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- zero-dependency Node CLI runner for Avalon Flow's TLA-ts formal verification suite.
//
// Usage:
//   node scripts/avalon-tla-ts.ts                        run all verification/avalon/ts/*.tla.ts models
//   node scripts/avalon-tla-ts.ts <name> [<name>...]     run specific models by name
//   node scripts/avalon-tla-ts.ts --list                 list discovered models without running
//   node scripts/avalon-tla-ts.ts --legacy               also include surviving verification/avalon/*/*.tla specs
//   node scripts/avalon-tla-ts.ts --legacy <name>        run a legacy spec (e.g. people, send)
//   node scripts/avalon-tla-ts.ts --jobs 4               check up to 4 models at once (CI)

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const TS_MODELS_DIR = NodePath.join(ROOT, "verification", "avalon", "ts");
const LEGACY_MODELS_DIR = NodePath.join(ROOT, "verification", "avalon");
// The checker every model was confirmed with; a newer one must be re-confirmed before CI uses it.
const TLA_TS_VERSION = "0.0.21";

const INDEX_ROOTS = ["apps", "packages", "scripts", "verification"] as const;
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  ".git",
  ".repos",
  ".turbo",
  ".expo",
  "build",
  "coverage",
]);

export interface CitationProblem {
  readonly model: string;
  readonly filePath: string;
  readonly citation: string | null;
}

interface RepoFileIndex {
  readonly paths: ReadonlySet<string>;
  readonly byBasename: ReadonlyMap<string, ReadonlyArray<string>>;
}

function buildRepoFileIndex(root: string): RepoFileIndex {
  const paths = new Set<string>();
  const byBasename = new Map<string, Array<string>>();

  const walk = (absDir: string, relDir: string): void => {
    let entries: Array<NodeFS.Dirent>;
    try {
      entries = NodeFS.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const nextRel = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
        walk(NodePath.join(absDir, entry.name), nextRel);
        continue;
      }
      if (!entry.isFile()) continue;
      const relPath = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
      paths.add(relPath);
      const list = byBasename.get(entry.name);
      if (list === undefined) byBasename.set(entry.name, [relPath]);
      else list.push(relPath);
    }
  };

  for (const top of INDEX_ROOTS) {
    const abs = NodePath.join(root, top);
    if (NodeFS.existsSync(abs)) walk(abs, top);
  }
  return { paths, byBasename };
}

/** Extract source path and filename citations from comment lines in a `.tla.ts` spec. */
export function extractSourceCitations(sourceText: string): Array<string> {
  const commentLines = sourceText
    .split(/\r?\n/)
    .filter((line) => /^\s*(?:\/\/|\/\*|\*)/.test(line))
    .join("\n");
  const withoutUrls = commentLines.replace(/https?:\/\/\S+/g, " ");
  const matches = withoutUrls.matchAll(
    /\b(?:[A-Za-z0-9_.\-/]+\/)?[A-Za-z0-9_.-]+\.(?:tsx?|mjs|cjs|json)\b/g,
  );
  const found = new Set<string>();
  for (const match of matches) {
    const ref = match[0];
    if (
      ref.endsWith(".tla.ts") ||
      ref.endsWith(".d.ts") ||
      ref === "tsconfig.json" ||
      ref === "package.json"
    )
      continue;
    found.add(ref);
  }
  return [...found].toSorted((a, b) => a.localeCompare(b));
}

const isDesignOnly = (source: string) => /^\s*\/\/\s*@design-only\s*$/m.test(source);

/** Product models must cite sources. Even design models must keep any citations current. */
export function verifySourceCitations(
  models: ReadonlyArray<Pick<ModelEntry, "name" | "filePath">>,
  root: string = ROOT,
): Array<CitationProblem> {
  if (models.length === 0) return [];
  const index = buildRepoFileIndex(root);
  const allPaths = [...index.paths];
  const problems: Array<CitationProblem> = [];

  for (const model of models) {
    const text = NodeFS.readFileSync(model.filePath, "utf8");
    const citations = extractSourceCitations(text);
    if (citations.length === 0 && !isDesignOnly(text)) {
      problems.push({ model: model.name, filePath: model.filePath, citation: null });
    }
    for (const citation of citations) {
      if (citation.includes("/")) {
        const isRepoRooted = INDEX_ROOTS.some((prefix) => citation.startsWith(`${prefix}/`));
        const exists = isRepoRooted
          ? index.paths.has(citation) || NodeFS.existsSync(NodePath.join(root, citation))
          : allPaths.some((p) => p === citation || p.endsWith(`/${citation}`));
        if (!exists) {
          problems.push({ model: model.name, filePath: model.filePath, citation });
        }
      } else if (!index.byBasename.has(citation)) {
        problems.push({ model: model.name, filePath: model.filePath, citation });
      }
    }
  }
  return problems;
}

interface ModelEntry {
  readonly name: string;
  readonly kind: "current-product" | "design-only" | "legacy";
  readonly filePath: string;
}

interface TlaCommand {
  readonly command: string;
  readonly baseArgs: ReadonlyArray<string>;
  readonly label: string;
}

interface ModelRunResult {
  readonly model: ModelEntry;
  readonly passed: boolean;
  readonly distinctStates: number | null;
  readonly generatedStates: number | null;
  readonly depth: number | null;
  readonly elapsedMs: number;
  readonly failureSummary: string | null;
}

function discoverTsModels(): Array<ModelEntry> {
  if (!NodeFS.existsSync(TS_MODELS_DIR)) return [];
  const entries = NodeFS.readdirSync(TS_MODELS_DIR, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".tla.ts"))
    .map((entry): ModelEntry => {
      const filePath = NodePath.join(TS_MODELS_DIR, entry.name);
      return {
        name: entry.name.slice(0, -".tla.ts".length),
        kind: isDesignOnly(NodeFS.readFileSync(filePath, "utf8"))
          ? "design-only"
          : "current-product",
        filePath,
      };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

function discoverLegacyModels(): Array<ModelEntry> {
  if (!NodeFS.existsSync(LEGACY_MODELS_DIR)) return [];
  const entries = NodeFS.readdirSync(LEGACY_MODELS_DIR, { withFileTypes: true });
  const results: Array<ModelEntry> = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === "ts" || entry.name === "ui") continue;
    const dir = NodePath.join(LEGACY_MODELS_DIR, entry.name);
    const files = NodeFS.readdirSync(dir, { withFileTypes: true });
    const tlaFiles = files
      .filter((file) => file.isFile() && file.name.endsWith(".tla"))
      .map((file) => file.name)
      .toSorted((a, b) => a.localeCompare(b));
    // Prefer the primary spec paired with a matching .cfg file.
    const primary =
      tlaFiles.find((file) =>
        NodeFS.existsSync(NodePath.join(dir, file.replace(/\.tla$/, ".cfg"))),
      ) ?? tlaFiles[0];
    if (primary !== undefined) {
      results.push({
        name: entry.name,
        kind: "legacy",
        filePath: NodePath.join(dir, primary),
      });
    }
  }
  return results.toSorted((a, b) => a.name.localeCompare(b.name));
}

function isTlaTsCli(cliPath: string): boolean {
  try {
    if (!NodeFS.existsSync(cliPath)) return false;
    const pkgPath = NodePath.resolve(NodePath.dirname(cliPath), "..", "package.json");
    if (!NodeFS.existsSync(pkgPath)) return false;
    const pkg = JSON.parse(NodeFS.readFileSync(pkgPath, "utf8")) as {
      readonly name?: string;
      readonly version?: string;
      readonly description?: string;
    };
    return (
      pkg.version === TLA_TS_VERSION &&
      (pkg.name === "tla-ts" ||
        (pkg.name === "tla" &&
          typeof pkg.description === "string" &&
          pkg.description.includes("TLA+")))
    );
  } catch {
    return false;
  }
}

function findCachedNpxTlaTsCli(): string | null {
  const npxCacheDir = NodePath.join(NodeOS.homedir(), ".npm", "_npx");
  if (!NodeFS.existsSync(npxCacheDir)) return null;
  const candidates: Array<{ readonly path: string; readonly mtimeMs: number }> = [];
  for (const entry of NodeFS.readdirSync(npxCacheDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const pkgName of ["tla-ts", "tla"]) {
      const cliPath = NodePath.join(
        npxCacheDir,
        entry.name,
        "node_modules",
        pkgName,
        "dist",
        "cli.js",
      );
      if (isTlaTsCli(cliPath)) {
        const stat = NodeFS.statSync(cliPath);
        candidates.push({ path: cliPath, mtimeMs: stat.mtimeMs });
      }
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0]?.path ?? null;
}

function resolveTlaCommand(): TlaCommand {
  const override = process.env.AVALON_TLA_BIN?.trim();
  if (override) {
    return { command: override, baseArgs: [], label: override };
  }

  for (const pkgName of ["tla-ts", "tla"]) {
    const localCli = NodePath.join(ROOT, "node_modules", pkgName, "dist", "cli.js");
    if (isTlaTsCli(localCli)) {
      return { command: process.execPath, baseArgs: [localCli], label: localCli };
    }
  }

  const cachedCli = findCachedNpxTlaTsCli();
  if (cachedCli !== null) {
    return {
      command: process.execPath,
      baseArgs: [cachedCli],
      label: `cached tla-ts (${NodePath.basename(NodePath.dirname(NodePath.dirname(NodePath.dirname(NodePath.dirname(cachedCli)))))})`,
    };
  }

  // Explicitly request the `tla-ts` package so npm min-release-age settings cannot resolve the unrelated legacy `tla@3.0.0` package.
  return {
    command: "npx",
    baseArgs: ["--yes", "--package", `tla-ts@${TLA_TS_VERSION}`, "tla"],
    label: `npx --yes --package tla-ts@${TLA_TS_VERSION} tla`,
  };
}

function parseNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const parsed = Number.parseInt(raw.replaceAll(",", ""), 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function extractFailureSummary(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const errorLines = lines.filter(
    (line) =>
      line.startsWith("Error:") ||
      line.includes("Invariant ") ||
      line.includes("Temporal property") ||
      line.includes("violated") ||
      line.includes("Deadlock"),
  );
  if (errorLines.length > 0) return errorLines.slice(0, 3).join(" | ");
  return lines.slice(-3).join(" | ") || "Model check failed";
}

async function runModel(tla: TlaCommand, model: ModelEntry): Promise<ModelRunResult> {
  const relPath = NodePath.relative(ROOT, model.filePath);
  const args = [...tla.baseArgs, "-noGenerateSpecTE", relPath];
  const startedAt = Date.now();
  const proc = await new Promise<{ readonly status: number | null; readonly output: string }>(
    (resolve) => {
      const child = NodeChildProcess.spawn(tla.command, args, { cwd: ROOT });
      const chunks: Array<Buffer> = [];
      child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
      child.on("error", (error) => resolve({ status: null, output: String(error) }));
      child.on("close", (status) =>
        resolve({ status, output: Buffer.concat(chunks).toString("utf8") }),
      );
    },
  );
  const elapsedMs = Date.now() - startedAt;
  return { model, elapsedMs, ...checkerVerdict(proc.status, proc.output) };
}

export function checkerVerdict(status: number | null, combined: string) {
  const statesMatch =
    /^([\d,]+) states generated, ([\d,]+) distinct states found, 0 states left on queue\./m.exec(
      combined,
    );
  const depthMatch = /The depth of the complete state graph search is\s+([\d,]+)\./.exec(combined);
  const generatedStates = parseNumber(statesMatch?.[1]);
  const distinctStates = parseNumber(statesMatch?.[2]);
  const depth = parseNumber(depthMatch?.[1]);

  const noError = combined.includes("Model checking completed. No error has been found.");
  // TLC counts the initial states at depth one. Multiple initial states alone prove no step.
  const explored =
    distinctStates !== null &&
    distinctStates > 1 &&
    generatedStates !== null &&
    generatedStates >= distinctStates &&
    depth !== null &&
    depth > 1;
  const passed = status === 0 && noError && explored;

  return {
    passed,
    distinctStates,
    generatedStates,
    depth,
    failureSummary: passed
      ? null
      : status === 0 && noError
        ? "No completed exploration with multiple distinct states and a transition beyond the initial states"
        : extractFailureSummary(combined),
  };
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatCount(value: number | null): string {
  return value === null ? "-" : value.toLocaleString("en-US");
}

function printSummaryTable(results: ReadonlyArray<ModelRunResult>): void {
  const rows = results.map((result) => ({
    name:
      result.model.kind === "current-product"
        ? result.model.name
        : `${result.model.name} (${result.model.kind})`,
    status: result.passed ? "PASS" : "FAIL",
    distinct: formatCount(result.distinctStates),
    generated: formatCount(result.generatedStates),
    depth: formatCount(result.depth),
    time: formatDuration(result.elapsedMs),
  }));

  const headers = {
    name: "Model",
    status: "Status",
    distinct: "Distinct",
    generated: "Generated",
    depth: "Depth",
    time: "Time",
  };

  const width = {
    name: Math.max(headers.name.length, ...rows.map((r) => r.name.length)),
    status: Math.max(headers.status.length, ...rows.map((r) => r.status.length)),
    distinct: Math.max(headers.distinct.length, ...rows.map((r) => r.distinct.length)),
    generated: Math.max(headers.generated.length, ...rows.map((r) => r.generated.length)),
    depth: Math.max(headers.depth.length, ...rows.map((r) => r.depth.length)),
    time: Math.max(headers.time.length, ...rows.map((r) => r.time.length)),
  };

  const formatRow = (row: typeof headers): string =>
    [
      row.name.padEnd(width.name),
      row.status.padEnd(width.status),
      row.distinct.padStart(width.distinct),
      row.generated.padStart(width.generated),
      row.depth.padStart(width.depth),
      row.time.padStart(width.time),
    ].join("  ");

  const headerLine = formatRow(headers);
  const divider = "-".repeat(headerLine.length);
  console.log("");
  console.log(headerLine);
  console.log(divider);
  for (const row of rows) {
    console.log(formatRow(row));
  }
  console.log(divider);
}

function printUsage(): void {
  console.log(
    [
      "Avalon Flow TLA-ts formal verification runner (zero Java)",
      "",
      "Usage:",
      "  node scripts/avalon-tla-ts.ts [options] [model...]",
      "",
      "Options:",
      "  --list      List discovered models and exit",
      "  --legacy    Include surviving verification/avalon/*/*.tla specs",
      "  --jobs <n>  Check up to n models at once (default 1)",
      "  -h, --help  Show this help message",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  let listOnly = false;
  let includeLegacy = false;
  let jobs = 1;
  const requested: Array<string> = [];

  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index]!;
    if (arg === "--help" || arg === "-h") {
      printUsage();
      return;
    }
    if (arg === "--list") {
      listOnly = true;
      continue;
    }
    if (arg === "--legacy") {
      includeLegacy = true;
      continue;
    }
    if (arg === "--jobs") {
      const value = Number.parseInt(rawArgs[index + 1] ?? "", 10);
      if (!Number.isInteger(value) || value < 1) {
        console.error("--jobs takes a whole number of at least 1");
        process.exitCode = 1;
        return;
      }
      jobs = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) {
      console.error(`Unknown option: ${arg}`);
      process.exitCode = 1;
      return;
    }
    requested.push(arg.replace(/\.tla\.ts$/, "").replace(/\.tla$/, ""));
  }

  const discovered = [...discoverTsModels(), ...(includeLegacy ? discoverLegacyModels() : [])];

  if (listOnly) {
    for (const model of discovered) {
      const rel = NodePath.relative(ROOT, model.filePath);
      console.log(`${model.name.padEnd(24)} [${model.kind}]  ${rel}`);
    }
    return;
  }

  const selected: Array<ModelEntry> = [];
  if (requested.length === 0) {
    selected.push(...discovered);
  } else {
    const byName = new Map(discovered.map((entry) => [entry.name, entry]));
    const missing: Array<string> = [];
    for (const name of requested) {
      const found = byName.get(name);
      if (found === undefined) missing.push(name);
      else selected.push(found);
    }
    if (missing.length > 0) {
      const available = discovered.map((entry) => entry.name).join(", ");
      console.error(`Unknown model(s): ${missing.join(", ")}. Available: ${available || "(none)"}`);
      process.exitCode = 1;
      return;
    }
  }

  if (selected.length === 0) {
    console.error("No TLA-ts models found under verification/avalon/ts/.");
    process.exitCode = 1;
    return;
  }

  const tsSelected = selected.filter((entry) => entry.kind !== "legacy");
  const citationProblems = verifySourceCitations(tsSelected);
  if (citationProblems.length > 0) {
    console.error(
      `Source citation problems in ${new Set(citationProblems.map((p) => p.model)).size} TLA-ts model(s):`,
    );
    for (const problem of citationProblems) {
      const rel = NodePath.relative(ROOT, problem.filePath);
      const reason =
        problem.citation === null
          ? "missing source citation or // @design-only marker"
          : `cited file does not exist -> ${problem.citation}`;
      console.error(`  [DRIFT] ${rel}: ${reason}`);
    }
    process.exitCode = 1;
    return;
  }
  if (tsSelected.length > 0) {
    const designs = tsSelected.filter((model) => model.kind === "design-only").length;
    console.log(
      `TLA-ts models: ${tsSelected.length - designs} current-product, ${designs} design-only. Source citations verified.`,
    );
  }

  const tla = resolveTlaCommand();
  console.log(`Running ${selected.length} Avalon Flow TLA-ts model(s) via ${tla.label}...`);

  // Start the longest models first so parallel runs don't leave a slow model trailing alone.
  const slowModelsFirst: ReadonlyArray<string> = [
    "mobile-sync-deeplink",
    "client-chat-outbox",
    "people-access",
    "mail-memory-dream",
    "multi-device-auth",
    "push-deferrals",
  ];

  // Results keep the selection's order; up to `jobs` checkers run at once.
  const startedAt = Date.now();
  const results = new Array<ModelRunResult>(selected.length);
  const queue = selected
    .map((model, index) => {
      const rank = slowModelsFirst.indexOf(model.name);
      return { model, index, rank: rank === -1 ? slowModelsFirst.length : rank };
    })
    .toSorted((a, b) => a.rank - b.rank || a.index - b.index);
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const item = queue[next]!;
      next += 1;
      const result = await runModel(tla, item.model);
      results[item.index] = result;
      if (!result.passed && result.failureSummary !== null) {
        console.error(`\n[FAIL] ${item.model.name}: ${result.failureSummary}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, selected.length) }, worker));

  printSummaryTable(results);

  const failed = results.filter((result) => !result.passed);
  const totalDistinct = results.reduce((sum, result) => sum + (result.distinctStates ?? 0), 0);
  const totalMs = Date.now() - startedAt;
  console.log(
    `${results.length - failed.length}/${results.length} passed (${totalDistinct.toLocaleString("en-US")} distinct states in ${formatDuration(totalMs)})`,
  );

  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  await main();
}
