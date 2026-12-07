import { listEmpty } from "./reads.ts";

export default { ...listEmpty(false), webStateProof: { kind: "ordinary-state" } } as const;
