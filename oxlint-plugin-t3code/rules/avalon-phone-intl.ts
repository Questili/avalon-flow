import { defineRule, type ESTree } from "@oxlint/plugins";

const MISSING = new Map([
  ["ListFormat", "Join names with `avalonListed` (client-runtime, avalon/avalonList.ts)."],
  ["RelativeTimeFormat", "Write the time with the formatters in contracts' avalonWhen.ts."],
]);
const RANGES = new Set(["formatRange", "formatRangeToParts"]);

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

export default defineRule({
  meta: {
    type: "problem",
    docs: { description: "Code an iPhone runs uses only the `Intl` its engine has." },
    schema: [],
  },
  create(context) {
    const numberFormats = new Set<string>();
    const isNumberFormat = (node: ESTree.Node) =>
      intlName(node) === "NumberFormat" ||
      (node.type === "Identifier" && numberFormats.has(node.name));
    const constructed = (node: ESTree.Node) => {
      const name = intlName(node);
      const instead = name === undefined ? undefined : MISSING.get(name);
      if (instead !== undefined)
        context.report({ node, message: `iPhones have no Intl.${name}. ${instead}` });
    };
    return {
      NewExpression: constructed,
      VariableDeclarator(node) {
        if (node.id.type === "Identifier" && node.init != null && isNumberFormat(node.init))
          numberFormats.add(node.id.name);
      },
      CallExpression(node) {
        constructed(node);
        const { callee } = node;
        if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier") return;
        const method = callee.property.name;
        // A date's `formatToParts` is there on an iPhone; a number's isn't, and no range is.
        if (RANGES.has(method) || (method === "formatToParts" && isNumberFormat(callee.object)))
          context.report({
            node,
            message: `iPhones have no ${method} here. Use \`format\`, or the amounts in contracts' avalonCurrency.ts and the days in avalonWhen.ts.`,
          });
      },
    };
  },
});
