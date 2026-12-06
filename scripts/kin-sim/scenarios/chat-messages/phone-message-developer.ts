import { KinWakeupId } from "@t3tools/contracts";
import { backlogScene } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

const reply = "The studio’s signed proofs are in the reception drawer.";
export default nativeOnly(
  backlogScene("phone-message-developer", "Phone message actions with its developer explanation", {
    covers: ["phone.message-sheet.developer"],
    messages: [{ body: reply, sourceWakeupId: KinWakeupId.make("sim-completed-print-reply") }],
    settle: "idle",
  }),
  `Turn on Developer mode in Settings on the test phone, return to this chat, then long-press “${reply}”. Leave Message actions open without opening Developer.`,
);
