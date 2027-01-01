import { defineRule, type ESTree } from "@oxlint/plugins";

const MISSING = new Map([
  ["ListFormat", "Join names with `avalonList` (client-runtime, avalon/avalonList.ts)."],
  ["RelativeTimeFormat", "Write the time with the formatters in contracts' avalonWhen.ts."],
]);
const MISSING_ON_NUMBERS = new Set(["formatToParts", "formatRange", "formatRangeToParts"]);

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
        const { callee } = node;
        // Dates have these on an iPhone, so only a number formatter counts.
        if (
          callee.type === "MemberExpression" &&
          callee.property.type === "Identifier" &&
          MISSING_ON_NUMBERS.has(callee.property.name) &&
          intlName(callee.object) === "NumberFormat"
        )
          context.report({
            node,
            message: `iPhones have no NumberFormat.${callee.property.name}. Use \`format\`, or the amounts in contracts' avalonCurrency.ts.`,
          });
      },
    };
  },
});
