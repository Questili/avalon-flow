import { KinPersonId, type KinBillBatchCard } from "@t3tools/contracts";
import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("bill-batch", "Added bills with one that needs a person’s review", {
  chat: "finance",
  covers: [
    ...web("card", "bill_batch.shown"),
    "web.chat-cards.variant-buttons-review",
    ...phone("card.bill-batch.batch", "card.bill-batch.review"),
  ],
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "bill_batch",
        state: {
          text: "3 bills added",
          batchId: "sim-bill-batch",
          status: "done",
          total: 3,
          done: 3,
          counts: { read: 2, duplicate: 0, unreadable: 1, already: 0 },
          addedBy: KinPersonId.make("kin-default-owner"),
          needs: [{ name: "Mockup press scan.pdf", reason: "The total is covered by a crease." }],
          totals: [{ currency: "CAD", categories: [{ category: "Printing", amount: "64.00" }] }],
          keepable: { count: 2, revision: "0123456789abcdef01234567" },
        } satisfies KinBillBatchCard,
      },
    },
  ],
  settle: { text: "The total is covered by a crease." },
});
