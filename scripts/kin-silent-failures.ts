// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Synchronous source and Git checks in a standalone CLI.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import ts from "typescript-legacy";

import {
  type Counts,
  checkBaselineCounts,
  collectEffectImports,
  countTotal,
  createGitBaselineRunner,
  importedEffectMethod,
  isEffectNamespace,
  memberAccess,
  nodeText,
  unwrapExpression,
} from "./lib/kin-baseline.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const baselinePath = "scripts/kin-silent-failures-baseline.json";
const candidates =
  /\b(?:ignore|ignoreCause)\b|\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*\}/;
const ignoreMethod = /^(?:ignore|ignoreCause)$/;

export const silentFailuresMessage =
  "Unlogged error swallowing hides runtime failures and dropped deliveries. Log the cause (for example Effect.ignoreCause({ log: true }) or Effect.ignore({ log: true })), retry, or surface the failure instead.";

export function isKinServerProductionFile(file: string) {
  return (
    /^apps\/server\/src\/kin\/.*\.tsx?$/.test(file) && !/\.(?:test|spec|testkit)\.tsx?$/.test(file)
  );
}

export function scanSilentFailures(file: string, source: string) {
  if (!candidates.test(source)) return [];
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const hits = new Set<ts.Node>();
  const report = (node: ts.Node) => hits.add(node);
  const imports = collectEffectImports(ast);

  const isCallee = (node: ts.Node): boolean => {
    let current = node;
    while (
      current.parent &&
      (ts.isParenthesizedExpression(current.parent) ||
        ts.isAsExpression(current.parent) ||
        ts.isNonNullExpression(current.parent))
    ) {
      current = current.parent;
    }
    return ts.isCallExpression(current.parent) && current.parent.expression === current;
  };

  const effectMethod = (node: ts.Expression) => {
    const access = memberAccess(node);
    if (access && isEffectNamespace(imports, access.object, "Effect")) return access.key;
    return importedEffectMethod(imports, node);
  };

  const hasTruthyLogOption = (node: ts.Expression): boolean => {
    const value = unwrapExpression(node);
    if (!ts.isObjectLiteralExpression(value)) return false;
    return value.properties.some((property) => {
      if (!ts.isPropertyAssignment(property) || nodeText(property.name) !== "log") return false;
      const init = unwrapExpression(property.initializer);
      return (
        init.kind === ts.SyntaxKind.TrueKeyword ||
        (ts.isStringLiteralLike(init) && init.text.length > 0)
      );
    });
  };

  const visit = (node: ts.Node) => {
    if (ts.isCatchClause(node) && node.block.statements.length === 0) {
      report(node);
    }

    if (ts.isCallExpression(node)) {
      const method = effectMethod(node.expression);
      if (method && ignoreMethod.test(method) && !node.arguments.some(hasTruthyLogOption)) {
        report(node);
      }
    } else if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      !isCallee(node) &&
      !ts.isTypeQueryNode(node.parent)
    ) {
      const access = memberAccess(node);
      if (
        access &&
        ignoreMethod.test(access.key) &&
        isEffectNamespace(imports, access.object, "Effect")
      ) {
        report(node);
      }
    } else if (
      ts.isIdentifier(node) &&
      !isCallee(node) &&
      !ts.isImportSpecifier(node.parent) &&
      !ts.isTypeQueryNode(node.parent) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
      !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
    ) {
      const imported = importedEffectMethod(imports, node);
      if (imported && ignoreMethod.test(imported)) {
        report(node);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(ast);
  return [...hits]
    .map((node) => ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1)
    .sort((a, b) => a - b);
}

export function baselineProblems(current: Counts, baseline: Counts, previous?: Counts) {
  return checkBaselineCounts(current, baseline, {
    label: "silent-failures",
    message: silentFailuresMessage,
    previous,
  });
}

function run(base: string | undefined) {
  const runner = createGitBaselineRunner(root);
  const counts: Counts = {};
  for (const file of runner.listFiles("apps/server/src/kin")) {
    if (!isKinServerProductionFile(file)) continue;
    const absolute = NodePath.join(root, file);
    if (!NodeFS.existsSync(absolute)) continue;
    const source = NodeFS.readFileSync(absolute, "utf8");
    const violations = scanSilentFailures(file, source);
    if (violations.length) counts[file] = violations.length;
  }

  if (base === "--counts") {
    console.log(JSON.stringify(counts, null, 2));
    return;
  }

  const baseline = runner.workingCounts(baselinePath);
  const mergeBase = runner.resolveMergeBase(base);

  console.log(
    `Silent failures baseline: ${countTotal(baseline)} violations across ${Object.keys(baseline).length} files.`,
  );
  const problems = baselineProblems(
    counts,
    baseline,
    runner.previousCounts(mergeBase, baselinePath),
  );
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  run(process.argv[2]);
}
