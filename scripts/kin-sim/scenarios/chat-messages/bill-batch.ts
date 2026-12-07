import { KinPersonId, type KinBillBatchCard } from "@t3tools/contracts";
import type { SimRule, SimScenario } from "../../types.ts";
import { backlogScene, phone, web } from "./fixtures.ts";

export function billBatch(
  name: string,
  title: string,
  scene: Pick<SimScenario, "covers" | "steps" | "settle"> & {
    readonly rules?: ReadonlyArray<SimRule>;
  },
) {
  return backlogScene(name, title, {
    ...scene,
    chat: "finance",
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
  });
}

export default billBatch("bill-batch", "Added bills with one that needs a person’s review", {
  covers: [
    ...web("card", "bill_batch.shown"),
    "web.chat-cards.variant-buttons-review",
    ...phone("card.bill-batch.batch", "card.bill-batch.review"),
  ],
  settle: { text: "The total is covered by a crease." },
});
