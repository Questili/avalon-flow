import { defineRule, type ESTree } from "@oxlint/plugins";

function isAlertProperty(node: ESTree.MemberExpression): boolean {
  if (!node.computed && node.property.type === "Identifier") {
    return node.property.name === "alert";
  }
  return node.computed && node.property.type === "Literal" && node.property.value === "alert";
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow calling React Native Alert.alert directly in mobile chat files; use components/ui/Dialog.",
    },
  },
  create(context) {
    const alertNames = new Set<string>(["Alert"]);

    return {
      ImportDeclaration(node) {
        if (node.source.value !== "react-native") return;
        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            specifier.imported.name === "Alert"
          ) {
            alertNames.add(specifier.local.name);
          }
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression") return;
        if (callee.object.type !== "Identifier") return;
        if (!alertNames.has(callee.object.name)) return;
        if (!isAlertProperty(callee)) return;
        context.report({
          node: callee,
          message:
            "Use Dialog.confirm or Dialog.alert from components/ui/Dialog instead of calling Alert.alert directly.",
        });
      },
    };
  },
});
