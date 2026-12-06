import { chatError, phone } from "./fixtures.ts";
import { interrupt, stop, stopScene } from "./stop-fixtures.ts";

export default stopScene("stop-failed", "A failed stop offers to try again", {
  covers: phone("composer.stop-again"),
  rules: [chatError("sim-interrupt-failed", interrupt, "unavailable", "The agent did not stop.")],
  steps: [
    { do: "tap", target: stop },
    { do: "wait", target: "button:Try stopping again" },
  ],
  settle: { text: "Couldn't stop" },
});
