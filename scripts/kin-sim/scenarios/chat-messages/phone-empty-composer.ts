import { chatScenario, phone } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

export default nativeOnly(
  chatScenario("phone-empty-composer", "Phone composer with nothing to send", {
    covers: phone("composer.empty", "composer.send-disabled"),
    settle: "idle",
  }),
  "Leave Message Chief of staff empty; the send button is disabled.",
);
