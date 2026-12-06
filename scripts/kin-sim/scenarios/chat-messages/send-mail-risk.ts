import { decidedBy, sendCard } from "./choice-fixtures.ts";
import { at, web } from "./fixtures.ts";

export default sendCard("send-mail-risk", "A draft reply that might already have gone", {
  covers: web(
    "card",
    "send.shown",
    "send.may-have-gone",
    "send.edited-by-person",
    "send.reply-thread",
  ),
  mail: {
    action: "reply",
    thread: {
      subject: "Press time for the new proofs",
      replyingTo: "Lina at Mockup Press",
      date: "1 Dec",
      lines: "Could we reserve Thursday afternoon for this job?",
    },
    mayHaveGone: { tryId: "sim-previous-reply", at },
    edited: decidedBy,
  },
  settle: { text: "I've checked the sent mail" },
});
