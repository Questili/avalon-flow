import type { KinRoutineCard } from "@t3tools/contracts";
import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("digest", "Morning digest with due and waiting sections", {
  covers: [...web("card", "digest.shown"), ...phone("card.digest.rows")],
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "routine",
        state: {
          routine: "morning_brief",
          day: "2026-12-01",
          rows: [
            {
              section: "due_today",
              title: "Pick up the print proofs",
              note: "At Mockup Press, by 4 pm.",
            },
            {
              section: "waiting",
              title: "Lumen Grove hasn’t chosen paper stock",
              note: "Second sample package went out yesterday.",
            },
          ],
        } satisfies KinRoutineCard,
      },
    },
  ],
  settle: { text: "Morning brief" },
});
