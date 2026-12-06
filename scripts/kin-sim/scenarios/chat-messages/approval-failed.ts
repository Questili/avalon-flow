import { approvalScene } from "./approval-fixtures.ts";

export default approvalScene(
  "approval-failed",
  "Failed, interrupted, declined and expired legacy approvals",
  [
    { state: "failed", body: "The first order for proofs." },
    { state: "interrupted", body: "The second order for proofs." },
    { state: "rejected", body: "The rush print order." },
    { state: "expired", body: "The reserve slot at the alternate printer." },
  ],
  "Expired.",
);
