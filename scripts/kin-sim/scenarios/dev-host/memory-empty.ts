import { memoryAs } from "./memory.ts";

export default {
  ...memoryAs("empty", "owner"),
  webStateProof: { kind: "ordinary-state" },
} as const;
