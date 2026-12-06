import { hold, phone } from "./fixtures.ts";
import { interrupt, stop, stopScene } from "./stop-fixtures.ts";

export default stopScene("stop-pending", "The stop request is still in flight", {
  covers: phone("composer.stopping"),
  rules: [hold("sim-interrupt-pending", interrupt)],
  steps: [
    { do: "tap", target: stop },
    { do: "wait", target: "button:Stopping…" },
  ],
  settle: { text: "Stopping…" },
});
