import {
  KinDay,
  type KinStatementPasswordCard,
  type KinStatementReviewCard,
} from "@t3tools/contracts";
import type { SimScenario, SimRule } from "../../types.ts";
import { backlogScene } from "./fixtures.ts";

export const statementName = "Mockup Press account - November.pdf";
export const statementLocked = `${statementName} is password-protected. The password goes to Avalon Flow only.`;

const statement = {
  text: statementLocked,
  statementId: "sim-mockup-press-statement",
  fileName: statementName,
  status: "locked",
} satisfies KinStatementPasswordCard;

const review = {
  text: "November bank statement reviewed",
  statementId: statement.statementId,
  hash: "sim-mockup-press-review",
  title: "November bank statement",
  summary: ["2 transactions · balances add up"],
  balance: "adds_up",
  matched: [
    {
      row: 0,
      date: KinDay.make("2026-11-08"),
      text: "Transfer from Lumen Grove",
      amount: "CAD 480.00",
      direction: "credit",
      target: { option: 0, kind: "invoice", key: "INV-1", label: "Lumen Grove proof design" },
    },
  ],
  choose: [],
  unmatched: [
    {
      row: 1,
      date: KinDay.make("2026-11-10"),
      text: "Paper Samples Ltd.",
      amount: "CAD 32.00",
      direction: "debit",
      suggestion: "expense",
      category: "Supplies",
    },
  ],
  recorded: 0,
  categories: ["Supplies", "Courier"],
  status: "open",
} satisfies KinStatementReviewCard;

type StatementScene = Pick<SimScenario, "covers" | "steps" | "settle"> & {
  readonly rules?: ReadonlyArray<SimRule>;
  readonly bank?: Partial<KinStatementReviewCard>;
  readonly password?: Partial<KinStatementPasswordCard>;
};

export function statementScene(
  name: string,
  title: string,
  kind: "password" | "review",
  { bank, password, ...scene }: StatementScene,
) {
  return backlogScene(name, title, {
    ...scene,
    chat: "finance",
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: kind === "password" ? "statement_password" : "statement_review",
          state: kind === "password" ? { ...statement, ...password } : { ...review, ...bank },
        },
      },
    ],
  });
}
