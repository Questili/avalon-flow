import { picked, sendCard } from "./choice-fixtures.ts";
import { at, web } from "./fixtures.ts";

export default sendCard("send-mail-sending", "Email queued by the host for delivery", {
  covers: web("card", "send.sending"),
  mail: { outcome: { state: "sending", reason: null, at } },
  answer: picked("send"),
  closed: true,
  settle: { text: "Sending" },
});
