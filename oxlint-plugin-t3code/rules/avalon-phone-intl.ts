import { defineRule, type ESTree, type SourceCode } from "@oxlint/plugins";

const MISSING = new Map([
  ["ListFormat", "Join names with `avalonListed` (client-runtime, avalon/avalonList.ts)."],
  ["RelativeTimeFormat", "Write the time with the formatters in contracts' avalonWhen.ts."],
]);
const RANGES = new Set(["formatRange", "formatRangeToParts"]);
/** Contracts' own maker of date formatters. */
const DATE_MAKER = "avalonWhenFormat";
const DATE_TYPE = /^Intl\.DateTimeFormat(\s*\|\s*(undefined|null))*$/;

/** `X` in `Intl.X`, for a `new` or a call. */
const intlName = (node: ESTree.Node): string | undefined => {
  if (node.type !== "NewExpression" && node.type !== "CallExpression") return undefined;
  const { callee } = node;
  return callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Intl" &&
    callee.property.type === "Identifier"
    ? callee.property.name
    : undefined;
};

/** The method a call names: `x.name()` or `x["name"]()`. */
const methodOf = (callee: ESTree.MemberExpression): string | undefined => {
  const { property } = callee;
  if (!callee.computed) return property.type === "Identifier" ? property.name : undefined;
  return property.type === "Literal" && typeof property.value === "string"
    ? property.value
    : undefined;
};

const variableOf = (sourceCode: SourceCode, node: ESTree.IdentifierReference) => {
  for (let scope = sourceCode.getScope(node); ; scope = scope.upper) {
    const found = scope.set.get(node.name);
    if (found !== undefined || scope.upper === null) return found;
  }
};

/** Whether the code itself shows that `node` is a date's formatter, by how it is made or typed. */
const isDateFormat = (
  sourceCode: SourceCode,
  node: ESTree.Node,
  seen: ReadonlySet<unknown> = new Set(),
): boolean => {
  const shows = (next: ESTree.Node) => isDateFormat(sourceCode, next, seen);
  const typed = (annotation: ESTree.TSTypeAnnotation | null | undefined) =>
    annotation != null && DATE_TYPE.test(sourceCode.getText(annotation.typeAnnotation));
  switch (node.type) {
    case "NewExpression":
      return intlName(node) === "DateTimeFormat";
    case "CallExpression":
      return (
        intlName(node) === "DateTimeFormat" ||
        (node.callee.type === "Identifier" && node.callee.name === DATE_MAKER)
      );
    case "ChainExpression":
    case "ParenthesizedExpression":
    case "TSNonNullExpression":
      return shows(node.expression);
    case "TSAsExpression":
      return DATE_TYPE.test(sourceCode.getText(node.typeAnnotation));
    case "LogicalExpression":
      return shows(node.left) || shows(node.right);
    case "ConditionalExpression":
      return shows(node.consequent) && shows(node.alternate);
    case "AssignmentExpression":
      return shows(node.right);
    case "Identifier": {
      const variable = variableOf(sourceCode, node);
      if (variable === undefined || seen.has(variable)) return false;
      const within = new Set([...seen, variable]);
      return (
        variable.identifiers.some(
          (one) => "typeAnnotation" in one && typed(one.typeAnnotation as ESTree.TSTypeAnnotation),
        ) ||
        // `let format = kept.get(key)` is one once a date's formatter is put in it.
        variable.references.some(
          ({ writeExpr }) =>
            writeExpr != null && isDateFormat(sourceCode, writeExpr as ESTree.Node, within),
        )
      );
    }
    default:
      return false;
  }
};

export default defineRule({
  meta: {
    type: "problem",
    docs: { description: "Code an iPhone runs uses only the `Intl` its engine has." },
    schema: [],
  },
  create(context) {
    const constructed = (node: ESTree.Node) => {
      const name = intlName(node);
      const instead = name === undefined ? undefined : MISSING.get(name);
      if (instead !== undefined)
        context.report({ node, message: `iPhones have no Intl.${name}. ${instead}` });
    };
    return {
      NewExpression: constructed,
      CallExpression(node) {
        constructed(node);
        if (node.callee.type !== "MemberExpression") return;
        const method = methodOf(node.callee);
        if (method === undefined) return;
        if (RANGES.has(method))
          context.report({
            node,
            message: `iPhones have no ${method}. Write both ends with \`format\`, or the days in contracts' avalonWhen.ts.`,
          });
        // A date's `formatToParts` is there on an iPhone; a number's isn't.
        else if (
          method === "formatToParts" &&
          !isDateFormat(context.sourceCode, node.callee.object)
        )
          context.report({
            node,
            message:
              "iPhones have no formatToParts here unless this is a date's. For a number use `format`, or the amounts in contracts' avalonCurrency.ts. For a date, say so: `const format: Intl.DateTimeFormat = …`.",
          });
      },
    };
  },
});
