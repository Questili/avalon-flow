import { approvalScene } from "./approval-fixtures.ts";

export default approvalScene(
  "approval-closed",
  "Done, lapsed and withdrawn legacy approvals",
  [
    { state: "succeeded", body: "Order paper samples." },
    { state: "voided", body: "Book the old delivery window." },
    { state: "cancelled", body: "Reserve another mockup run." },
  ],
  "Withdrawn.",
);
