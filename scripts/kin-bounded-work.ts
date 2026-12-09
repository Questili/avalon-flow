// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Synchronous source and Git checks in a standalone CLI.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import ts from "typescript-legacy";

import { ownership } from "./kin-footprint-ownership.ts";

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
  const imports = new Map<string, string>();
  for (const node of ast.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const module = node.moduleSpecifier.text;
    if (!node.importClause?.isTypeOnly && /^(?:node:)?timers(?:\/promises)?$/.test(module))
      report(node);
    const bindings = node.importClause?.namedBindings;
    if (!bindings || !module.startsWith("effect")) continue;
    if (ts.isNamedImports(bindings)) {
      for (const specifier of bindings.elements) {
        imports.set(
          specifier.name.text,
          module + "/" + (specifier.propertyName ?? specifier.name).text,
        );
      }
    } else {
      imports.set(bindings.name.text, module);
    }
  }
  const unwrap = (node: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
      ? unwrap(node.expression)
      : node;
  const name = (node: ts.Node | undefined) =>
    node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : undefined;
  const member = (node: ts.Expression) => {
    const item = unwrap(node);
    if (ts.isPropertyAccessExpression(item))
      return { object: item.expression, key: item.name.text };
    if (ts.isElementAccessExpression(item) && ts.isStringLiteralLike(item.argumentExpression)) {
      return { object: item.expression, key: item.argumentExpression.text };
    }
  };
  const namespace = (item: ts.Expression, expected: string) => {
    const id = name(item);
    return id !== undefined && (id === expected || imports.get(id) === "effect/" + expected);
  };
  const positiveCount = (node: ts.Expression | undefined) =>
    node !== undefined &&
    ts.isNumericLiteral(node) &&
    Number.isSafeInteger(Number(node.text)) &&
    Number(node.text) >= 0;
  const finiteSchedule = (node: ts.Expression): boolean => {
    const value = unwrap(node);
    if (!ts.isCallExpression(value)) return false;
    const method = member(value.expression);
    return (
      method !== undefined &&
      namespace(method.object, "Schedule") &&
      method.key === "recurs" &&
      positiveCount(value.arguments[0])
    );
  };
  const finite = (node: ts.Expression) => {
    const value = unwrap(node);
    return (
      finiteSchedule(value) ||
      (ts.isObjectLiteralExpression(value) &&
        value.properties.some(
          (property) =>
            ts.isPropertyAssignment(property) &&
            ((name(property.name) === "times" && positiveCount(property.initializer)) ||
              (name(property.name) === "schedule" && finiteSchedule(property.initializer))),
        ))
    );
  };
  const always = (node: ts.Expression) => {
    const value = unwrap(node);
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
      const method = member(node);
      if (
        method &&
        (timer.test(method.key) ||
          (method.key === "forever" && namespace(method.object, "Schedule")))
      )
        report(node);
    }
    if (ts.isCallExpression(node)) {
      const method = member(node.expression);
      const imported = imports
        .get(name(node.expression) ?? "")
        ?.match(/^effect\/Effect\/(.+)$/)?.[1];
      if (
        ((method && effectLoop.test(method.key) && namespace(method.object, "Effect")) ||
          (imported && effectLoop.test(imported))) &&
        !node.arguments.some(finite)
      )
        report(node);
      if (
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          name(node.expression) === "require") &&
        /^(?:node:)?timers(?:\/promises)?$/.test(name(node.arguments[0]) ?? "")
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

type Counts = Record<string, number>;
const size = (counts: Counts) => Object.values(counts).reduce((sum, count) => sum + count, 0);
const readCounts = (file: string, contents: string): Counts => {
  const data: unknown = JSON.parse(contents);
  if (
    typeof data !== "object" ||
    data === null ||
    Array.isArray(data) ||
    !Object.values(data).every((count) => Number.isSafeInteger(count) && count > 0)
  ) {
    throw new Error(`${file}: each baseline entry must be a path with a positive integer count.`);
  }
  return data as Counts;
};

function risingCounts(baseline: Counts, previous: Counts, label: string) {
  return Object.entries(baseline).flatMap(([file, count]) =>
    count > (previous[file] ?? 0)
      ? [
          `${file}: the ${label} baseline can only shrink. Remove the new violation instead of raising the count.`,
        ]
      : [],
  );
}

export function baselineProblems(current: Counts, baseline: Counts, previous?: Counts) {
  const problems = previous ? risingCounts(baseline, previous, "bounded-work") : [];
  for (const [file, found] of Object.entries(current)) {
    const allowed = baseline[file] ?? 0;
    if (found > allowed)
      problems.push(`${file}: ${found} violations, ${allowed} baseline. ${boundedWorkMessage}`);
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const found = current[file] ?? 0;
    if (allowed > found) {
      problems.push(
        `${file}: ${found} violations, ${allowed} baseline. Run \`node scripts/kin-bounded-work.ts --sync-baseline\` to lower the baseline.`,
      );
    }
  }
  return problems;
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

function parseArgs(argv: readonly string[]) {
  let mode: "check" | "counts" | "sync" = "check";
  let base: string | undefined;
  for (const arg of argv) {
    if (arg === "--counts") mode = "counts";
    else if (arg === "--sync-baseline") mode = "sync";
    else if (!base) base = arg;
  }
  return { mode, base };
}

function run(argv: readonly string[]) {
  const { mode, base } = parseArgs(argv);
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }).trim();
  const config = JSON.parse(
    NodeFS.readFileSync(NodePath.join(root, "scripts/kin-t3-footprint.json"), "utf8"),
  ) as { kinOwned: string[] };
  const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0");
  const counts: Counts = {};
  const copySuppressions = new Map<string, number>();
  const inScope = ownedSource(config.kinOwned);
  for (const file of [...new Set(files)].sort()) {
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
  if (mode === "counts") {
    console.log(JSON.stringify(counts, null, 2));
    return;
  }
  const workingCounts = (file: string) =>
    readCounts(file, NodeFS.readFileSync(NodePath.join(root, file), "utf8"));
  const baseline = workingCounts(baselinePath);
  const mergeBase = base && git("merge-base", base, "HEAD");
  const previousFile = (file: string) =>
    mergeBase && git("--literal-pathspecs", "ls-tree", mergeBase, "--", file)
      ? git("show", `${mergeBase}:${file}`)
      : undefined;
  const previousCounts = (file: string) => {
    const contents = previousFile(file);
    return contents === undefined ? undefined : readCounts(file, contents);
  };
  const previous = previousCounts(baselinePath);
  if (mode === "sync") {
    const rising = [
      ...risingCounts(counts, baseline, "bounded-work"),
      ...(previous ? risingCounts(counts, previous, "bounded-work") : []),
    ];
    if (rising.length) {
      console.error([...new Set(rising)].join("\n"));
      process.exitCode = 1;
      return;
    }
    NodeFS.writeFileSync(
      NodePath.join(root, baselinePath),
      `${JSON.stringify(counts, null, 2)}\n`,
      "utf8",
    );
    console.log(
      `Updated ${baselinePath}: ${size(counts)} violations across ${Object.keys(counts).length} files.`,
    );
    return;
  }
  console.log(
    `Bounded work baseline: ${size(baseline)} violations across ${Object.keys(baseline).length} files.`,
  );
  const problems = baselineProblems(counts, baseline, previous);
  for (const [file, count] of copySuppressions) {
    if (count <= countCopySuppressions(previousFile(file) ?? "")) continue;
    problems.push(
      `${file}: Suppressing untranslated-copy lint hides strings from the catalogs. Translate the visible copy rather than disabling the rule.`,
    );
  }
  const copyPath = "scripts/kin-untranslated-copy-baseline.json";
  if (NodeFS.existsSync(NodePath.join(root, copyPath))) {
    const copy = workingCounts(copyPath);
    const previousCopy = previousCounts(copyPath);
    console.log(
      `Untranslated copy baseline: ${size(copy)} violations across ${Object.keys(copy).length} files.`,
    );
    if (previousCopy) problems.push(...risingCounts(copy, previousCopy, "untranslated copy"));
  }
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2));
}
