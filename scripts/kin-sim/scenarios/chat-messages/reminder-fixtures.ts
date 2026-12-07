import { KinMemoryItemId, type KinReminderCard } from "@t3tools/contracts";
import type { SimRule, SimScenario } from "../../types.ts";
import { at, backlogScene } from "./fixtures.ts";

export const reminder = "Collect the signed sample at reception";

export function reminderScene(
  name: string,
  title: string,
  options: Pick<SimScenario, "covers" | "steps" | "settle"> & {
    readonly rules?: ReadonlyArray<SimRule>;
  },
) {
  return backlogScene(name, title, {
    ...options,
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: "reminder",
          state: {
            itemId: KinMemoryItemId.make("sim-cover-sample-reminder"),
            title: reminder,
            dueAt: at,
            status: "due",
            theirs: true,
          } satisfies KinReminderCard,
        },
      },
    ],
  });
}
