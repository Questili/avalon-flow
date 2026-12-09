#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeChildProcess from "node:child_process";

import {
  buildKinCommands,
  EVALS_DIR,
  KIN_RUN_MODES,
  type KinRunMode,
  readKinManifest,
} from "./kin-manifest.ts";

const isKinRunMode = (value: string | undefined): value is KinRunMode =>
  value !== undefined && (KIN_RUN_MODES as ReadonlyArray<string>).includes(value);

const [mode, ...extraArgs] = process.argv.slice(2);
if (!isKinRunMode(mode)) {
  console.error(`Usage: node scripts/kin-run.ts <${KIN_RUN_MODES.join("|")}> [args...]`);
  process.exit(2);
}

const manifest = readKinManifest();
const commands = buildKinCommands(mode, manifest.cases, extraArgs);

for (const command of commands) {
  const result = NodeChildProcess.spawnSync(process.execPath, [...command.args], {
    cwd: EVALS_DIR,
    stdio: "inherit",
  });
  if (result.error !== undefined) {
    console.error(result.error);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
