import { KIN_MONEY_IN_CHECK_CARD, type KinMoneyInCheckCard } from "@t3tools/contracts";
import { backlogScene } from "./fixtures.ts";

export default backlogScene("money-check-superseded", "A newer reconciliation quiets this card", {
  chat: "finance",
  covers: ["web.chat-cards.variant-check-superseded"],
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: KIN_MONEY_IN_CHECK_CARD,
        state: {
          from: "2026-11-01",
          through: "2026-11-27",
          checkedOn: "2026-11-28",
          title: "November print-shop receipts",
          counts: { matched: 1, bankOnly: 0, kinOnly: 0, notSeenYet: 0, differs: 0 },
          explained: 0,
          covered: [],
          lines: [
            {
              id: "sim-print-payment",
              group: "matched",
              day: "2026-11-21",
              payments: [],
              text: "CAD 72.00 received 21 Nov matched to the studio print invoice.",
              printed: "Invented bank statement",
            },
          ],
          text: "November print-shop receipts",
          superseded: true,
        } satisfies KinMoneyInCheckCard,
      },
    },
  ],
  settle: { text: "A newer check is below." },
});
