import { KinAskId, KinPersonId } from "@t3tools/contracts";
import { at, backlogScene, phone, web } from "./fixtures.ts";

const lines = [
  ["answered", "Should I reserve the afternoon slot?"],
  ["withdrawn", "Should we change the paper stock?"],
  ["replaced", "Shall I ask for a rush proof?"],
  ["expired", "Do you want the last pickup today?"],
  ["moot", "Should I follow up for the old invoice?"],
] as const;

export default backlogScene("ask-ended", "Ended questions leave distinct lines in the feed", {
  covers: [
    ...web("message", ...lines.map(([ending]) => `ask-ref:${ending}`), "ask-ref:moot-stale"),
    ...phone("message.ask-status"),
  ],
  messages: [
    ...lines.map(([ending, body], i) => ({
      body,
      askRef: {
        askId: KinAskId.make(`old-question-${i}`),
        personId: KinPersonId.make("fixture-other-reader"),
        ended: { ending, at },
      },
    })),
    {
      body: "Do you still want the alternate cover?",
      askRef: {
        askId: KinAskId.make("old-question-stale"),
        personId: KinPersonId.make("fixture-other-reader"),
        ended: { ending: "moot", at, stale: true },
      },
    },
  ],
  settle: { text: "Nothing was done" },
});
