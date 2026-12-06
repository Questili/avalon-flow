import { picked, sendCard } from "./choice-fixtures.ts";
import { at, web } from "./fixtures.ts";

export default sendCard("send-mail-sent", "Email the studio already sent", {
  covers: web("card", "send.sent"),
  mail: { outcome: { state: "sent", reason: null, at } },
  answer: picked("send"),
  closed: true,
  settle: { text: "Email sent" },
});
