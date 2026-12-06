import { hold } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

export default socialWeek(
  "social-client-ok-pending",
  "Waiting for the client’s approval to be saved",
  [socialPost("client-preview", "A first look at the illustrated cover.", "proposed")],
  {
    covers: ["web.social-week-card.pending"],
    state: {
      group: { kind: "client", label: "Lumen Grove" },
      clientReview: { ok: false, notedAt: null, preview: null, making: false },
    },
    rules: [hold("social-client-ok-hung", "kin.widgets.act")],
    steps: [
      { do: "tap", target: "Lumen Grove said OK" },
      { do: "wait", target: "rule:social-client-ok-hung" },
    ],
    settle: { text: 'Turn on "Lumen Grove said OK" to confirm.' },
  },
);
