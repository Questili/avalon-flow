import { backlogScene } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

const cue = "The pickup plan is in W-2.";
export default nativeOnly(
  backlogScene(
    "phone-message-actions",
    "Phone message actions with quick reactions and a record link",
    {
      covers: [
        "phone.message-sheet.plain",
        "phone.message-sheet.react",
        "phone.message-sheet.opens",
      ],
      messages: [
        {
          body: cue,
          links: [
            {
              text: "W-2",
              to: { _tag: "record", key: "W-2", kind: "task" },
              note: "Proof collection",
            },
          ],
        },
      ],
      settle: "idle",
    },
  ),
  `Long-press “${cue}” and leave Message actions open.`,
);
