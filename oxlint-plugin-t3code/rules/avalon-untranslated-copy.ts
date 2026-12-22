// oxlint-disable effecttsgo/node-builtin-import -- Read lint inputs in the synchronous plugin runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineRule } from "@oxlint/plugins";
import noUntranslatedCopy from "./no-untranslated-copy.ts";

const root = NodePath.resolve(import.meta.dirname, "../..");
const counts: Readonly<Record<string, number>> = JSON.parse(
  NodeFS.readFileSync(
    NodePath.join(root, "scripts/avalon-untranslated-copy-baseline.json"),
    "utf8",
  ),
);
const MESSAGE =
  "This screen shows copy that never reaches the translation catalogs. Wrap JSX in <T>, props in gt`…`, or shared copy in m(msg(…)), then regenerate and translate the catalog entries.";

export default defineRule({
  meta: {
    type: "problem",
    docs: { description: "Do not add untranslated copy to Avalon Flow's client surfaces." },
    schema: [
      {
        type: "object",
        properties: { baseline: { type: "integer", minimum: 0 } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const file = NodePath.relative(root, context.filename).split(NodePath.sep).join("/");
    const option = context.options[0] as { readonly baseline?: number } | undefined;
    const allowed = option?.baseline ?? counts[file] ?? 0;
    const hits: Array<Parameters<typeof context.report>[0]> = [];
    const capture = Object.create(context, {
      report: { value: (diagnostic: (typeof hits)[number]) => hits.push(diagnostic) },
    }) as typeof context;
    const createVisitor = noUntranslatedCopy.create;
    if (!createVisitor)
      throw new Error("The upstream copy rule no longer supplies a visitor factory.");
    const visitor = createVisitor(capture);
    return {
      ...visitor,
      "Program:exit"(node) {
        for (const diagnostic of hits.slice(allowed)) {
          context.report({ ...diagnostic, message: MESSAGE });
        }
        if (hits.length < allowed) {
          context.report({
            node,
            message: `Untranslated copy baseline for ${file} is ${allowed}, but only ${hits.length} violations remain. Lower or remove its entry in scripts/avalon-untranslated-copy-baseline.json.`,
          });
        }
      },
    };
  },
});
