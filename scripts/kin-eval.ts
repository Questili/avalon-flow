#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- standalone eval launcher CLI discovers files and spawns eval runners.
/**
 * Auto-discovering Avalon Flow (Kin) eval launcher covering all `cases/kin*.ndjson` files,
 * the 3 small-model suites, and the real-DB Day-in-the-Life suite.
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
    id: "kin-first-reader",
    script: NodePath.join(MCP_EVAL_DIR, "kin-first-reader.ts"),
    casesFile: NodePath.join(MCP_EVAL_DIR, "kin-first-reader-cases.ndjson"),
    liveFlag: "--live",
  },
  {
    id: "kin-mail-digest",
    script: NodePath.join(MCP_EVAL_DIR, "kin-mail-digest.ts"),
    casesFile: NodePath.join(MCP_EVAL_DIR, "kin-mail-digest-cases.ndjson"),
  },
  {
    id: "kin-bank-alert",
    script: NodePath.join(MCP_EVAL_DIR, "kin-bank-alert.ts"),
    casesFile: NodePath.join(MCP_EVAL_DIR, "kin-bank-alert-cases.ndjson"),
  },
];

const DAY_IN_THE_LIFE_SCRIPT = NodePath.join(MCP_EVAL_DIR, "kin-day-in-the-life.ts");
const GEMINI_RUNNER_SCRIPT = NodePath.join(MCP_EVAL_DIR, "kin-gemini.ts");
const DEFAULT_RUNNER_SCRIPT = NodePath.join(MCP_EVAL_DIR, "run.ts");
const COMPARE_SCRIPT = NodePath.join(MCP_EVAL_DIR, "compare.ts");

const countNdjsonLines = (filePath: string): number =>
  NodeFS.readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "").length;

export const discoverKinCaseFiles = () =>
  NodeFS.readdirSync(CASES_DIR)
    .filter((name) => name.startsWith("kin") && name.endsWith(".ndjson"))
    .toSorted()
    .map((name) => {
      const fullPath = NodePath.join(CASES_DIR, name);
      return { name, fullPath, cases: countNdjsonLines(fullPath) };
    });

const wiredInPackageJson = (scriptName: string): ReadonlySet<string> => {
  const pkgPath = NodePath.join(EVALS_DIR, "package.json");
  const pkg = JSON.parse(NodeFS.readFileSync(pkgPath, "utf8")) as {
    readonly scripts?: Readonly<Record<string, string>>;
  };
  const script = pkg.scripts?.[scriptName] ?? "";
  const matches = script.match(/kin[\w-]*\.ndjson/g) ?? [];
  return new Set(matches);
};

const wiredScriptsInPackageJson = (): string => {
  const pkgPath = NodePath.join(EVALS_DIR, "package.json");
  const pkg = JSON.parse(NodeFS.readFileSync(pkgPath, "utf8")) as {
    readonly scripts?: Readonly<Record<string, string>>;
  };
  return Object.values(pkg.scripts ?? {}).join("\n");
};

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
  const caseFiles = discoverKinCaseFiles();
  const totalNdjson = caseFiles.reduce((sum, f) => sum + f.cases, 0);
  const smallModelTotal = SMALL_MODEL_SUITES.reduce(
    (sum, s) => sum + countNdjsonLines(s.casesFile),
    0,
  );
  console.log(
    `Discovered ${caseFiles.length} kin*.ndjson files (${totalNdjson} cases), ${SMALL_MODEL_SUITES.length} standalone small-model suites (${smallModelTotal} cases), and Day-in-the-Life (7 real-DB scenarios).`,
  );

  const caseArgs = caseFiles.flatMap((file) => ["--cases", file.fullPath]);
  for (const layout of ["legacy", "session"] as const) {
    const code = runNode(
      [DEFAULT_RUNNER_SCRIPT, "--no-step-limit", "--estimate", ...caseArgs, "--kin-layout", layout],
      `Validate all ${totalNdjson} kin*.ndjson cases (${layout} layout via run.ts)`,
    );
    if (code !== 0) return code;
  }

  const geminiCode = runNode(
    [GEMINI_RUNNER_SCRIPT, "--dry-run", ...caseArgs, ...extraArgs],
    `Validate all ${totalNdjson} kin*.ndjson cases (Gemini wire format)`,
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

  console.log(
    `\nKIN EVAL DRY RUN PASS: ${totalNdjson} kin*.ndjson cases (${caseFiles.length} files) + ${smallModelTotal} small-model cases (${SMALL_MODEL_SUITES.length} suites) + 7 Day-in-the-Life real-DB scenarios = ${totalNdjson + smallModelTotal + 7} total validated.`,
  );
  return 0;
};

const cmdOrphans = (extraArgs: ReadonlyArray<string>): number => {
  const caseFiles = discoverKinCaseFiles();
  const inBaseline = wiredInPackageJson("kin:baseline");
  const inDry = wiredInPackageJson("kin:dry");
  const allPkgScripts = wiredScriptsInPackageJson();

  const baselineOrphans = caseFiles.filter((file) => !inBaseline.has(file.name));
  const dryOrphans = caseFiles.filter((file) => !inDry.has(file.name));
  const standaloneOrphans = SMALL_MODEL_SUITES.filter(
    (suite) => !allPkgScripts.includes(`${suite.id}.ts`),
  );

  const baselineOrphanCount = baselineOrphans.reduce((sum, f) => sum + f.cases, 0);
  const standaloneOrphanCount = standaloneOrphans.reduce(
    (sum, s) => sum + countNdjsonLines(s.casesFile),
    0,
  );
  const dryOrphanCount = dryOrphans.reduce((sum, f) => sum + f.cases, 0);

  console.log(
    `Not wired in evals/package.json kin:baseline (${baselineOrphans.length} files, ${baselineOrphanCount} cases):`,
  );
  for (const file of baselineOrphans) {
    const alsoMissingDry = !inDry.has(file.name) ? " [also missing from kin:dry]" : "";
    console.log(`  - ${file.name}: ${file.cases} cases${alsoMissingDry}`);
  }
  console.log(
    `Standalone small-model suites missing from evals/package.json (${standaloneOrphans.length} suites, ${standaloneOrphanCount} cases):`,
  );
  for (const suite of standaloneOrphans) {
    console.log(`  - ${suite.id}.ts: ${countNdjsonLines(suite.casesFile)} cases`);
  }
  console.log(
    `Total orphaned cases now auto-wired by kin-eval.ts: ${baselineOrphanCount + standaloneOrphanCount} (${dryOrphanCount} NDJSON cases were also missing from kin:dry).`,
  );

  const shouldRun = extraArgs.includes("--run") || extraArgs.includes("--dry-run");
  if (!shouldRun) return 0;

  const forwarded = stripFlag(extraArgs, "--run", false);
  return runCaseFiles(
    baselineOrphans,
    forwarded,
    `Run ${baselineOrphanCount} orphaned kin*.ndjson cases`,
  );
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
  const caseFiles = discoverKinCaseFiles();
  const total = caseFiles.reduce((sum, f) => sum + f.cases, 0);
  const code = runCaseFiles(
    caseFiles,
    extraArgs,
    `All ${total} auto-discovered kin*.ndjson cases (${caseFiles.length} files)`,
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
      ...(samples && suite.id !== "kin-bank-alert" ? ["--samples", samples] : []),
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
      "Usage: node scripts/kin-eval.ts <subcommand> [options]",
      "",
      "Subcommands:",
      "  dry              Validate every kin*.ndjson case (legacy + session + Gemini) + standalone + day-in-the-life dry runs",
      "  orphans          Report all kin*.ndjson & standalone suites missing from evals/package.json (pass --run to execute)",
      "  day-in-the-life  Run the 7-scenario real-DB multi-turn Day-in-the-Life suite (--dry-run | --live --model gemini-2.5-pro)",
      "  all              Run every auto-discovered kin*.ndjson file (Gemini by default, or --model claude-*/gpt-*)",
      "  small-models     Run all 3 standalone small-model suites (kin-first-reader, kin-mail-digest, kin-bank-alert)",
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
    case "orphans":
      exitCode = cmdOrphans(rest);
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
