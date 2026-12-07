import { chatScenario, composer, phone } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

const draft = Array.from(
  { length: 48 },
  (_, index) => `Proof ${index + 1}: Check the border and the studio contact before pickup.`,
).join("\n");

export default nativeOnly(
  chatScenario("phone-long-composer", "An unsent phone draft grows to its viewport limit", {
    covers: phone("composer.typing", "composer.long-text"),
    steps: [{ do: "type", target: composer, value: draft }],
    settle: "idle",
  }),
  "Paste the draft from steps into the composer. Keep it unsent and scroll within the field.",
);
