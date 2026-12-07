import { phone } from "./fixtures.ts";
import { stop, stopScene, work } from "./stop-fixtures.ts";

export default stopScene("stop-ready", "An empty composer offers to stop the working agent", {
  covers: phone("composer.stop-one"),
  steps: [{ do: "wait", target: `button:${stop}` }],
  settle: { text: work },
});
