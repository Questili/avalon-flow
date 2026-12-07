import { picked, sendCard } from "./choice-fixtures.ts";
import { at, web } from "./fixtures.ts";

export default sendCard("send-mail-failed", "Email the account could not send", {
  covers: web("card", "send.failed"),
  mail: {
    outcome: {
      state: "failed",
      reason: "The studio mailbox disconnected. Reconnect it and try again.",
      at,
    },
  },
  answer: picked("send"),
  closed: true,
  settle: { text: "The studio mailbox disconnected. Reconnect it and try again." },
});
