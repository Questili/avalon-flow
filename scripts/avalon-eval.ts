#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- standalone eval launcher CLI discovers files and spawns eval runners.
/**
 * Auto-discovering Avalon Flow (Avalon) eval launcher covering all `cases/avalon*.ndjson` files,
 * the 3 small-model suites, the real-DB Day-in-the-Life suite, and the seat scenarios' dry run.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
const EVALS_DIR = NodePath.join(REPO_ROOT, "evals");
const MCP_EVAL_DIR = NodePath.join(EVALS_DIR, "mcp-tool-use");
const CASES_DIR = NodePath.join(MCP_EVAL_DIR, "cases");

interface SmallModelSuite {
  readonly id: string;
  readonly script: string;
  readonly casesFile: string;
  readonly liveFlag?: string;
}

const SMALL_MODEL_SUITES: ReadonlyArray<SmallModelSuite> = [
  {
    id: "avalon-first-reader",
    script: NodePath.join(MCP_EVAL_DIR, "avalon-first-reader.ts"),
    casesFile: NodePath.join(MCP_EVAL_DIR, "avalon-first-reader-cases.ndjson"),
    liveFlag: "--live",
  },
  {
    id: "avalon-mail-digest",
    script: NodePath.join(MCP_EVAL_DIR, "avalon-mail-digest.ts"),
    casesFile: NodePath.join(MCP_EVAL_DIR, "avalon-mail-digest-cases.ndjson"),
  },
  {
    id: "avalon-mail-meaning",
    script: NodePath.join(MCP_EVAL_DIR, "avalon-mail-meaning.ts"),
    casesFile: NodePath.join(MCP_EVAL_DIR, "avalon-mail-meaning-cases.ndjson"),
  },
];

const DAY_IN_THE_LIFE_SCRIPT = NodePath.join(MCP_EVAL_DIR, "avalon-day-in-the-life.ts");
const SEATS_SCRIPT = NodePath.join(EVALS_DIR, "avalon-seats/run.ts");
const GEMINI_RUNNER_SCRIPT = NodePath.join(MCP_EVAL_DIR, "avalon-gemini.ts");
const DEFAULT_RUNNER_SCRIPT = NodePath.join(MCP_EVAL_DIR, "run.ts");
const COMPARE_SCRIPT = NodePath.join(MCP_EVAL_DIR, "compare.ts");

const countNdjsonLines = (filePath: string): number =>
  NodeFS.readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "").length;

export const discoverAvalonCaseFiles = () =>
  NodeFS.readdirSync(CASES_DIR)
    .filter((name) => name.startsWith("avalon") && name.endsWith(".ndjson"))
    .toSorted()
    .map((name) => {
      const fullPath = NodePath.join(CASES_DIR, name);
      return { name, fullPath, cases: countNdjsonLines(fullPath) };
    });

const runNode = (args: ReadonlyArray<string>, label: string): number => {
  console.log(`\n==> ${label}`);
  const result = NodeChildProcess.spawnSync(process.execPath, [...args], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    console.error(`Failed to run ${label}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
};

const extractFlagValue = (args: ReadonlyArray<string>, flag: string): string | undefined => {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === flag && i + 1 < args.length) return args[i + 1];
    if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
  }
  return undefined;
};

const chooseRunner = (args: ReadonlyArray<string>): "gemini" | "run" => {
  const explicit = extractFlagValue(args, "--runner");
  if (explicit === "gemini" || explicit === "run") return explicit;
  const model = extractFlagValue(args, "--model");
  if (model !== undefined) {
    return model.startsWith("gemini-") ? "gemini" : "run";
  }
  return "gemini";
};

const stripFlag = (args: ReadonlyArray<string>, flag: string, hasValue: boolean): Array<string> => {
  const out: Array<string> = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === flag) {
      if (hasValue) i++;
      continue;
    }
    if (hasValue && arg.startsWith(`${flag}=`)) continue;
    out.push(arg);
  }
  return out;
};

const runCaseFiles = (
  files: ReadonlyArray<{ readonly fullPath: string }>,
  extraArgs: ReadonlyArray<string>,
  label: string,
): number => {
  const runner = chooseRunner(extraArgs);
  const forwarded = stripFlag(extraArgs, "--runner", true);
  const caseArgs = files.flatMap((file) => ["--cases", file.fullPath]);
  if (runner === "gemini") {
    return runNode([GEMINI_RUNNER_SCRIPT, ...caseArgs, ...forwarded], `${label} (Gemini runner)`);
  }
  return runNode(
    [DEFAULT_RUNNER_SCRIPT, "--no-step-limit", ...caseArgs, ...forwarded],
    `${label} (run.ts)`,
  );
};

const cmdDry = (extraArgs: ReadonlyArray<string>): number => {
  const caseFiles = discoverAvalonCaseFiles();
  const totalNdjson = caseFiles.reduce((sum, f) => sum + f.cases, 0);
  const smallModelTotal = SMALL_MODEL_SUITES.reduce(
    (sum, s) => sum + countNdjsonLines(s.casesFile),
    0,
  );
  console.log(
    `Discovered ${caseFiles.length} avalon*.ndjson files (${totalNdjson} cases), ${SMALL_MODEL_SUITES.length} standalone small-model suites (${smallModelTotal} cases), and Day-in-the-Life (7 real-DB scenarios).`,
  );

  const caseArgs = caseFiles.flatMap((file) => ["--cases", file.fullPath]);
  for (const layout of ["legacy", "session"] as const) {
    const code = runNode(
      [
        DEFAULT_RUNNER_SCRIPT,
        "--no-step-limit",
        "--estimate",
        ...caseArgs,
        "--avalon-layout",
        layout,
      ],
      `Validate all ${totalNdjson} avalon*.ndjson cases (${layout} layout via run.ts)`,
    );
    if (code !== 0) return code;
  }

  const geminiCode = runNode(
    [GEMINI_RUNNER_SCRIPT, "--dry-run", ...caseArgs, ...extraArgs],
    `Validate all ${totalNdjson} avalon*.ndjson cases (Gemini wire format)`,
  );
  if (geminiCode !== 0) return geminiCode;

  for (const suite of SMALL_MODEL_SUITES) {
    const code = runNode([suite.script, "--dry-run"], `Standalone dry-run: ${suite.id}`);
    if (code !== 0) return code;
  }

  const dayCode = runNode(
    [DAY_IN_THE_LIFE_SCRIPT, "--dry-run"],
    "Real-DB Multi-Turn Day-in-the-Life dry-run (7 scenarios)",
  );
  if (dayCode !== 0) return dayCode;

  const seatsCode = runNode([SEATS_SCRIPT, "--dry"], "Seat scenarios dry-run");
  if (seatsCode !== 0) return seatsCode;

  console.log(
    `\nAVALON EVAL DRY RUN PASS: ${totalNdjson} avalon*.ndjson cases (${caseFiles.length} files) + ${smallModelTotal} small-model cases (${SMALL_MODEL_SUITES.length} suites) + 7 Day-in-the-Life real-DB scenarios = ${totalNdjson + smallModelTotal + 7} total validated, and the seat scenarios.`,
  );
  return 0;
};

const cmdDayInTheLife = (extraArgs: ReadonlyArray<string>): number => {
  const hasMode = extraArgs.includes("--live") || extraArgs.includes("--dry-run");
  const args = hasMode ? extraArgs : ["--dry-run", ...extraArgs];
  return runNode(
    [DAY_IN_THE_LIFE_SCRIPT, ...args],
    `Day-in-the-Life real-DB suite (${args.includes("--live") ? "live" : "dry-run"})`,
  );
};

const cmdAll = (extraArgs: ReadonlyArray<string>): number => {
  const caseFiles = discoverAvalonCaseFiles();
  const total = caseFiles.reduce((sum, f) => sum + f.cases, 0);
  const code = runCaseFiles(
    caseFiles,
    extraArgs,
    `All ${total} auto-discovered avalon*.ndjson cases (${caseFiles.length} files)`,
  );
  if (code !== 0) return code;
  if (extraArgs.includes("--dry-run")) {
    return cmdDayInTheLife(["--dry-run"]);
  }
  return 0;
};

const cmdSmallModels = (extraArgs: ReadonlyArray<string>): number => {
  const config = extractFlagValue(extraArgs, "--config");
  const outDir = extractFlagValue(extraArgs, "--out-dir");
  const samples = extractFlagValue(extraArgs, "--samples");
  const dryRun = extraArgs.includes("--dry-run") || config === undefined;

  if (dryRun) {
    for (const suite of SMALL_MODEL_SUITES) {
      const code = runNode([suite.script, "--dry-run"], `Small-model dry-run: ${suite.id}`);
      if (code !== 0) return code;
    }
    return 0;
  }

  if (!outDir) {
    console.error("Live small-models run requires --config <file> --out-dir <dir>.");
    return 2;
  }
  NodeFS.mkdirSync(outDir, { recursive: true });
  for (const suite of SMALL_MODEL_SUITES) {
    const outFile = NodePath.join(outDir, `${suite.id}.json`);
    const args = [
      suite.script,
      ...(suite.liveFlag ? [suite.liveFlag] : []),
      "--config",
      config,
      "--out",
      outFile,
      ...(samples ? ["--samples", samples] : []),
    ];
    const code = runNode(args, `Small-model live run: ${suite.id}`);
    if (code !== 0) return code;
  }
  return 0;
};

const cmdCompare = (extraArgs: ReadonlyArray<string>): number =>
  runNode([COMPARE_SCRIPT, ...extraArgs], "Compare eval runs");

const printUsage = () => {
  console.log(
    [
      "Usage: node scripts/avalon-eval.ts <subcommand> [options]",
      "",
      "Subcommands:",
      "  dry              Validate every avalon*.ndjson case (legacy + session + Gemini) + standalone + day-in-the-life + seat dry runs",
      "  day-in-the-life  Run the 7-scenario real-DB multi-turn Day-in-the-Life suite (--dry-run | --live --model gemini-4-neon)",
      "  all              Run every auto-discovered avalon*.ndjson file (Gemini by default, or --model claude-*/gpt-*)",
      "  small-models     Run the standalone small-model suites (avalon-first-reader, avalon-mail-digest, avalon-mail-meaning)",
      "  compare          Compare baseline and candidate eval run folders (delegates to evals/mcp-tool-use/compare.ts)",
    ].join("\n"),
  );
};

if (import.meta.main) {
  const [subcommand, ...rest] = process.argv.slice(2);
  let exitCode = 0;
  switch (subcommand) {
    case "dry":
      exitCode = cmdDry(rest);
      break;
    case "day-in-the-life":
      exitCode = cmdDayInTheLife(rest);
      break;
    case "all":
      exitCode = cmdAll(rest);
      break;
    case "small-models":
      exitCode = cmdSmallModels(rest);
      break;
    case "compare":
      exitCode = cmdCompare(rest);
      break;
    case undefined:
    case "--help":
    case "-h":
      printUsage();
      exitCode = 0;
      break;
    default:
      console.error(`Unknown subcommand: ${subcommand}`);
      printUsage();
      exitCode = 2;
  }
  process.exitCode = exitCode;
}
