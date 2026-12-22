#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- the standalone eval CLI reads local files and spawns the runner.
/**
 * The one list of Avalon Flow case files. `pnpm kin:*` scripts name a set here, never a file:
 * `node mcp-tool-use/kin-cases.ts [--set <name>] <script> [args]` runs `<script>` with a `--cases`
 * flag for each file of the set (`all` by default).
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const CASES = NodePath.join(import.meta.dirname, "cases");

export const KIN_CASE_SETS = {
  all: [
    "kin.ndjson",
    "kin-owed.ndjson",
    "kin-characters.ndjson",
    "kin-questions.ndjson",
    "kin-one-ask.ndjson",
    "kin-asks-words.ndjson",
    "kin-github-events.ndjson",
    "kin-github-identity.ndjson",
    "kin-sales.ndjson",
    "kin-shell.ndjson",
    "kin-numbers.ndjson",
    "kin-head-start.ndjson",
    "kin-setup.ndjson",
    "kin-key.ndjson",
    "kin-spaces.ndjson",
    "kin-space-engine.ndjson",
    "kin-carry.ndjson",
    "kin-mail-rules.ndjson",
    "kin-money-invoice-example.ndjson",
    "kin-files.ndjson",
    "kin-files-save.ndjson",
    "kin-day-in-the-life.ndjson",
    "kin-noise-app.ndjson",
    "kin-noise-set-aside.ndjson",
    "kin-fence-adversarial.ndjson",
  ],
  subset: ["kin-owed.ndjson", "kin-characters.ndjson"],
  characters: ["kin-characters.ndjson"],
  questions: ["kin-questions.ndjson"],
  ask: ["kin-one-ask.ndjson"],
  github: ["kin-github-events.ndjson", "kin-github-identity.ndjson"],
  // Dead ends are gated on their own (`kin:deadends`), with the repeat cases from two other files.
  deadends: [
    "kin-dead-ends.ndjson",
    "kin-dead-ends-guards.ndjson",
    "kin-carry.ndjson",
    "kin-one-ask.ndjson",
  ],
} as const satisfies Readonly<Record<string, ReadonlyArray<string>>>;

type CaseSet = keyof typeof KIN_CASE_SETS;
const isCaseSet = (name: string): name is CaseSet => Object.hasOwn(KIN_CASE_SETS, name);

/** The one set that takes part of a file: from the carry cases, only those about a dead end. */
const deadEndIds = () =>
  KIN_CASE_SETS.deadends.flatMap((file) =>
    NodeFS.readFileSync(NodePath.join(CASES, file), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => (JSON.parse(line) as { readonly id: string }).id)
      .filter((id) => file !== "kin-carry.ndjson" || id.startsWith("kin-carry-dead-end-")),
  );

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [, named] = args[0] === "--set" ? args.splice(0, 2) : [];
  const [script, ...rest] = args;
  const set = named ?? "all";
  if (!isCaseSet(set) || script === undefined) {
    console.error(
      `Usage: node mcp-tool-use/kin-cases.ts [--set ${Object.keys(KIN_CASE_SETS).join("|")}] <script> [args]`,
    );
    process.exit(2);
  }
  const run = NodeChildProcess.spawnSync(
    process.execPath,
    [
      NodePath.join(import.meta.dirname, script),
      ...KIN_CASE_SETS[set].flatMap((file) => ["--cases", NodePath.join(CASES, file)]),
      ...(set === "deadends" ? ["--case", deadEndIds().join(",")] : []),
      ...rest,
    ],
    { stdio: "inherit" },
  );
  process.exit(run.status ?? 1);
}
