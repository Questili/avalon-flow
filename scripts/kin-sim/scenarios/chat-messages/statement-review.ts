import { web } from "./fixtures.ts";
import { statementScene } from "./statement-fixtures.ts";

export default statementScene(
  "statement-review",
  "Statement with a matched credit and a suggested expense",
  "review",
  {
    covers: [
      ...web("card", "statement_review.shown", "statement_review.review"),
      "web.statement-cards.variant-section-id-matched",
    ],
    settle: { text: "Transfer from Lumen Grove" },
  },
);
