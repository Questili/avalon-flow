// @effect-diagnostics nodeBuiltinImport:off - Synchronous source and Git checks in standalone CLI scripts.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import ts from "typescript-legacy";

export type Counts = Record<string, number>;

export const countTotal = (counts: Counts) =>
  Object.values(counts).reduce((sum, count) => sum + count, 0);

export function readCounts(file: string, contents: string): Counts {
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
}

export function risingCounts(baseline: Counts, previous: Counts, label: string) {
  return Object.entries(baseline).flatMap(([file, count]) =>
    count > (previous[file] ?? 0)
      ? [
          `${file}: the ${label} baseline can only shrink. Remove the new violation instead of raising the count.`,
        ]
      : [],
  );
}

export function checkBaselineCounts(
  current: Counts,
  baseline: Counts,
  options: { label: string; message: string; previous?: Counts | undefined },
) {
  const problems = options.previous ? risingCounts(baseline, options.previous, options.label) : [];
  for (const [file, found] of Object.entries(current)) {
    const allowed = baseline[file] ?? 0;
    if (found > allowed) {
      problems.push(`${file}: ${found} violations, ${allowed} baseline. ${options.message}`);
    }
  }
  return problems;
}

export function createGitBaselineRunner(root: string) {
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }).trim();

  const listFiles = (...paths: string[]) => {
    const args = ["ls-files", "-z", "--cached", "--others", "--exclude-standard"];
    if (paths.length) args.push("--", ...paths);
    return [...new Set(git(...args).split("\0"))].filter(Boolean).sort();
  };

  const workingCounts = (file: string) =>
    readCounts(file, NodeFS.readFileSync(NodePath.join(root, file), "utf8"));

  const resolveMergeBase = (base: string | undefined) =>
    base ? git("merge-base", base, "HEAD") : undefined;

  const previousFile = (mergeBase: string | undefined, file: string) =>
    mergeBase && git("--literal-pathspecs", "ls-tree", mergeBase, "--", file)
      ? git("show", `${mergeBase}:${file}`)
      : undefined;

  const previousCounts = (mergeBase: string | undefined, file: string) => {
    const contents = previousFile(mergeBase, file);
    return contents === undefined ? undefined : readCounts(file, contents);
  };

  return { git, listFiles, workingCounts, resolveMergeBase, previousFile, previousCounts };
}

export function collectEffectImports(ast: ts.SourceFile) {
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
  return imports;
}

export function unwrapExpression(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node)
    ? unwrapExpression(node.expression)
    : node;
}

export function nodeText(node: ts.Node | undefined) {
  return node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : undefined;
}

export function memberAccess(node: ts.Expression) {
  const item = unwrapExpression(node);
  if (ts.isPropertyAccessExpression(item)) {
    return { object: item.expression, key: item.name.text };
  }
  if (ts.isElementAccessExpression(item) && ts.isStringLiteralLike(item.argumentExpression)) {
    return { object: item.expression, key: item.argumentExpression.text };
  }
}

export function isEffectNamespace(
  imports: ReadonlyMap<string, string>,
  item: ts.Expression,
  expected: string,
) {
  const id = nodeText(item);
  return id !== undefined && (id === expected || imports.get(id) === "effect/" + expected);
}

export function importedEffectMethod(imports: ReadonlyMap<string, string>, node: ts.Expression) {
  const id = nodeText(unwrapExpression(node));
  return id ? imports.get(id)?.match(/^effect\/Effect\/(.+)$/)?.[1] : undefined;
}
