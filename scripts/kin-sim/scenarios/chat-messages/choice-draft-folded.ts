import { choiceScene } from "./choice-fixtures.ts";
import { web } from "./fixtures.ts";

const draft = [
  "### The Ambermill book of paper",
  "A small catalogue for a studio that makes books to keep.",
  "",
  "- North workshop: fold and bind",
  "- Main studio: paper and finish",
  "- Front desk: collect signed proofs",
  "",
  "### Next steps",
  "Keep one control copy on the studio shelf.",
  "",
  "- Check the ink against the approved swatch.",
  "- Mark the back corner with a batch number.",
  "- Leave the vellum sheet untrimmed.",
  "- Confirm the shelf space before Friday.",
].join("\n");

export default choiceScene(
  "choice-draft-folded",
  "A long proposal folded inside its approval card",
  {
    covers: [...web("card", "choice.draft-preview-folded"), "web.chat-cards.variant-draft-folds"],
    state: {
      question: "Do you approve this catalogue draft?",
      options: [
        { optionId: "approve", label: "Approve draft" },
        { optionId: "changes", label: "Ask for changes" },
      ],
      draft,
      detail: `Print proposal\n\n${draft}`,
    },
    settle: { text: "Show all" },
  },
);
