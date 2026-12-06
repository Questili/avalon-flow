import * as Path from "effect/Path";
import ts from "typescript-legacy";

import type { ClientCallSite } from "../types.ts";

const sourceRoots = {
  "apps/web": "web",
  "apps/mobile": "mobile",
  "packages/client-runtime": "shared",
} as const;

const excludedSource =
  /(?:\/(?:node_modules|test|tests|testkit|testing|fixtures|i18n\/translations)\/|\.(?:test|spec|testkit|stories|gen|d)\.tsx?$)/;

type NamedNode = ts.Node & { readonly name: ts.Identifier | ts.StringLiteral };

function isAdapterCall(call: ts.CallExpression) {
  const name = accessName(call.expression) ?? "";
  return (
    /^(?:create|make).*(?:Atom(?:Family)?|Command|Read|Stream|Query|Subscription|Hooks)$/.test(
      name,
    ) || /(?:GuardedRead|guardedRead|useAtomCommand)$/.test(name)
  );
}

function ownerOf(node: ts.Node): NamedNode | undefined {
  let child = node;
  for (let parent = node.parent; parent !== undefined; child = parent, parent = parent.parent) {
    if (ts.isSpreadAssignment(parent)) return undefined;
    if (ts.isPropertyAssignment(parent)) {
      const container = parent.parent.parent;
      if (ts.isCallExpression(container)) {
        if (!isAdapterCall(container)) return undefined;
      } else if (ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name)) {
        return parent as NamedNode;
      }
    }
    if (ts.isShorthandPropertyAssignment(parent)) return parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
      const value = parent.initializer;
      if (
        (value === child && (ts.isIdentifier(child) || ts.isPropertyAccessExpression(child))) ||
        (value &&
          (ts.isArrowFunction(value) ||
            ts.isFunctionExpression(value) ||
            (ts.isCallExpression(value) &&
              (isAdapterCall(value) ||
                (value.expression === node &&
                  /^(?:make|create)/.test(accessName(value.expression) ?? ""))))))
      ) {
        return parent as NamedNode;
      }
    }
    if (
      (ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent)) &&
      parent.name &&
      ts.isIdentifier(parent.name)
    ) {
      return parent as NamedNode;
    }
    if (ts.isBindingElement(parent) && ts.isIdentifier(parent.name)) return parent as NamedNode;
    if (ts.isCallExpression(parent) && parent.arguments.some((argument) => argument === child)) {
      const name = accessName(parent.expression) ?? "";
      if (/^(?:make|create|with).*?(?:Runtime|Layer|Outbox|Client)$/.test(name)) return undefined;
    }
  }
  return undefined;
}

function componentAt(node: ts.Node, file: string) {
  if (!file.endsWith(".tsx")) return undefined;
  for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
    if (ts.isFunctionDeclaration(parent) && parent.name && /^[A-Z]/.test(parent.name.text)) {
      return parent.name.text;
    }
    if (
      ts.isVariableDeclaration(parent) &&
      ts.isIdentifier(parent.name) &&
      /^[A-Z]/.test(parent.name.text) &&
      parent.initializer &&
      (ts.isArrowFunction(parent.initializer) || ts.isFunctionExpression(parent.initializer))
    ) {
      return parent.name.text;
    }
  }
  return undefined;
}

function accessName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node) || ts.isStringLiteral(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)) {
    return node.argumentExpression.text;
  }
  return undefined;
}

function isRpcArgument(node: ts.Expression) {
  const parent = node.parent;
  if (ts.isPropertyAssignment(parent) && parent.initializer === node) {
    return parent.name.getText() === "tag";
  }
  if (
    ts.isElementAccessExpression(parent) &&
    parent.argumentExpression === node &&
    ts.isCallExpression(parent.parent) &&
    parent.parent.expression === parent
  ) {
    return true;
  }
  if (!ts.isCallExpression(parent) || !parent.arguments.some((argument) => argument === node)) {
    return false;
  }
  const callee = accessName(parent.expression) ?? "";
  return /(?:request|subscribe|runStream|rpc|command|read|watch|call|stream)/i.test(callee);
}

function isReference(node: ts.Identifier | ts.StringLiteral) {
  const parent = node.parent;
  if (ts.isShorthandPropertyAssignment(parent) || ts.isBindingElement(parent)) return true;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    const access = parent.parent;
    return !(
      ts.isPropertyAccessExpression(access) &&
      access.expression === parent &&
      /^permission(?:State)?Atom$/.test(access.name.text)
    );
  }
  if (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) return true;
  if (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent)) return true;
  if (ts.isStringLiteral(node)) return false;
  if (
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isTypeNode(parent) ||
    ts.isQualifiedName(parent)
  ) {
    return false;
  }
  return !("name" in parent && parent.name === node);
}

function isReferenceUse(node: ts.Node) {
  let expression =
    (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
    (ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node)
      ? node.parent
      : node;
  while (
    ts.isPropertyAccessExpression(expression.parent) &&
    expression.parent.expression === expression &&
    /^(?:run|refresh|invalidate|family|atom|read|query|execute)$/.test(expression.parent.name.text)
  ) {
    expression = expression.parent;
  }
  const parent = expression.parent;
  return (
    ts.isCallExpression(parent) ||
    ts.isJsxExpression(parent) ||
    ts.isJsxOpeningElement(parent) ||
    ts.isJsxSelfClosingElement(parent)
  );
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function scanClientSites(
  path: Pick<Path.Path, "join" | "relative" | "sep">,
  root: string,
  methods: ReadonlySet<string>,
) {
  const sources = new Map<string, ClientCallSite["surface"]>();
  for (const [directory, surface] of Object.entries(sourceRoots)) {
    const dir = path.join(root, directory, "src");
    for (const file of ts.sys.readDirectory(dir, [".ts", ".tsx"], ["**/node_modules/**"])) {
      if (!excludedSource.test(path.relative(root, file))) sources.set(file, surface);
    }
  }
  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(root, "apps/web/tsconfig.json"),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  const program = ts.createProgram([...sources.keys()], { ...config?.options, noEmit: true });
  const checker = program.getTypeChecker();

  const declarations = (node: ts.Node): ReadonlyArray<ts.Declaration> => {
    const parent = node.parent;
    if (ts.isBindingElement(parent) && ts.isObjectBindingPattern(parent.parent)) {
      const binding = parent.parent.parent;
      if (ts.isVariableDeclaration(binding) && binding.initializer) {
        const name = (parent.propertyName ?? parent.name).getText();
        const property = checker.getTypeAtLocation(binding.initializer).getProperty(name);
        return property?.declarations ?? [];
      }
    }
    if (ts.isShorthandPropertyAssignment(parent)) {
      return checker.getShorthandAssignmentValueSymbol(parent)?.declarations ?? [];
    }
    const symbol = checker.getSymbolAtLocation(node);
    if (!symbol) return [];
    return (
      (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol)
        .declarations ?? []
    );
  };

  const candidateReferences = new Map<string, Array<ts.Identifier | ts.StringLiteral>>();
  const directSites = new Map<string, Array<ts.Expression>>();
  for (const [file] of sources) {
    const source = program.getSourceFile(file);
    if (!source) throw new Error(`TypeScript did not load ${file}`);
    const visit = (node: ts.Node) => {
      if ((ts.isIdentifier(node) || ts.isStringLiteral(node)) && isReference(node)) {
        const key = node.text;
        const entries = candidateReferences.get(key);
        if (entries) entries.push(node);
        else candidateReferences.set(key, [node]);
      }
      const methodLiteral = ts.isStringLiteral(node) && methods.has(node.text);
      const methodConstant =
        (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
        ts.isIdentifier(node.expression) &&
        /(?:^|_)METHODS$/.test(node.expression.text);
      if ((methodLiteral || methodConstant) && isRpcArgument(node)) {
        const type = checker.getTypeAtLocation(node);
        if (type.isStringLiteral() && methods.has(type.value)) {
          const entries = directSites.get(type.value);
          if (entries) entries.push(node);
          else directSites.set(type.value, [node]);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  const indexedNames = new Set<string>();
  const referencesByDeclaration = new Map<ts.Node, Array<ts.Node>>();
  const references = (declaration: NamedNode) => {
    const name = declaration.name.text;
    if (!indexedNames.has(name)) {
      indexedNames.add(name);
      for (const reference of candidateReferences.get(name) ?? []) {
        for (const target of declarations(reference)) {
          const entries = referencesByDeclaration.get(target);
          if (entries) entries.push(reference);
          else referencesByDeclaration.set(target, [reference]);
        }
      }
    }
    return referencesByDeclaration.get(declaration) ?? [];
  };

  // The outbox sends through an injected callback. Its public deliver function
  // connects the chat composers to that callback.
  const sendBridges = [
    "apps/web/src/kin/kinOutbox.ts",
    "apps/mobile/src/features/chats/state/kinOutboxDelivery.ts",
  ].flatMap((file) => {
    const source = program.getSourceFile(path.join(root, file));
    return (source?.statements ?? []).flatMap((statement) =>
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap((declaration) =>
            ts.isIdentifier(declaration.name) && declaration.name.text === "deliverKinOutbox"
              ? [declaration as NamedNode]
              : [],
          )
        : [],
    );
  });

  return Object.fromEntries(
    [...directSites.entries()]
      .sort(([a], [b]) => compare(a, b))
      .map(([method, origins]) => {
        const sites = new Map<string, ClientCallSite>();
        const visited = new Set<ts.Node>();
        const pending: Array<ts.Node> = [
          ...origins,
          ...(method === "kin.messages.send" ? sendBridges.flatMap(references) : []),
        ];
        const direct = new Set<ts.Node>(origins);
        for (const location of pending) {
          if (visited.has(location)) continue;
          visited.add(location);
          const source = location.getSourceFile();
          const surface = sources.get(source.fileName);
          if (!surface) continue;
          const file = path.relative(root, source.fileName).split(path.sep).join("/");
          const component = surface === "shared" ? undefined : componentAt(location, file);
          const line = source.getLineAndCharacterOfPosition(location.getStart(source)).line + 1;
          if (direct.has(location) || isReferenceUse(location)) {
            sites.set(`${file}:${line}`, {
              surface,
              file,
              line,
              ...(component ? { component } : {}),
            });
          }
          const owner = component ? undefined : ownerOf(location);
          if (owner) pending.push(...references(owner));
        }
        return [
          method,
          [...sites.values()].sort((a, b) => compare(a.file, b.file) || a.line - b.line),
        ];
      }),
  );
}
