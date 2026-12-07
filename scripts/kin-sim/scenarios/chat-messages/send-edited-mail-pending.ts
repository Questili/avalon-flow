import { sendCard } from "./choice-fixtures.ts";
import { hold } from "./fixtures.ts";

export default sendCard("send-edited-mail-pending", "The edited mail is waiting to be sent", {
  covers: [
    "web.chat-cards.pending-4",
    "web.chat-cards.pending-kin-send-edit-copy-addresses",
    "web.chat-cards.pending-5",
    "web.chat-cards.pending-6",
  ],
  rules: [hold("send-edited-mail-hung", "kin.connections.sendEdited")],
  steps: [
    { do: "tap", target: "Edit" },
    { do: "type", target: "Mail message", value: "Please leave the signed cover at the desk." },
    { do: "tap", target: "Send edited mail" },
    { do: "wait", target: "busy:Sending…" },
  ],
  settle: { text: "Sending…" },
});
