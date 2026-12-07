import { backlogScene, composer, phone } from "./fixtures.ts";

const body = "Please include the signed sample at the front.";
export default backlogScene("wait-choice-menu", "Choose whether to send now or after the reply", {
  covers: [
    "web.waiting-messages-rows.menu-kin-waiting-copy-sendnow",
    "web.waiting-messages-rows.variant-choice-other-props-shortcut-null",
    ...phone("composer.wait-choice"),
  ],
  messages: [{ by: "viewer", body: "Can you review the print proofs?" }],
  working: { label: "Reading the print notes" },
  steps: [
    { do: "type", target: composer, value: body },
    { do: "tap", target: "Choose when to send" },
  ],
  settle: { text: "Send after the reply" },
});
