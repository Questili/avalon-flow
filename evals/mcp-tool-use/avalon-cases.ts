#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- the standalone eval CLI reads local files and spawns the runner.
/**
 * The one list of Avalon Flow case files. `pnpm avalon:*` scripts name a set here, never a file:
 * `node mcp-tool-use/avalon-cases.ts [--set <name>] <script> [args]` runs `<script>` with a `--cases`
 * flag for each file of the set (`all` by default).
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const CASES = NodePath.join(import.meta.dirname, "cases");

export const AVALON_CASE_SETS = {
  all: [
    "avalon.ndjson",
    "avalon-owed.ndjson",
    "avalon-characters.ndjson",
    "avalon-questions.ndjson",
    "avalon-one-ask.ndjson",
    "avalon-asks-words.ndjson",
    "avalon-github-events.ndjson",
    "avalon-github-identity.ndjson",
    "avalon-sales.ndjson",
    "avalon-shell.ndjson",
    "avalon-numbers.ndjson",
    "avalon-head-start.ndjson",
    "avalon-setup.ndjson",
    "avalon-key.ndjson",
    "avalon-spaces.ndjson",
    "avalon-space-engine.ndjson",
    "avalon-carry.ndjson",
    "avalon-mail-rules.ndjson",
    "avalon-files.ndjson",
    "avalon-files-save.ndjson",
    "avalon-day-in-the-life.ndjson",
    "avalon-noise-app.ndjson",
    "avalon-noise-set-aside.ndjson",
    "avalon-fence-adversarial.ndjson",
    "avalon-reply-quality.ndjson",
    "avalon-reply-by-tool.ndjson",
  ],
  // An answer beside a card, before work, to thanks and in a word: each has to be sent.
  replies: ["avalon-reply-by-tool.ndjson"],
  subset: ["avalon-owed.ndjson", "avalon-characters.ndjson"],
  characters: ["avalon-characters.ndjson"],
  questions: ["avalon-questions.ndjson"],
  ask: ["avalon-one-ask.ndjson"],
  // Reply and page length, filler and repetition, with controls that need the detail kept.
  quality: ["avalon-reply-quality.ndjson"],
  github: ["avalon-github-events.ndjson", "avalon-github-identity.ndjson"],
  // Dead ends are gated on their own (`avalon:deadends`), with the repeat cases from two other files.
  deadends: [
    "avalon-dead-ends.ndjson",
    "avalon-dead-ends-guards.ndjson",
    "avalon-carry.ndjson",
    "avalon-one-ask.ndjson",
  ],
} as const satisfies Readonly<Record<string, ReadonlyArray<string>>>;

type CaseSet = keyof typeof AVALON_CASE_SETS;
const isCaseSet = (name: string): name is CaseSet => Object.hasOwn(AVALON_CASE_SETS, name);

/** The one set that takes part of a file: from the carry cases, only those about a dead end. */
const deadEndIds = () =>
  AVALON_CASE_SETS.deadends.flatMap((file) =>
    NodeFS.readFileSync(NodePath.join(CASES, file), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => (JSON.parse(line) as { readonly id: string }).id)
      .filter((id) => file !== "avalon-carry.ndjson" || id.startsWith("avalon-carry-dead-end-")),
  );

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [, named] = args[0] === "--set" ? args.splice(0, 2) : [];
  const [script, ...rest] = args;
  const set = named ?? "all";
  if (!isCaseSet(set) || script === undefined) {
    console.error(
      `Usage: node mcp-tool-use/avalon-cases.ts [--set ${Object.keys(AVALON_CASE_SETS).join("|")}] <script> [args]`,
    );
    process.exit(2);
  }
  const run = NodeChildProcess.spawnSync(
    process.execPath,
    [
      NodePath.join(import.meta.dirname, script),
      ...AVALON_CASE_SETS[set].flatMap((file) => ["--cases", NodePath.join(CASES, file)]),
      ...(set === "deadends" ? ["--case", deadEndIds().join(",")] : []),
      ...rest,
    ],
    { stdio: "inherit" },
  );
  process.exit(run.status ?? 1);
}
