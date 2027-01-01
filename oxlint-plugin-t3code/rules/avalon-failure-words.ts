import { defineRule, type ESTree } from "@oxlint/plugins";

// "Check your internet connection", "check the connection", "computer didn't answer", "Try again" and "try again in a moment".
const WORDS =
  /\bcheck (?:your|the) (?:internet )?connection\b|\bcomputer (?:didn.t|isn.t) answer(?:ing)?\b|\btry again\b/i;
// Standalone "Retry" copy literals; screens should import AVALON_RETRY from avalonAnswers.ts.
const STANDALONE_RETRY = /^\s*Retry\s*$/;

const MESSAGE =
  "Avalon Flow screens say what failed through `avalonFailure` in client-runtime's avalon/avalonAnswers.ts: a refusal is said plainly, something gone is the empty or handled state, and only a request that got no answer says which side it was (this device's internet or Avalon Flow's computer) and offers Try again. Use `avalonFailure(cause, what)` and its `retry`, or `AVALON_RETRY` / `avalonConnectionHelp` where the failure is known to be the connection.";

// Comments are not copy, so only string, template and JSX text nodes are checked.
export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep Avalon Flow's connection and retry words in the one mapping from a host's answer to text.",
    },
  },
  create(context) {
    const check = (node: ESTree.Node, text: string | null | undefined) => {
      if (text !== null && text !== undefined && (WORDS.test(text) || STANDALONE_RETRY.test(text)))
        context.report({ node, message: MESSAGE });
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked);
      },
      JSXText(node) {
        check(node, node.value);
      },
    };
  },
});
