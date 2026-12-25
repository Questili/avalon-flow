#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- standalone CI runner that overlaps independent lint pre-checks across the runner's cores.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const root = NodePath.resolve(import.meta.dirname, "..");
const vpBin = NodePath.join(root, "node_modules/.bin/vp");

interface StepSpec {
  readonly label: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly isI18n?: boolean;
}

interface StepResult {
  readonly label: string;
  readonly status: number;
  readonly output: string;
  readonly elapsedMs: number;
  readonly isI18n?: boolean;
}

function runCommand(spec: StepSpec): Promise<StepResult> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(spec.command, [...spec.args], {
      cwd: spec.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Array<Buffer> = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", (error) => {
      resolve({
        label: spec.label,
        status: 1,
        output: String(error),
        elapsedMs: Date.now() - startedAt,
        ...(spec.isI18n ? { isI18n: true } : {}),
      });
    });
    child.on("close", (code, signal) => {
      const output = Buffer.concat(chunks).toString("utf8");
      const status = code ?? 1;
      const suffix = signal ? `\nTerminated by signal ${signal}` : "";
      resolve({
        label: spec.label,
        status,
        output: `${output}${suffix}`,
        elapsedMs: Date.now() - startedAt,
        ...(spec.isI18n ? { isI18n: true } : {}),
      });
    });
  });
}

async function runI18nApp(app: string): Promise<StepResult> {
  const cwd = NodePath.join(root, app);
  const cli = NodePath.join(cwd, "node_modules/gt/bin/main.js");
  if (!NodeFS.existsSync(cli)) {
    return {
      label: `i18n (${app})`,
      status: 1,
      output: `${app}: GT CLI is missing. Install this app's dependencies before checking catalogs.`,
      elapsedMs: 0,
      isI18n: true,
    };
  }
  return runCommand({
    label: `i18n (${app})`,
    command: process.execPath,
    args: ["node_modules/gt/bin/main.js", "generate", "--check"],
    cwd,
    isI18n: true,
  });
}

// Keep all `vp run` invocations in one lane so only one Vite+ task runner executes at a time.
async function runGeneratedChecks(): Promise<Array<StepResult>> {
  const specs: ReadonlyArray<StepSpec> = [
    {
      label: "GitHub GraphQL operations",
      command: vpBin,
      args: ["run", "--filter", "@t3tools/source-control-github", "generate", "--check"],
      cwd: root,
    },
    {
      label: "Expo GraphQL operations",
      command: vpBin,
      args: ["run", "--filter", "t3", "generate", "--check"],
      cwd: root,
    },
    {
      label: "Linear GraphQL operations",
      command: vpBin,
      args: ["run", "--filter", "@t3tools/issue-tracker-linear", "generate", "--check"],
      cwd: root,
    },
    {
      label: "HTML preview assets",
      command: vpBin,
      args: ["run", "html-render:generate", "--check"],
      cwd: root,
    },
  ];
  const results: Array<StepResult> = [];
  for (const spec of specs) {
    results.push(await runCommand(spec));
  }
  return results;
}

const startedAt = Date.now();
const [knip, webI18n, mobileI18n, desktopI18n, generated] = await Promise.all([
  runCommand({
    label: "unused code (knip)",
    command: process.execPath,
    args: [NodePath.join(root, "scripts/knip-check.ts")],
    cwd: root,
  }),
  runI18nApp("apps/web"),
  runI18nApp("apps/mobile"),
  runI18nApp("apps/desktop"),
  runGeneratedChecks(),
]);

const results: ReadonlyArray<StepResult> = [knip, webI18n, mobileI18n, desktopI18n, ...generated];
let failed = false;
let i18nFailed = false;

for (const result of results) {
  const seconds = (result.elapsedMs / 1000).toFixed(1);
  if (result.status === 0) {
    console.log(`[PASS] ${result.label} (${seconds}s)`);
  } else {
    failed = true;
    if (result.isI18n) i18nFailed = true;
    console.error(`[FAIL] ${result.label} (${seconds}s)`);
    if (result.output.trim().length > 0) {
      console.error(result.output.trimEnd());
    }
  }
}

console.log(`Lint pre-checks finished in ${((Date.now() - startedAt) / 1000).toFixed(1)}s.`);

if (failed) {
  if (i18nFailed) {
    console.error(
      "\nIf catalogs drifted, run `vp run i18n:generate` in the app and translate any new keys.",
    );
  }
  process.exitCode = 1;
}
