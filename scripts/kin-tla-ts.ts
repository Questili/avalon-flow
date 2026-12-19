// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- zero-dependency Node CLI runner for Avalon Flow's TLA-ts formal verification suite.
//
// Usage:
//   node scripts/kin-tla-ts.ts                        run all verification/kin/ts/*.tla.ts models
//   node scripts/kin-tla-ts.ts <name> [<name>...]     run specific models by name
//   node scripts/kin-tla-ts.ts --list                 list discovered models without running
//   node scripts/kin-tla-ts.ts --legacy               also include surviving verification/kin/*/*.tla specs
//   node scripts/kin-tla-ts.ts --legacy <name>        run a legacy spec (e.g. people, money, send)
//   node scripts/kin-tla-ts.ts --jobs 4               check up to 4 models at once (CI)

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const TS_MODELS_DIR = NodePath.join(ROOT, "verification", "kin", "ts");
const LEGACY_MODELS_DIR = NodePath.join(ROOT, "verification", "kin");
// The checker every model was confirmed with; a newer one must be re-confirmed before CI uses it.
const TLA_TS_VERSION = "0.0.21";

interface ModelEntry {
  readonly name: string;
  readonly kind: "ts" | "legacy";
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
    .map((entry) => ({
      name: entry.name.slice(0, -".tla.ts".length),
      kind: "ts" as const,
      filePath: NodePath.join(TS_MODELS_DIR, entry.name),
    }))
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
  const override = process.env.KIN_TLA_BIN?.trim();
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
  const combined = proc.output;

  const statesMatch = /([\d,]+)\s+states generated,\s+([\d,]+)\s+distinct states found/.exec(
    combined,
  );
  const depthMatch = /The depth of the complete state graph search is\s+([\d,]+)\./.exec(combined);
  const generatedStates = parseNumber(statesMatch?.[1]);
  const distinctStates = parseNumber(statesMatch?.[2]);
  const depth = parseNumber(depthMatch?.[1]);

  const noError = combined.includes("Model checking completed. No error has been found.");
  const passed = proc.status === 0 && noError;

  return {
    model,
    passed,
    distinctStates,
    generatedStates,
    depth,
    elapsedMs,
    failureSummary: passed ? null : extractFailureSummary(combined),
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
    name: result.model.kind === "legacy" ? `${result.model.name} (legacy)` : result.model.name,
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
      "  node scripts/kin-tla-ts.ts [options] [model...]",
      "",
      "Options:",
      "  --list      List discovered models and exit",
      "  --legacy    Include surviving verification/kin/*/*.tla specs",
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
    console.error("No TLA-ts models found under verification/kin/ts/.");
    process.exitCode = 1;
    return;
  }

  const tla = resolveTlaCommand();
  console.log(`Running ${selected.length} Avalon Flow TLA-ts model(s) via ${tla.label}...`);

  // Results keep the selection's order; up to `jobs` checkers run at once.
  const startedAt = Date.now();
  const results = new Array<ModelRunResult>(selected.length);
  let next = 0;
  const worker = async () => {
    while (next < selected.length) {
      const index = next;
      next += 1;
      const model = selected[index]!;
      const result = await runModel(tla, model);
      results[index] = result;
      if (!result.passed && result.failureSummary !== null) {
        console.error(`\n[FAIL] ${model.name}: ${result.failureSummary}`);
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

await main();
