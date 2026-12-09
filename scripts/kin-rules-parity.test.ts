// @effect-diagnostics nodeBuiltinImport:off - Parity checks read repository docs and scripts directly from disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");

const REPO_PATH_PREFIXES =
  "(?:apps|packages|scripts|docs|verification|oxlint-plugin-t3code|branding|evals|ops|infra|\\.github|\\.agents)";
const ROOT_FILES = new Set(["KIN.md", "vite.config.ts", "package.json", "pnpm-workspace.yaml"]);
const SERVER_KIN_SHORTHAND = /^(?:work|lead|mcp|people|scheduled|memory|pulse)\/[^\s`]+$/;
const CLIENT_RUNTIME_SHORTHAND = /^kin\/[^\s`]+$/;

function listActiveKinRuleIds(repoRoot: string): ReadonlyArray<string> {
  const rulesDir = NodePath.join(repoRoot, "oxlint-plugin-t3code/rules");
  return NodeFS.readdirSync(rulesDir)
    .filter((file) => /^kin-[^/]+\.ts$/.test(file) && !file.endsWith(".test.ts"))
    .map((file) => `t3code/${file.slice(0, -3)}`)
    .sort();
}

function extractWorkflowReminderLabels(workflowText: string): ReadonlyArray<string> {
  const match = /const allowed = \[([^\]]+)\];/.exec(workflowText);
  if (!match) {
    throw new Error(
      "Could not find `const allowed = [...]` in .github/workflows/kin-pr-reminders.yml",
    );
  }
  return [...match[1]!.matchAll(/"([a-z0-9-]+)"/g)].map(([, label]) => label!).sort();
}

function extractScriptReminders(scriptText: string): {
  readonly labels: ReadonlyArray<string>;
  readonly bypassPrefixes: ReadonlyArray<string>;
} {
  const labels = new Set<string>();
  const bypassPrefixes = new Set<string>();

  for (const [, label] of scriptText.matchAll(/\blabel:\s*"([a-z0-9-]+)"/g)) {
    labels.add(label!);
  }
  for (const [, evidence] of scriptText.matchAll(/\bevidence:\s*"([A-Z][^"]+)"/g)) {
    bypassPrefixes.add(`${evidence!}:`);
  }
  for (const [, prefix] of scriptText.matchAll(
    /\/\^([A-Z][A-Za-z0-9 -]+):\[\^\\S\\r\\n\]\*\\S\[\^\\r\\n\]\*\$\/im/g,
  )) {
    if (prefix !== "People-change") {
      bypassPrefixes.add(`${prefix!}:`);
    }
  }

  return {
    labels: [...labels].sort(),
    bypassPrefixes: [...bypassPrefixes].sort(),
  };
}

function globExists(repoRoot: string, pattern: string): boolean {
  const dir = NodePath.dirname(pattern);
  const base = NodePath.basename(pattern);
  const absDir = NodePath.join(repoRoot, dir);
  if (!NodeFS.existsSync(absDir) || !NodeFS.statSync(absDir).isDirectory()) return false;
  const regex = new RegExp(
    `^${base.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*")}$`,
  );
  return NodeFS.readdirSync(absDir).some((entry) => regex.test(entry));
}

function findMissingRuleIds(
  rulesMarkdown: string,
  expectedRuleIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return expectedRuleIds.filter((ruleId) => !rulesMarkdown.includes(ruleId));
}

function findMissingReminderDocs(
  kinMarkdown: string,
  expectedLabels: ReadonlyArray<string>,
  expectedBypassPrefixes: ReadonlyArray<string>,
): {
  readonly missingLabels: ReadonlyArray<string>;
  readonly missingBypassPrefixes: ReadonlyArray<string>;
} {
  return {
    missingLabels: expectedLabels.filter((label) => !kinMarkdown.includes(label)),
    missingBypassPrefixes: expectedBypassPrefixes.filter((prefix) => !kinMarkdown.includes(prefix)),
  };
}

function findMissingCitedPaths(rulesMarkdown: string, repoRoot: string): ReadonlyArray<string> {
  const missing = new Set<string>();
  const rulesDir = NodePath.join(repoRoot, "docs/kin");

  // 1. Check relative Markdown links such as [PR reminder checker](../../scripts/kin-pr-reminders.mjs).
  for (const [, rawTarget] of rulesMarkdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = rawTarget!;
    if (/^(?:https?:\/\/|mailto:|#)/.test(target)) continue;
    const clean = target.split(/[?#]/, 1)[0]!;
    if (!clean) continue;
    const resolved = NodePath.resolve(rulesDir, clean);
    if (!NodeFS.existsSync(resolved)) {
      missing.add(target);
    }
  }

  // 2. Check repository paths cited inside inline code spans.
  const repoPathRe = new RegExp(`(?:^|\\s)(${REPO_PATH_PREFIXES}/[^\\s\`'"(),;]+)`, "g");
  for (const [, span] of rulesMarkdown.matchAll(/`([^`\n]+)`/g)) {
    const text = span!.trim();
    if (!text) continue;

    let matchedRepoPath = false;
    for (const [, rawPath] of text.matchAll(repoPathRe)) {
      matchedRepoPath = true;
      const candidate = rawPath!.replace(/[.,;:]+$/, "");
      if (candidate.includes("*")) {
        if (!globExists(repoRoot, candidate)) missing.add(candidate);
      } else if (!NodeFS.existsSync(NodePath.join(repoRoot, candidate))) {
        missing.add(candidate);
      }
    }
    if (matchedRepoPath) continue;

    if (ROOT_FILES.has(text)) {
      if (!NodeFS.existsSync(NodePath.join(repoRoot, text))) missing.add(text);
      continue;
    }

    if (SERVER_KIN_SHORTHAND.test(text)) {
      const candidate = NodePath.join("apps/server/src/kin", text);
      if (!NodeFS.existsSync(NodePath.join(repoRoot, candidate))) missing.add(text);
      continue;
    }

    if (CLIENT_RUNTIME_SHORTHAND.test(text)) {
      const candidate = NodePath.join("packages/client-runtime/src", text);
      if (!NodeFS.existsSync(NodePath.join(repoRoot, candidate))) missing.add(text);
    }
  }

  return [...missing].sort();
}

describe("Kin governance docs parity", () => {
  const rulesMarkdown = NodeFS.readFileSync(NodePath.join(REPO_ROOT, "docs/kin/RULES.md"), "utf8");
  const kinMarkdown = NodeFS.readFileSync(NodePath.join(REPO_ROOT, "KIN.md"), "utf8");
  const remindersScript = NodeFS.readFileSync(
    NodePath.join(REPO_ROOT, "scripts/kin-pr-reminders.mjs"),
    "utf8",
  );
  const remindersWorkflow = NodeFS.readFileSync(
    NodePath.join(REPO_ROOT, ".github/workflows/kin-pr-reminders.yml"),
    "utf8",
  );

  it("documents every active oxlint-plugin-t3code/rules/kin-*.ts rule in docs/kin/RULES.md", () => {
    const activeRules = listActiveKinRuleIds(REPO_ROOT);
    expect(activeRules.length).toBeGreaterThanOrEqual(7);
    expect(
      findMissingRuleIds(rulesMarkdown, activeRules),
      "Undocumented kin-* oxlint rule IDs in docs/kin/RULES.md",
    ).toEqual([]);
  });

  it("documents every enforced PR reminder label and bypass prefix in KIN.md", () => {
    const workflowLabels = extractWorkflowReminderLabels(remindersWorkflow);
    const { labels: scriptLabels, bypassPrefixes } = extractScriptReminders(remindersScript);

    expect(
      scriptLabels,
      "scripts/kin-pr-reminders.mjs and .github/workflows/kin-pr-reminders.yml reminder labels drifted",
    ).toEqual(workflowLabels);
    expect(workflowLabels.length).toBeGreaterThanOrEqual(16);

    const { missingLabels, missingBypassPrefixes } = findMissingReminderDocs(
      kinMarkdown,
      workflowLabels,
      bypassPrefixes,
    );
    expect(missingLabels, "Undocumented PR reminder labels in KIN.md").toEqual([]);
    expect(missingBypassPrefixes, "Undocumented PR reminder bypass prefixes in KIN.md").toEqual([]);
  });

  it("resolves every repository file path cited in docs/kin/RULES.md to an existing path", () => {
    expect(
      findMissingCitedPaths(rulesMarkdown, REPO_ROOT),
      "Broken file path citations in docs/kin/RULES.md",
    ).toEqual([]);
  });

  it("detects missing rule IDs, reminder labels, bypass prefixes, and broken paths in fixtures", () => {
    const activeRules = listActiveKinRuleIds(REPO_ROOT);
    const withoutRule = rulesMarkdown.replaceAll("t3code/kin-untranslated-copy", "removed-rule");
    expect(findMissingRuleIds(withoutRule, activeRules)).toEqual(["t3code/kin-untranslated-copy"]);

    const workflowLabels = extractWorkflowReminderLabels(remindersWorkflow);
    const { bypassPrefixes } = extractScriptReminders(remindersScript);
    const withoutLabelAndBypass = kinMarkdown
      .replaceAll("lock-exits-unchecked", "removed-label")
      .replaceAll("Regression proof:", "Removed prefix:");
    expect(findMissingReminderDocs(withoutLabelAndBypass, workflowLabels, bypassPrefixes)).toEqual({
      missingLabels: ["lock-exits-unchecked"],
      missingBypassPrefixes: ["Regression proof:"],
    });

    const withBrokenPaths = `${rulesMarkdown}\nSee \`scripts/does-not-exist.ts\` and [missing](../../scripts/also-missing.ts).\n`;
    expect(findMissingCitedPaths(withBrokenPaths, REPO_ROOT)).toEqual([
      "../../scripts/also-missing.ts",
      "scripts/does-not-exist.ts",
    ]);
  });
});
