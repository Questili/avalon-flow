import { keys } from "./fixtures.ts";

export default { ...keys("folded"), webStateProof: { kind: "ordinary-state" } } as const;
