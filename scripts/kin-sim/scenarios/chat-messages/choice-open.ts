import { hostedScenario } from "../../agent-tapes/scenario.ts";
import { web } from "./fixtures.ts";

export default hostedScenario(import.meta.url, "launch-choice", {
  id: "chat-messages.choice-open",
  title: "Question card with choices left open",
  covers: web("card", "choice.shown", "choice.open"),
  witness: "button:Keep Friday",
});
