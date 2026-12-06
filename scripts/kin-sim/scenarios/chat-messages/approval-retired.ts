import { approvalScene } from "./approval-fixtures.ts";
import { phone, web } from "./fixtures.ts";

export default approvalScene(
  "approval-retired",
  "An open legacy approval card on a current client",
  [
    {
      state: "awaiting_approval",
      body: "The old print approval is still in this chat.",
      open: true,
    },
  ],
  "Approvals were removed from Avalon Flow.",
  [
    ...web("card", "approval.shown"),
    ...web("message", "reactions:none-allowed"),
    ...phone("card.approval.retired"),
  ],
);
