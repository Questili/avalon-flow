import * as Contracts from "@t3tools/contracts";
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

  const declarations = (node: ts.Node): ReadonlyArray<ts.Node> => {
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

  const methodGroups = new Map(
    Object.entries(Contracts).flatMap(([key, value]) =>
      /(?:^|_)METHODS$/.test(key) && typeof value === "object" && value !== null
        ? [[key, value as Readonly<Record<string, unknown>>] as const]
        : [],
    ),
  );
  const methodAt = (node: ts.Node) => {
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const key = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : ts.isStringLiteral(node.argumentExpression)
          ? node.argumentExpression.text
          : undefined;
      if (key !== undefined && ts.isIdentifier(node.expression)) {
        const group = methodGroups.get(node.expression.text);
        if (group !== undefined && Object.hasOwn(group, key)) {
          const declaration = checker.getSymbolAtLocation(node.expression)?.declarations?.[0];
          if (
            declaration !== undefined &&
            ts.isImportSpecifier(declaration) &&
            ts.isStringLiteral(declaration.parent.parent.parent.moduleSpecifier) &&
            declaration.parent.parent.parent.moduleSpecifier.text === "@t3tools/contracts"
          ) {
            const exported = group[key];
            if (typeof exported === "string") return exported;
          }
        }
      }
    }
    const type = checker.getTypeAtLocation(node);
    return type.isStringLiteral() ? type.value : undefined;
  };

  const candidateReferences = new Map<string, Array<ts.Identifier | ts.StringLiteral>>();
  const importers = new Map<ts.SourceFile, Set<ts.SourceFile>>();
  const addImport = (source: ts.SourceFile, specifier: ts.Expression | undefined) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    for (const target of checker.getSymbolAtLocation(specifier)?.declarations ?? []) {
      if (!ts.isSourceFile(target) || !sources.has(target.fileName)) continue;
      const list = importers.get(target) ?? new Set();
      list.add(source);
      importers.set(target, list);
    }
  };
  const directSites = new Map<string, Array<ts.Expression>>();
  for (const [file] of sources) {
    const source = program.getSourceFile(file);
    if (!source) throw new Error(`TypeScript did not load ${file}`);
    const aliases = new Map<string, string>();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
      for (const specifier of bindings.elements) {
        const symbol = checker.getSymbolAtLocation(specifier.name);
        if (symbol === undefined || !(symbol.flags & ts.SymbolFlags.Alias)) continue;
        const target = checker.getAliasedSymbol(symbol).name;
        if (target !== specifier.name.text) aliases.set(specifier.name.text, target);
      }
    }
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        addImport(source, node.moduleSpecifier);
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require"))
      )
        addImport(source, node.arguments[0]);
      if (
        (ts.isIdentifier(node) || ts.isStringLiteral(node)) &&
        isReference(node) &&
        (isReferenceUse(node) || ownerOf(node) !== undefined)
      ) {
        const alias = aliases.get(node.text);
        for (const key of alias === undefined ? [node.text] : [node.text, alias]) {
          const entries = candidateReferences.get(key);
          if (entries) entries.push(node);
          else candidateReferences.set(key, [node]);
        }
      }
      const methodLiteral = ts.isStringLiteral(node) && methods.has(node.text);
      const methodConstant =
        (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
        ts.isIdentifier(node.expression) &&
        /(?:^|_)METHODS$/.test(node.expression.text);
      if ((methodLiteral || methodConstant) && isRpcArgument(node)) {
        const method = methodAt(node);
        if (method !== undefined && methods.has(method)) {
          const entries = directSites.get(method);
          if (entries) entries.push(node);
          else directSites.set(method, [node]);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  // A symbol can only reach its own module or a consumer of that module. Filter
  // unrelated same-name members before asking TypeScript to instantiate their types.
  const consumers = new Map<ts.SourceFile, Set<ts.SourceFile>>();
  const reachable = (source: ts.SourceFile) => {
    const cached = consumers.get(source);
    if (cached !== undefined) return cached;
    const found = new Set([source]);
    for (const file of found) {
      for (const importer of importers.get(file) ?? []) found.add(importer);
    }
    consumers.set(source, found);
    return found;
  };
  const resolved = new WeakMap<ts.Node, ReadonlyArray<ts.Node>>();
  const referencesByDeclaration = new WeakMap<ts.Node, ReadonlyArray<ts.Node>>();
  const references = (declaration: NamedNode) => {
    const previous = referencesByDeclaration.get(declaration);
    if (previous !== undefined) return previous;
    const files = reachable(declaration.getSourceFile());
    const refs = (candidateReferences.get(declaration.name.text) ?? []).filter((reference) => {
      if (!files.has(reference.getSourceFile())) return false;
      let targets = resolved.get(reference);
      if (targets === undefined) {
        targets = declarations(reference);
        resolved.set(reference, targets);
      }
      return targets.includes(declaration);
    });
    referencesByDeclaration.set(declaration, refs);
    return refs;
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

  const cached = new Map<string, ReadonlyArray<ClientCallSite>>();
  const read = (method: string): ReadonlyArray<ClientCallSite> => {
    const previous = cached.get(method);
    if (previous !== undefined) return previous;
    const origins = directSites.get(method);
    if (origins === undefined) return [];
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
    const result = [...sites.values()].sort((a, b) => compare(a.file, b.file) || a.line - b.line);
    cached.set(method, result);
    return result;
  };
  return { methods: [...directSites.keys()].sort(compare), read };
}
