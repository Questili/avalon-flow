import { listRow } from "./row-actions.ts";

export default { ...listRow("tick"), webStateProof: { kind: "ordinary-state" } } as const;
