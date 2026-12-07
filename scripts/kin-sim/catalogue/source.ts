import * as Path from "effect/Path";
import ts from "typescript-legacy";

type Visible = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
export type Predicate = { readonly condition: ts.Expression; readonly positive: boolean };

export const textOf = (node: ts.Node) => node.getText().replace(/\s+/g, " ").trim();
const lineOf = (node: ts.Node) =>
  node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;

const jsx = (n: ts.Node): n is Visible =>
  ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n);
export const tag = (n: Visible) => textOf(n.tagName);
export const prop = (n: Visible, name: string) =>
  n.attributes.properties.find(
    (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && textOf(p.name) === name,
  );
const hidden = (n: Visible) => {
  const attr = prop(n, "hidden");
  const className = prop(n, "className")?.initializer;
  return (
    (attr !== undefined && attr.initializer?.getText() !== "{false}") ||
    (className !== undefined &&
      ts.isStringLiteral(className) &&
      /(?:^|\s)sr-only(?:\s|$)/.test(className.text))
  );
};
const decorative = /^(?:[\w.]*Icon|(?:Chevron|Arrow)\w*|svg|path|circle|span|div)$/;
const semantic =
  /(?:Empty|Loading|Skeleton|Spinner|Notice|Alert|Error|Banner|Badge|Popup|Tooltip|Dialog|Sheet|Menu|Popover)/;
export const visible = (n: Visible) =>
  !hidden(n) &&
  !/Tooltip/.test(tag(n)) &&
  !/^(?:Navigate|ComposerAttachInput)$/.test(tag(n)) &&
  !(() => {
    for (let p = n.parent; p && !ts.isFunctionLike(p); p = p.parent)
      if (ts.isJsxElement(p) && hidden(p.openingElement)) return true;
    return false;
  })() &&
  (!decorative.test(tag(n)) ||
    ["role", "aria-label", "title"].some((key) => prop(n, key) !== undefined) ||
    (ts.isJsxElement(n.parent) &&
      n.parent.children.some((child) => ts.isJsxText(child) && child.text.trim() !== "")));

const stable = (n: ts.Node): string =>
  ts.isFunctionDeclaration(n) && n.name ? n.name.text : `line ${lineOf(n)}`;

export function enclosingComponent(node: ts.Node | undefined) {
  for (let parent = node?.parent; parent; parent = parent.parent)
    if (ts.isFunctionDeclaration(parent) && parent.name) return parent.name.text;
}
export function predicates(node: ts.Node): Predicate[] {
  const out: Predicate[] = [];
  for (let child = node, p = node.parent; p; child = p, p = p.parent) {
    if (ts.isConditionalExpression(p) && child !== p.condition)
      out.push({ condition: p.condition, positive: child === p.whenTrue });
    if (ts.isIfStatement(p) && child !== p.expression)
      out.push({ condition: p.expression, positive: child === p.thenStatement });
    if (
      ts.isBinaryExpression(p) &&
      p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      child === p.right
    )
      out.push({ condition: p.left, positive: true });
    // Earlier terminating guards apply even though they are siblings, not ancestors.
    if (ts.isBlock(p) && ts.isStatement(child)) {
      const index = p.statements.indexOf(child);
      for (const statement of p.statements.slice(0, index).reverse()) {
        if (
          ts.isIfStatement(statement) &&
          !statement.elseStatement &&
          (ts.isReturnStatement(statement.thenStatement) ||
            (ts.isBlock(statement.thenStatement) &&
              statement.thenStatement.statements.some(ts.isReturnStatement)))
        )
          out.push({ condition: statement.expression, positive: false });
      }
    }
  }
  return out;
}

export function branchInputs(node: ts.Node) {
  return predicates(node).map(({ condition, positive }) =>
    positive ? textOf(condition) : `not (${textOf(condition)})`,
  );
}

function scope(node: ts.Node) {
  for (let p = node.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return p;
  return node.getSourceFile();
}

function statement(node: ts.Node): ts.Node {
  for (let p = node; p.parent; p = p.parent) if (ts.isStatement(p)) return p;
  return node;
}

function hasAncestor(node: ts.Node, ancestor: ts.Node) {
  return node.pos >= ancestor.pos && node.end <= ancestor.end;
}

export function selectedSource(path: string, content: string) {
  const tree = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
  const nodes = new Map<number, ts.Node[]>();
  const declarations = new Map<string, Array<{ value: ts.Node; owner: ts.Node }>>();
  const branches = new Map<number, ts.Node[]>();
  const add = <K, A>(map: Map<K, A[]>, key: K, node: A) => {
    const items = map.get(key);
    if (items === undefined) map.set(key, [node]);
    else items.push(node);
  };
  function walk(n: ts.Node) {
    add(nodes, lineOf(n), n);
    if (ts.isIfStatement(n) || ts.isConditionalExpression(n))
      add(branches, lineOf(n), ts.isIfStatement(n) ? n.thenStatement : n.whenTrue);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
      add(branches, lineOf(n), n.right);
    if (
      (ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n)) &&
      n.name &&
      ts.isIdentifier(n.name)
    ) {
      const value = ts.isFunctionDeclaration(n) ? n : n.initializer;
      if (value !== undefined) add(declarations, n.name.text, { value, owner: scope(n) });
    }
    if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer)
      for (const binding of n.name.elements)
        if (ts.isIdentifier(binding.name))
          add(declarations, binding.name.text, { value: n.initializer, owner: scope(n) });
    ts.forEachChild(n, walk);
  }
  walk(tree);
  const at = (line: number) => nodes.get(line) ?? [];
  function descendants(node: ts.Node): Visible[] {
    const found: Visible[] = [];
    function visit(n: ts.Node) {
      if (jsx(n)) {
        if (visible(n)) found.push(n);
        if (hidden(n)) return;
      }
      // An event handler/mapping callback doesn't render along with its parent expression.
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
    }
    visit(node);
    return found;
  }
  const findFailure = (line: number) =>
    [0, -1, -2, 1, 2, -3, 3]
      .flatMap((delta) => at(line + delta))
      .find(
        (n): n is Visible =>
          jsx(n) &&
          /^(KinLoadFailed(?:Row)?)$/.test(tag(n)) &&
          (lineOf(n) === line ||
            (line >= lineOf(n) && line <= tree.getLineAndCharacterOfPosition(n.end).line + 1) ||
            Math.abs(line - lineOf(n)) <= 2),
      );

  function rendered(line: number, origin: string): Visible | ts.CallExpression | undefined {
    if (origin === "failed") return findFailure(line);
    if (origin === "toast")
      return at(line).find(
        (n): n is ts.CallExpression =>
          ts.isCallExpression(n) &&
          /(?:toastManager\.(?:add|promise)|anchoredToastManager\.add|kinUndoToast|showUndoToast)$/.test(
            textOf(n.expression),
          ),
      );
    if (origin === "pending")
      return (
        at(line)
          .filter(jsx)
          .find((n) => prop(n, "disabled") !== undefined) ??
        at(line).flatMap((n) =>
          ts.isJsxAttribute(n) && textOf(n.name) === "disabled" && jsx(n.parent.parent)
            ? [n.parent.parent]
            : [],
        )[0]
      );
    const byOrigin: Record<string, RegExp> = {
      empty: /^(?:Empty|EmptyState)$/,
      loading: /(?:Skeleton|Spinner|Loader)/,
      alert: /^Alert$/,
      notice: /^KinWorkNotice$/,
      dialog: /DialogPopup$/,
      sheet: /SheetPopup$/,
      menu: /Menu(?:Sub)?Popup$/,
      popover: /(?:Popover|Combobox|Autocomplete|Select|PreviewCard)Popup$/,
      badge: /^Badge$/,
    };
    const matcher = byOrigin[origin];
    if (matcher)
      return at(line)
        .filter(jsx)
        .find((n) => visible(n) && matcher.test(tag(n)));
    if (
      origin === "older" ||
      origin === "early-return" ||
      origin === "conditional" ||
      origin === "failure-branch"
    ) {
      return (
        (branches.get(line) ?? []).flatMap(descendants).find((n) => semantic.test(tag(n))) ??
        (branches.get(line) ?? []).flatMap(descendants)[0]
      );
    }
    return undefined;
  }
  return {
    tree,
    at,
    rendered,
    findFailure,
    declaration(name: string, from: ts.Node) {
      return declarations
        .get(name)
        ?.filter(
          (d) =>
            d.value !== from && d.value.getStart() < from.getStart() && hasAncestor(from, d.owner),
        )
        .at(-1)?.value;
    },
    named(name: string) {
      return declarations.get(name)?.find((d) => d.owner === tree)?.value;
    },
  };
}

export type SelectedSource = ReturnType<typeof selectedSource>;

export function busyFlag(node: Visible) {
  const disabled = prop(node, "disabled")?.initializer;
  if (disabled === undefined || !ts.isJsxExpression(disabled) || disabled.expression === undefined)
    return;
  const parts: string[] = [];
  const walk = (n: ts.Expression) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      walk(n.left);
      walk(n.right);
    } else if (
      /^(?:[\w]+\.)*(?:is)?\w*(?:busy|saving|pending|sending|submitting|working)\w*(?: !== null)?$/i.test(
        textOf(n),
      )
    )
      parts.push(textOf(n));
  };
  walk(disabled.expression);
  if (parts.length !== 1) return;
  let owner = scope(node);
  for (let current = node.parent; current; current = current.parent)
    if (ts.isFunctionDeclaration(current) && current.name && /^[A-Z]/.test(current.name.text)) {
      owner = current;
      break;
    }
  return { flag: parts[0]!, group: stable(owner) + ":" + lineOf(owner) };
}

export function copyFor(node: Visible) {
  for (const key of ["title", "what", "label", "aria-label", "message", "description"]) {
    const attr = prop(node, key)?.initializer;
    if (attr && ts.isStringLiteral(attr)) return attr.text;
    if (attr && ts.isJsxExpression(attr) && attr.expression) {
      if (ts.isStringLiteral(attr.expression)) return attr.expression.text;
      if (
        ts.isTaggedTemplateExpression(attr.expression) &&
        ts.isNoSubstitutionTemplateLiteral(attr.expression.template)
      )
        return attr.expression.template.text;
    }
  }
  if (ts.isJsxElement(node.parent)) {
    const children = node.parent.children
      .filter(ts.isJsxText)
      .map((child) => child.text.trim())
      .filter(Boolean);
    if (children.length) return children.join(" ");
    const translated = node.parent.children.find(
      (child) => ts.isJsxElement(child) && child.openingElement.tagName.getText() === "T",
    );
    if (translated && ts.isJsxElement(translated)) {
      const words = translated.children
        .filter(ts.isJsxText)
        .map((child) => child.text.trim())
        .filter(Boolean);
      if (words.length) return words.join(" ");
    }
  }
  return undefined;
}

export function sourceLocation(node: ts.Node) {
  return `${node.getSourceFile().fileName}:${lineOf(node)}`;
}

export function sourceReader(
  path: Pick<Path.Path, "join" | "dirname" | "normalize">,
  read: (file: string) => string | undefined,
) {
  const cache = new Map<string, SelectedSource | undefined>();
  function source(file: string) {
    if (!cache.has(file)) {
      const body = read(file);
      cache.set(file, body === undefined ? undefined : selectedSource(file, body));
    }
    return cache.get(file);
  }
  function dependency(file: string, spec: string) {
    const base = spec.startsWith(".")
      ? path.normalize(path.join(path.dirname(file), spec))
      : spec.startsWith("@t3tools/client-runtime/")
        ? "packages/client-runtime/src/" + spec.slice("@t3tools/client-runtime/".length)
        : undefined;
    if (base === undefined) return;
    for (const candidate of [base, base + ".ts", base + ".tsx", base + "/index.ts"])
      if (source(candidate)) return source(candidate);
  }
  return { source, dependency };
}

export type SourceReader = ReturnType<typeof sourceReader>;

export function localTargets(node: ts.Node) {
  const result = new Set<ts.Node>();
  if (jsx(node)) {
    const suppliedCause = prop(node, "cause")?.initializer;
    if (suppliedCause) return [suppliedCause];
    for (const key of ["disabled", "open"])
      if (prop(node, key)?.initializer) result.add(prop(node, key)!.initializer!);
  } else result.add(node);
  const [closest] = predicates(node);
  if (closest) result.add(closest.condition);
  return [...result];
}

export const isDirectlyRendered = (node: ts.Node) =>
  jsx(node) ||
  ts.isReturnStatement(statement(node)) ||
  (ts.isJsxExpression(node.parent) && !ts.isJsxAttribute(node.parent.parent));
