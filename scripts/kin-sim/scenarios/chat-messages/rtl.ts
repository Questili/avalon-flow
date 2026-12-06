import { hostedScenario } from "../../agent-tapes/scenario.ts";
import { web } from "./fixtures.ts";

export default hostedScenario(import.meta.url, "arabic-review", {
  id: "chat-messages.rtl",
  title: "Right-to-left reply with an English project name and emoji",
  covers: web("message", "rtl-body"),
  witness: "contains:نقدّر وقتكم",
});
