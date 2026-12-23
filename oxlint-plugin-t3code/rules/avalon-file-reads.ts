import { defineRule, type ESTree } from "@oxlint/plugins";

// A query naming the table of Files' items or of their stored bytes.
const TABLES = /\bavalon_file(?:s|_copies)\b/;

const MESSAGE =
  "Who may list, open, download, version, move, overwrite or be shown a file is decided in one place: `fileOpen` in apps/server/src/avalon/work/teamView.ts, asked through `visible` in avalon/files/visibility.ts (and `docFileServed` for the asset route). Read Files' items through AvalonFiles, not `avalon_files` or `avalon_file_copies` directly.";

const isSqlTag = (node: ESTree.TaggedTemplateExpression) =>
  (node.tag.type === "Identifier" && node.tag.name === "sql") ||
  (node.tag.type === "MemberExpression" &&
    node.tag.property.type === "Identifier" &&
    node.tag.property.name === "sql");

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Avalon Flow reads Files' items and bytes only through the one rule for files.",
    },
  },
  create(context) {
    return {
      TaggedTemplateExpression(node) {
        if (!isSqlTag(node)) return;
        if (node.quasi.quasis.some((part) => TABLES.test(part.value.raw)))
          context.report({ node, message: MESSAGE });
      },
    };
  },
});
