import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene(
  "message-local-time",
  "A pickup time is translated to the reader’s clock",
  {
    covers: [
      ...web("message", "when"),
      "web.message-rows.variant-hasbody",
      ...phone("message.when", "message.day-line"),
    ],
    messages: [
      {
        body: "The studio has moved the collection to Thursday.",
        createdAt: "2026-11-30T10:00:00.000Z",
      },
      {
        body: "The proof collection is at 9:00 AM.",
        when: {
          at: "2026-12-03T19:00:00.000Z",
          zone: "Pacific/Honolulu",
          text: "9:00 AM",
          of: "Rhea Kapoor",
        },
      },
    ],
    settle: { text: "your time" },
  },
);
