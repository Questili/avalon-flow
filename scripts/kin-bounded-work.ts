// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Synchronous source and Git checks in a standalone CLI.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import ts from "typescript-legacy";

import { ownership } from "./kin-footprint-ownership.ts";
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
  risingCounts,
  unwrapExpression,
} from "./lib/kin-baseline.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const baselinePath = "scripts/kin-bounded-work-baseline.json";
const helper = "packages/shared/src/kinBoundedTimer.ts";
const candidates =
  /\b(?:setTimeout|setInterval|while|for|retry(?:OrElse)?|repeat|forever)\b|node:timers/;
const timer = /^(?:setTimeout|setInterval)$/;
const effectLoop = /^(?:retry|retryOrElse|repeat)$/;

export const boundedWorkMessage =
  "Raw timers and unbounded retries can keep running after the caller is done. Use scheduleKinBounded with a run limit and cancel on cleanup, or use an explicitly finite Effect schedule.";

export function scanBoundedWork(file: string, source: string) {
  if (file === helper || !candidates.test(source)) return [];
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const hits = new Set<ts.Node>();
  const report = (node: ts.Node) => hits.add(node);
  const imports = collectEffectImports(ast);
  for (const node of ast.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const module = node.moduleSpecifier.text;
    if (!node.importClause?.isTypeOnly && /^(?:node:)?timers(?:\/promises)?$/.test(module))
      report(node);
  }
  const positiveCount = (node: ts.Expression | undefined) =>
    node !== undefined &&
    ts.isNumericLiteral(node) &&
    Number.isSafeInteger(Number(node.text)) &&
    Number(node.text) >= 0;
  const finiteSchedule = (node: ts.Expression): boolean => {
    const value = unwrapExpression(node);
    if (!ts.isCallExpression(value)) return false;
    const method = memberAccess(value.expression);
    return (
      method !== undefined &&
      isEffectNamespace(imports, method.object, "Schedule") &&
      method.key === "recurs" &&
      positiveCount(value.arguments[0])
    );
  };
  const finite = (node: ts.Expression) => {
    const value = unwrapExpression(node);
    return (
      finiteSchedule(value) ||
      (ts.isObjectLiteralExpression(value) &&
        value.properties.some(
          (property) =>
            ts.isPropertyAssignment(property) &&
            ((nodeText(property.name) === "times" && positiveCount(property.initializer)) ||
              (nodeText(property.name) === "schedule" && finiteSchedule(property.initializer))),
        ))
    );
  };
  const always = (node: ts.Expression) => {
    const value = unwrapExpression(node);
    return (
      value.kind === ts.SyntaxKind.TrueKeyword ||
      (ts.isNumericLiteral(value) && Number(value.text) !== 0)
    );
  };
  const visit = (node: ts.Node) => {
    if (
      ts.isIdentifier(node) &&
      timer.test(node.text) &&
      !ts.isPropertyAccessExpression(node.parent)
    ) {
      if (!ts.isTypeQueryNode(node.parent)) report(node);
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const method = memberAccess(node);
      if (
        method &&
        (timer.test(method.key) ||
          (method.key === "forever" && isEffectNamespace(imports, method.object, "Schedule")))
      )
        report(node);
    }
    if (ts.isCallExpression(node)) {
      const method = memberAccess(node.expression);
      const imported = importedEffectMethod(imports, node.expression);
      if (
        ((method &&
          effectLoop.test(method.key) &&
          isEffectNamespace(imports, method.object, "Effect")) ||
          (imported && effectLoop.test(imported))) &&
        !node.arguments.some(finite)
      )
        report(node);
      if (
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          nodeText(node.expression) === "require") &&
        /^(?:node:)?timers(?:\/promises)?$/.test(nodeText(node.arguments[0]) ?? "")
      )
        report(node);
    }
    if (
      ((ts.isWhileStatement(node) || ts.isDoStatement(node)) && always(node.expression)) ||
      (ts.isForStatement(node) && (node.condition === undefined || always(node.condition)))
    )
      report(node);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return [...hits].map((node) => ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1);
}

export function baselineProblems(current: Counts, baseline: Counts, previous?: Counts) {
  return checkBaselineCounts(current, baseline, {
    label: "bounded-work",
    message: boundedWorkMessage,
    previous,
  });
}

export function ownedSource(kinOwned: readonly string[]) {
  const ours = ownership(kinOwned);
  return (file: string) =>
    /\.[cm]?[jt]sx?$/.test(file) && (ours(file) || /^apps\/[^/]+\/src\/kin\//.test(file));
}

export const countCopySuppressions = (source: string) =>
  [
    ...source.matchAll(
      /(?:\/\/|\/\*)\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?[ \t]*([^\r\n*]*)/g,
    ),
  ].filter(([, rules]) => {
    const ruleList = rules?.split("--")[0]?.trim();
    return !ruleList || ruleList.includes("kin-untranslated-copy");
  }).length;

function run(base: string | undefined) {
  const runner = createGitBaselineRunner(root);
  const config = JSON.parse(
    NodeFS.readFileSync(NodePath.join(root, "scripts/kin-t3-footprint.json"), "utf8"),
  ) as { kinOwned: string[] };
  const counts: Counts = {};
  const copySuppressions = new Map<string, number>();
  const inScope = ownedSource(config.kinOwned);
  for (const file of runner.listFiles()) {
    if (!inScope(file)) continue;
    const absolute = NodePath.join(root, file);
    if (!NodeFS.existsSync(absolute)) continue;
    const source = NodeFS.readFileSync(absolute, "utf8");
    const violations = scanBoundedWork(file, source);
    if (
      /^(?:apps\/(?:web\/src\/kin|mobile\/src\/features\/chats)|packages\/client-runtime\/src\/kin)\//.test(
        file,
      )
    ) {
      const suppressions = countCopySuppressions(source);
      if (suppressions) copySuppressions.set(file, suppressions);
    }
    if (violations.length) counts[file] = violations.length;
  }
  if (base === "--counts") {
    console.log(JSON.stringify(counts, null, 2));
    return;
  }
  const baseline = runner.workingCounts(baselinePath);
  const mergeBase = runner.resolveMergeBase(base);
  console.log(
    `Bounded work baseline: ${countTotal(baseline)} violations across ${Object.keys(baseline).length} files.`,
  );
  const problems = baselineProblems(
    counts,
    baseline,
    runner.previousCounts(mergeBase, baselinePath),
  );
  for (const [file, count] of copySuppressions) {
    if (count <= countCopySuppressions(runner.previousFile(mergeBase, file) ?? "")) continue;
    problems.push(
      `${file}: Suppressing untranslated-copy lint hides strings from the catalogs. Translate the visible copy rather than disabling the rule.`,
    );
  }
  const copyPath = "scripts/kin-untranslated-copy-baseline.json";
  if (NodeFS.existsSync(NodePath.join(root, copyPath))) {
    const copy = runner.workingCounts(copyPath);
    const previous = runner.previousCounts(mergeBase, copyPath);
    console.log(
      `Untranslated copy baseline: ${countTotal(copy)} violations across ${Object.keys(copy).length} files.`,
    );
    if (previous) problems.push(...risingCounts(copy, previous, "untranslated copy"));
  }
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  run(process.argv[2]);
}
