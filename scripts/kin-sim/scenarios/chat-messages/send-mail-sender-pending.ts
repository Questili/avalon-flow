import { sendCard } from "./choice-fixtures.ts";
import { hold } from "./fixtures.ts";
import { senderChoices } from "./send-mail-from.ts";

export default sendCard("send-mail-sender-pending", "Changing the sender of the mail draft", {
  covers: ["web.chat-cards.pending-7", "web.chat-cards.variant-editable-status-behind-true"],
  mail: senderChoices,
  rules: [hold("pick-mail-sender-hung", "kin.connections.setSendFrom")],
  steps: [
    { do: "tap", target: "Change" },
    { do: "tap", target: "Ambermill Accounts <accounts@ambermill.example>" },
    { do: "wait", target: "busy:Changing…" },
  ],
  settle: { text: "Changing…" },
});
