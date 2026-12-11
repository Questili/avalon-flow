// @effect-diagnostics nodeBuiltinImport:off - static drift checks for fork-owned skill scripts and guides.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";

import { KIN_SIM_SUBCOMMANDS } from "./kin-sim.ts";
import { KIN_VERIFY_SUBCOMMANDS } from "./kin-verify.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "..");
const VERIFY_KIN_SCRIPTS_DIR = NodePath.join(ROOT, ".agents/skills/verify-kin/scripts");
const KIN_SIM_SKILL = NodePath.join(ROOT, ".agents/skills/kin-sim/SKILL.md");
const VERIFY_KIN_SKILL = NodePath.join(ROOT, ".agents/skills/verify-kin/SKILL.md");

const readLines = (filePath: string, startLine: number, endLine: number): ReadonlyArray<string> =>
  NodeFS.readFileSync(filePath, "utf8")
    .split("\n")
    .slice(startLine - 1, endLine);

function extractVerifyKinInvocations(
  lines: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<string>> {
  const invocations: Array<Array<string>> = [];
  let inBashBlock = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inBashBlock = !inBashBlock && trimmed.startsWith("```bash");
      continue;
    }
    if (!inBashBlock) continue;
    const withoutComment = trimmed.replace(/\s+#.*$/, "").trim();
    if (withoutComment === "" || withoutComment.startsWith("kv()")) continue;
    let rest: string | undefined;
    if (withoutComment.startsWith("node scripts/kin-verify.ts ")) {
      rest = withoutComment.slice("node scripts/kin-verify.ts ".length).trim();
    } else if (withoutComment.startsWith("kv ")) {
      rest = withoutComment.slice("kv ".length).trim();
    }
    if (rest === undefined || rest === "") continue;
    // Strip quoted strings and subshells before splitting so we inspect command tokens only.
    const tokens = rest
      .replace(/\$\([^)]*\)/g, "SUBSHELL")
      .replace(/"[^"]*"|'[^']*'/g, "ARG")
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length > 0) invocations.push(tokens);
  }
  return invocations;
}

describe("fork-owned skill drift checks", () => {
  it("validates bash -n syntax for all shell scripts in .agents/skills/verify-kin/scripts/", () => {
    const entries = NodeFS.readdirSync(VERIFY_KIN_SCRIPTS_DIR).sort();
    const shellScripts = entries.filter((name) => name.endsWith(".sh"));
    const jsScripts = entries.filter((name) => name.endsWith(".mjs") || name.endsWith(".js"));

    assert.isAbove(shellScripts.length, 50);
    assert.strictEqual(shellScripts.length + jsScripts.length, entries.length);

    const failures: Array<string> = [];
    for (const file of shellScripts) {
      const fullPath = NodePath.join(VERIFY_KIN_SCRIPTS_DIR, file);
      const result = NodeChildProcess.spawnSync("bash", ["-n", fullPath], { encoding: "utf8" });
      if (result.status !== 0) {
        failures.push(`${file}: ${(result.stderr || result.stdout).trim()}`);
      }
    }
    for (const file of jsScripts) {
      const fullPath = NodePath.join(VERIFY_KIN_SCRIPTS_DIR, file);
      const result = NodeChildProcess.spawnSync(process.execPath, ["--check", fullPath], {
        encoding: "utf8",
      });
      if (result.status !== 0) {
        failures.push(`${file}: ${(result.stderr || result.stdout).trim()}`);
      }
    }
    assert.deepStrictEqual(failures, []);
  });

  it("matches documented commands in .agents/skills/kin-sim/SKILL.md against kin-sim CLI subcommands", () => {
    const text = readLines(KIN_SIM_SKILL, 1, 17).join("\n");
    const known = new Set<string>(KIN_SIM_SUBCOMMANDS);
    const documented: Array<string> = [];

    for (const match of text.matchAll(/`node scripts\/kin-sim\.ts([^`]+)`/g)) {
      const tokens = match[1]!.trim().split(/\s+/).filter(Boolean);
      let index = 0;
      while (index < tokens.length && tokens[index]!.startsWith("--")) {
        index += 2;
      }
      const command = tokens[index];
      assert.isDefined(command, `Missing command in invocation: ${match[0]}`);
      documented.push(command!);
      assert.isTrue(known.has(command!), `Unknown kin-sim command "${command}" in ${match[0]}`);
    }

    for (const match of text.matchAll(/`capture\s+[^`]+`/g)) {
      documented.push("capture");
      assert.isTrue(known.has("capture"), `Missing capture command for ${match[0]}`);
    }

    assert.includeMembers(documented, ["up", "down", "capture"]);
  });

  it("matches documented commands in .agents/skills/verify-kin/SKILL.md against kin-verify CLI subcommands", () => {
    const lines = readLines(VERIFY_KIN_SKILL, 13, 106);
    const invocations = extractVerifyKinInvocations(lines);
    assert.isAbove(invocations.length, 20);

    const topLevel = new Set<string>(KIN_VERIFY_SUBCOMMANDS.topLevel);
    const nested: Record<string, ReadonlySet<string>> = {
      web: new Set(KIN_VERIFY_SUBCOMMANDS.web),
      mail: new Set(KIN_VERIFY_SUBCOMMANDS.mail),
      push: new Set(KIN_VERIFY_SUBCOMMANDS.push),
      device: new Set(KIN_VERIFY_SUBCOMMANDS.device),
      prompt: new Set(KIN_VERIFY_SUBCOMMANDS.prompt),
      clock: new Set(KIN_VERIFY_SUBCOMMANDS.clock),
      vendor: new Set(KIN_VERIFY_SUBCOMMANDS.vendor),
      phone: new Set(KIN_VERIFY_SUBCOMMANDS.phone),
    };

    for (const tokens of invocations) {
      let command = tokens[0]!;
      let action = tokens[1];
      assert.isTrue(topLevel.has(command), `Unknown kin-verify command "${command}"`);

      if (command === "as") {
        // `as <person> <web|rpc|wire> [subcommand]`
        command = tokens[2]!;
        action = tokens[3];
        assert.isTrue(topLevel.has(command), `Unknown kin-verify command after as: "${command}"`);
      }

      const allowedNested = nested[command];
      if (allowedNested !== undefined) {
        assert.isDefined(action, `Missing subcommand for "${command}"`);
        assert.isTrue(
          allowedNested.has(action!),
          `Unknown subcommand "${command} ${action}" in verify-kin SKILL.md`,
        );
      }
    }

    // Core five scenarios documented in lines 34-40 must exist as executable scripts.
    const coreScenarioLines = readLines(VERIFY_KIN_SKILL, 34, 40);
    const coreScenarios = coreScenarioLines
      .map((line) => /^\|\s*`([a-z0-9-]+)`\s*\|/.exec(line)?.[1])
      .filter((name): name is string => name !== undefined);
    assert.strictEqual(coreScenarios.length, 5);
    for (const scenario of coreScenarios) {
      const scriptPath = NodePath.join(VERIFY_KIN_SCRIPTS_DIR, `${scenario}.sh`);
      assert.isTrue(NodeFS.existsSync(scriptPath), `Missing core scenario script: ${scriptPath}`);
    }
  });
});
