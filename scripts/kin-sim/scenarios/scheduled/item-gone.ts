import { readFailure } from "./reads.ts";

export default {
  ...readFailure("item", "gone"),
  webStateProof: { kind: "ordinary-state" },
} as const;
