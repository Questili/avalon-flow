// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Synchronous source and Git checks in a standalone CLI.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import ts from "typescript-legacy";

const root = NodePath.resolve(import.meta.dirname, "..");
const baselinePath = "scripts/kin-silent-failures-baseline.json";
const candidates =
  /\b(?:ignore|ignoreCause|orElseSucceed)\b|\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*\}/;
const ignoreMethod = /^(?:ignore|ignoreCause)$/;
const silentMethod = /^(?:ignore|ignoreCause|orElseSucceed)$/;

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
  const imports = new Map<string, string>();

  for (const node of ast.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const module = node.moduleSpecifier.text;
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

  const importedEffectMethod = (node: ts.Expression) => {
    const id = name(unwrap(node));
    return id ? imports.get(id)?.match(/^effect\/Effect\/(.+)$/)?.[1] : undefined;
  };

  const effectMethod = (node: ts.Expression) => {
    const access = member(node);
    if (access && namespace(access.object, "Effect")) return access.key;
    return importedEffectMethod(node);
  };

  const hasTruthyLogOption = (node: ts.Expression): boolean => {
    const value = unwrap(node);
    if (!ts.isObjectLiteralExpression(value)) return false;
    return value.properties.some((property) => {
      if (!ts.isPropertyAssignment(property) || name(property.name) !== "log") return false;
      const init = unwrap(property.initializer);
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
      if (method && silentMethod.test(method)) {
        const logged = ignoreMethod.test(method) && node.arguments.some(hasTruthyLogOption);
        if (!logged) report(node);
      }
    } else if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      !isCallee(node) &&
      !ts.isTypeQueryNode(node.parent)
    ) {
      const access = member(node);
      if (access && silentMethod.test(access.key) && namespace(access.object, "Effect")) {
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
      const imported = importedEffectMethod(node);
      if (imported && silentMethod.test(imported)) {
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
  const problems = previous ? risingCounts(baseline, previous, "silent-failures") : [];
  for (const [file, found] of Object.entries(current)) {
    const allowed = baseline[file] ?? 0;
    if (found > allowed) {
      problems.push(`${file}: ${found} violations, ${allowed} baseline. ${silentFailuresMessage}`);
    }
  }
  return problems;
}

function run(base: string | undefined) {
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }).trim();

  const files = git(
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    "apps/server/src/kin",
  ).split("\0");
  const counts: Counts = {};
  for (const file of [...new Set(files)].sort()) {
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

  console.log(
    `Silent failures baseline: ${size(baseline)} violations across ${Object.keys(baseline).length} files.`,
  );
  const problems = baselineProblems(counts, baseline, previousCounts(baselinePath));
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  run(process.argv[2]);
}
