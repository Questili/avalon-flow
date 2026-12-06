import { sendCard } from "./choice-fixtures.ts";
import { web } from "./fixtures.ts";

export default sendCard("send-mail-details", "A long invoice email with no payment details", {
  covers: web("card", "send.no-bank-warning", "send.body-folds"),
  mail: {
    attachments: [
      {
        name: "Print invoice INV-1.pdf",
        label: "Print proof invoice",
        bytes: 48600,
        bankMissing: true,
      },
    ],
    body: Array.from(
      { length: 8 },
      (_, i) =>
        `Batch ${i + 1}: the printed materials go back to the workshop on Thursday. Meet the printer at the north counter and show the approved proof from the previous week before handing over the new one.`,
    ).join("\n\n"),
  },
  settle: { text: "The company has no bank details yet" },
});
