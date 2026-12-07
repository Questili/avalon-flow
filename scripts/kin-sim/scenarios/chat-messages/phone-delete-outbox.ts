import { chatError, chatScenario, phone, sendSteps } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

const message = "Please move the sample pickup to four.";
export default nativeOnly(
  chatScenario("phone-delete-outbox", "Phone confirmation before deleting a refused send", {
    covers: phone("message.pending-delete-confirm"),
    rules: [
      chatError(
        "sim-refused-before-delete",
        "kin.messages.send",
        "not_allowed",
        "Chat operation not allowed.",
      ),
    ],
    steps: [...sendSteps(message), { do: "tap", target: "Delete" }],
    settle: { text: "Delete this message?" },
  }),
  `Type “${message}” and send. On the refused bubble, tap Delete but do not confirm.`,
);
