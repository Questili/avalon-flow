import * as Contracts from "@t3tools/contracts";
import ts from "typescript-legacy";
import { localTargets, predicates, prop, textOf, type SourceReader } from "./source.ts";

const rpc = Contracts.WsRpcGroup.requests;
export const cashProjectionMethod = (() => {
  const matches = [...rpc.values()].filter(
    (method) => method.payloadSchema === Contracts.KinOutlookInput,
  );
  if (matches.length !== 1)
    throw new Error("Expected one cash projection read in the RPC contract");
  return matches[0]!._tag;
})();
const groups = new Map(
  Object.entries(Contracts).flatMap(([key, value]) =>
    /METHODS$/.test(key) && typeof value === "object" && value !== null
      ? [[key, value as Readonly<Record<string, unknown>>] as const]
      : [],
  ),
);

const textKey = (n: ts.Node) => (ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : undefined);
const all = (node: ts.Node, take: (node: ts.Node) => void) => {
  take(node);
  ts.forEachChild(node, (child) => all(child, take));
};
const isJsx = (n: ts.Node): n is ts.JsxOpeningElement | ts.JsxSelfClosingElement =>
  ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n);

export function causes(reader: SourceReader) {
  const adapter = reader.source("packages/client-runtime/src/kin/kinClient.ts");
  const clientMembers = new Map<string, ts.Node>();
  if (adapter)
    all(adapter.tree, (n) => {
      if (
        ts.isVariableDeclaration(n) &&
        n.name.getText() === "kinClient" &&
        n.initializer &&
        ts.isObjectLiteralExpression(n.initializer)
      ) {
        for (const property of n.initializer.properties) {
          if (ts.isShorthandPropertyAssignment(property))
            clientMembers.set(property.name.text, property.name);
          if (ts.isPropertyAssignment(property))
            clientMembers.set(property.name.getText(), property.initializer);
        }
      }
    });

  const reads = reader
    .source("packages/client-runtime/src/kin/kinScreenReads.ts")
    ?.named("makeKinScreenReads");
  const readMembers = new Map<string, ts.Node>();
  if (reads && ts.isFunctionDeclaration(reads))
    for (const statement of reads.body?.statements ?? []) {
      if (
        !ts.isReturnStatement(statement) ||
        !statement.expression ||
        !ts.isObjectLiteralExpression(statement.expression)
      )
        continue;
      for (const property of statement.expression.properties)
        if (ts.isShorthandPropertyAssignment(property))
          readMembers.set(property.name.text, property.name);
    }

  function methods(targets: readonly ts.Node[]) {
    const found = new Set<string>();
    const seen = new Set<ts.Node>();
    let truncated = false;
    const note = (value: unknown) => {
      if (typeof value === "string" && rpc.has(value)) found.add(value);
    };

    function visit(n: ts.Node, depth: number) {
      if (seen.has(n)) return;
      if (depth > 24 || seen.size >= 450) {
        truncated = true;
        return;
      }
      seen.add(n);
      const file = n.getSourceFile();
      const source = reader.source(file.fileName);
      if (ts.isStringLiteral(n)) {
        const p = n.parent;
        if (
          (ts.isPropertyAssignment(p) && p.name.getText() === "tag") ||
          (ts.isCallExpression(p) &&
            /(?:request|run|subscribe|call|rpc)/i.test(p.expression.getText())) ||
          (ts.isElementAccessExpression(p) && ts.isCallExpression(p.parent))
        )
          note(n.text);
        return;
      }
      if (ts.isPropertyAccessExpression(n)) {
        const group = groups.get(n.expression.getText());
        if (group) note(group[n.name.text]);
        const aggregate = /^(?:app\.)?(kinClient|kinReads)$/.exec(n.expression.getText())?.[1];
        if (aggregate) {
          const member = (aggregate === "kinClient" ? clientMembers : readMembers).get(n.name.text);
          if (member) visit(member, depth + 1);
          return;
        }
        visit(n.expression, depth + 1);
        return;
      }
      if (ts.isIdentifier(n)) {
        if (n.text === "kinClient" || n.text === "kinReads") return;
        const decl = source?.declaration(n.text, n);
        if (decl) {
          visit(decl, depth + 1);
          return;
        }
        if (!/^(?:use[A-Z]|kin[A-Z]|makeKin)/.test(n.text)) return;
        for (const statement of file.statements) {
          if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
            continue;
          const bindings = statement.importClause?.namedBindings;
          if (!bindings || !ts.isNamedImports(bindings)) continue;
          const imported = bindings.elements.find((item) => item.name.text === n.text);
          if (!imported) continue;
          const dep = reader.dependency(file.fileName, statement.moduleSpecifier.text);
          const name = (imported.propertyName ?? imported.name).text;
          const target = dep?.named(name);
          if (target) visit(target, depth + 1);
          else if (dep) {
            // Platform hook façades destructure named members from a shared hook factory.
            for (const declaration of dep.tree.statements
              .filter(ts.isVariableStatement)
              .flatMap((s) => [...s.declarationList.declarations])) {
              if (
                !declaration.initializer ||
                !ts.isObjectBindingPattern(declaration.name) ||
                !declaration.name.elements.some((item) => item.name.getText() === name) ||
                !ts.isCallExpression(declaration.initializer)
              )
                continue;
              const factory = declaration.initializer.expression.getText();
              for (const imp of dep.tree.statements.filter(ts.isImportDeclaration)) {
                if (
                  !ts.isStringLiteral(imp.moduleSpecifier) ||
                  !imp.importClause?.getText().includes(factory)
                )
                  continue;
                const origin = reader
                  .dependency(dep.tree.fileName, imp.moduleSpecifier.text)
                  ?.named(factory);
                if (origin)
                  all(origin, (candidate) => {
                    if (ts.isFunctionDeclaration(candidate) && candidate.name?.text === name)
                      visit(candidate, depth + 1);
                  });
              }
            }
          }
          break;
        }
        return;
      }
      if (ts.isFunctionLike(n)) {
        // Follow the value returned by the hook/operation, not unrelated siblings in its body.
        if ("body" in n && n.body && ts.isBlock(n.body)) {
          for (const stmt of n.body.statements)
            if (ts.isReturnStatement(stmt) && stmt.expression) visit(stmt.expression, depth + 1);
        } else if ("body" in n && n.body) visit(n.body, depth + 1);
        return;
      }
      if (ts.isPropertyAssignment(n)) {
        if (textKey(n.name) !== "refresh" && textKey(n.name) !== "retry")
          visit(n.initializer, depth + 1);
        return;
      }
      if (ts.isCallExpression(n)) {
        visit(n.expression, depth + 1);
        for (const arg of n.arguments) if (!ts.isFunctionLike(arg)) visit(arg, depth + 1);
        return;
      }
      ts.forEachChild(n, (child) => visit(child, depth + 1));
    }
    for (const target of targets) visit(target, 0);
    return truncated ? [] : [...found].sort();
  }

  return { methods };
}

type CauseResolver = ReturnType<typeof causes>;

export function explainBranch(node: ts.Node, kind: string, resolver: CauseResolver, flag?: string) {
  const here = predicates(node).filter(
    ({ condition }) =>
      !/^\s*!?(?:KIN_WEB_ONLY|KIN_ONLY|isChatOnlySession\(\))\s*$/.test(textOf(condition)),
  );
  const nearest = here[0];
  const target =
    isJsx(node) && kind === "pending"
      ? [prop(node, "disabled")?.initializer].filter(
          (n): n is NonNullable<typeof n> => n !== undefined,
        )
      : isJsx(node) && ["dialog", "sheet", "menu", "popover"].includes(kind)
        ? [prop(node, "open")?.initializer, nearest?.condition].filter(
            (n): n is NonNullable<typeof n> => n !== undefined,
          )
        : localTargets(node);
  const tags = resolver.methods(target);
  const priorFailureGuard =
    kind === "toast"
      ? here
          .slice(1)
          .find(({ condition }) => /_tag.*Failure|AsyncResult\.isFailure/.test(textOf(condition)))
      : undefined;
  const input =
    flag ??
    (kind === "pending" && isJsx(node)
      ? prop(node, "disabled")?.initializer?.getText()
      : undefined) ??
    (nearest ? (nearest.positive ? "" : "not ") + textOf(nearest.condition) : undefined);
  const opening = ["dialog", "sheet", "menu", "popover"].includes(kind) && input === undefined;
  let catchesFailure = false;
  if (kind === "toast")
    for (let parent = node.parent; parent && !ts.isFunctionLike(parent); parent = parent.parent)
      if (ts.isCatchClause(parent)) {
        catchesFailure = true;
        break;
      }
  const outcome = priorFailureGuard
    ? priorFailureGuard.positive
      ? textOf(priorFailureGuard.condition)
      : `not (${textOf(priorFailureGuard.condition)})`
    : catchesFailure
      ? "the attempted operation throws"
      : undefined;
  const condition = input
    ? `Rendered when ${input}${outcome ? ` and ${outcome}` : ""}.`
    : opening
      ? "Open this overlay from its screen."
      : kind === "toast"
        ? "Run the action that emits this notification."
        : "Render this screen with the control or content shown.";
  return tags.length === 1 ? `${tags.join(" / ")} → ${condition}` : condition;
}
