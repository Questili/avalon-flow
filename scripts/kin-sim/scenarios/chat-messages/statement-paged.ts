import { KinDay, type KinStatementReviewCard } from "@t3tools/contracts";
import { statementScene } from "./statement-fixtures.ts";

const rows = Array.from(
  { length: 25 },
  (_, index): KinStatementReviewCard["unmatched"][number] => ({
    row: index,
    date: KinDay.make("2026-11-12"),
    text: `Workshop courier reference ${index + 1}`,
    amount: "CAD 21.00",
    direction: "debit",
    category: "Courier",
    suggestion: "expense",
  }),
);
const button = "Show 6 more of 6";

export default statementScene(
  "statement-paged",
  "A long bank statement can show more rows",
  "review",
  {
    covers: ["web.statement-cards.variant-props-count-shown"],
    bank: {
      text: "31 delivery fees need review",
      summary: ["31 transactions · balances add up"],
      matched: [],
      unmatched: rows,
      counts: { matched: 0, choose: 0, unmatched: 31 },
    },
    steps: [
      { do: "tap", target: "Not matched 31" },
      { do: "scroll", target: button },
    ],
    settle: { text: button },
  },
);
