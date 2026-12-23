#!/usr/bin/env bash
# Run from an operator's clone. No dependencies from a build or a host are needed.
set -euo pipefail
if [ "$#" -ne 2 ] && ! { [ "$#" -eq 4 ] && [ "$3" = --timeout ] && [[ "$4" =~ ^[1-9][0-9]{0,4}$ ]]; }; then
  echo "Usage: fleet-health.sh <hosts file> <commit> [--timeout seconds]" >&2
  exit 2
fi
export GIT_NO_LAZY_FETCH=1
commit="$(git rev-parse --verify --end-of-options "$2^{commit}" 2>/dev/null)" || {
  echo "Cannot find the requested commit in this clone." >&2
  exit 2
}

exec node --input-type=module - "$1" "$commit" "${4:-40}" <<'NODE'
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

const [, , file, commit, seconds] = process.argv;
const run = promisify(execFile);
function refuse(message) {
  console.error(message);
  process.exit(2);
}

let inventory;
try {
  inventory = readFileSync(file, "utf8");
} catch {
  refuse("Cannot read the hosts file.");
}
const hosts = [];
for (const [i, line] of inventory.split("\n").entries()) {
  const entry = line.trim();
  if (!entry || entry.startsWith("#")) continue;
  const match = /^(\w[\w.-]*)\s+(?:avalon@)?([\w:][\w.:-]*)$/.exec(entry);
  if (!match) refuse("Expected name and SSH host (avalon only) on line " + (i + 1));
  hosts.push({ name: match[1], target: match[2] });
}
if (!hosts.length) refuse("No hosts in the hosts file.");

const problems = {
  service: "service is not stable",
  port: "server did not answer",
  public: "check public address and certificate",
  commit: "cannot confirm the running build",
  migrations: "cannot confirm both migration heads",
  sandbox: "sandbox version or port mismatch",
  backup: "check the nightly backup",
  disk: "check free space on the database disk",
  account: "AI sign-in needed",
};

// Never relay remote diagnostics, even when they look like valid JSON.
function value(check, format) {
  const text = check.value ?? check.detail;
  return typeof text === "string" ? format.exec(text)?.[1] : undefined;
}

async function check({ name, target }) {
  let stdout, status = 0;
  try {
    ({ stdout } = await run("ssh", [
      "-nT", "-oBatchMode=yes", "-oControlPath=none", "-oStrictHostKeyChecking=yes",
      "-l", "avalon", "--", target, "~/t3code/ops/avalon/host/health.sh --json",
    ], { timeout: Number(seconds) * 1000, killSignal: "SIGKILL", maxBuffer: 65536 }));
  } catch (error) {
    process.exitCode = 1;
    if (error.killed) return name + " unreachable FAIL: timed out";
    if (error.code === 255 || typeof error.code !== "number") return name + " unreachable FAIL: SSH failed";
    // health.sh returns 1 with a complete report if a check failed.
    stdout = error.stdout;
    status = error.code;
  }

  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    report = null;
  }
  const checks = Object.keys(problems).filter(key => key !== "public" || report?.public !== undefined);
  if (checks.some(key => typeof report?.[key]?.ok !== "boolean" || typeof report[key].detail !== "string")) {
    process.exitCode = 1;
    return name + " reachable FAIL: invalid health report";
  }
  const failed = checks.find(key => !report[key].ok);
  const backupOff = report.backup.value === "off";
  let problem = failed ? problems[failed] : status ? "health command failed" : "";
  if (failed === "backup" && backupOff) problem = "nightly backups are off";
  const sha = value(report.commit, /^([a-f0-9]{40})$/);
  const migrations = value(report.migrations, /^(\d{1,8}\/K\d{1,8})$/);
  const minutes = value(report.backup, /^(-?\d{1,12}) min old$/);
  const backup = backupOff ? "off" : minutes ? minutes + "min" : report.backup.value === "no backup" ? "none" : "?";
  const free = value(report.disk, /^(\d{1,14}) MiB free$/);
  if (!sha || !migrations || !minutes || !free) problem ||= "invalid health report";
  let behind = "?";
  if (sha) {
    try {
      const { stdout } = await run("git", ["rev-list", "--count", sha + ".." + commit]);
      behind = stdout.trim();
    } catch {
      problem ||= "cannot compare commits; check local history";
    }
  }
  if (problem) process.exitCode = 1;
  return [
    name, "reachable", "commit=" + (sha ?? "?"), "behind=" + behind,
    "migrations=" + (migrations ?? "?"), "backup=" + backup,
    "disk=" + (free ? free + "MiB" : "?"), "AI=" + (report.account.ok ? "signed-in" : "sign-in-needed"),
    ...(report.public ? ["HTTPS=" + (report.public.ok ? "ok" : "failed")] : []),
    problem ? "FAIL: " + problem : "OK",
  ].join(" ");
}

for (const line of await Promise.all(hosts.map(check))) console.log(line);
NODE
