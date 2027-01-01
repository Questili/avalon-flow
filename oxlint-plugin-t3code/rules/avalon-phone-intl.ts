import { defineRule, type ESTree, type Scope, type SourceCode } from "@oxlint/plugins";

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

const variableOf = (sourceCode: SourceCode, node: ESTree.Node, name: string) => {
  let scope: Scope | null = sourceCode.getScope(node);
  while (scope !== null) {
    const found = scope.set.get(name);
    if (found !== undefined) return found;
    scope = scope.upper;
  }
  return undefined;
};

/** What the code shows a formatter to be; null where it doesn't say, as for one read from a cache. */
type Shown = "date" | "other" | null;

/** One variable's several values: anything but a date among them decides, then a date. */
const oneOf = (shown: ReadonlyArray<Shown>): Shown =>
  shown.includes("other") ? "other" : shown.includes("date") ? "date" : null;
/** Either of two values: a date only when both are. */
const bothOf = (one: Shown, other: Shown): Shown => (one === other ? one : "other");

const shownAs = (
  sourceCode: SourceCode,
  node: ESTree.Node,
  seen: ReadonlySet<unknown> = new Set(),
): Shown => {
  const shown = (next: ESTree.Node) => shownAs(sourceCode, next, seen);
  const typed = (type: ESTree.TSType): Shown => {
    const text = sourceCode.getText(type);
    return DATE_TYPE.test(text) ? "date" : text.includes("Intl.") ? "other" : null;
  };
  switch (node.type) {
    case "NewExpression":
    case "CallExpression": {
      const name = intlName(node);
      if (name !== undefined) return name === "DateTimeFormat" ? "date" : "other";
      return node.callee.type === "Identifier" && node.callee.name === DATE_MAKER ? "date" : null;
    }
    case "ChainExpression":
    case "ParenthesizedExpression":
    case "TSNonNullExpression":
      return shown(node.expression);
    case "TSAsExpression":
      return typed(node.typeAnnotation);
    case "LogicalExpression":
      return bothOf(shown(node.left), shown(node.right));
    case "ConditionalExpression":
      return bothOf(shown(node.consequent), shown(node.alternate));
    case "AssignmentExpression":
      return shown(node.right);
    case "Identifier": {
      const variable = variableOf(sourceCode, node, node.name);
      if (variable === undefined || seen.has(variable)) return null;
      const within = new Set([...seen, variable]);
      const declared = variable.identifiers.flatMap((one) =>
        one.typeAnnotation == null ? [] : [typed(one.typeAnnotation.typeAnnotation)],
      );
      // `let format = kept.get(key)` is a date's once one is put in it, and only dates are.
      const written = variable.references.flatMap(({ writeExpr }) =>
        writeExpr == null ? [] : [shownAs(sourceCode, writeExpr, within)],
      );
      return oneOf(declared) ?? oneOf(written);
    }
    default:
      return null;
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
          shownAs(context.sourceCode, node.callee.object) !== "date"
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
