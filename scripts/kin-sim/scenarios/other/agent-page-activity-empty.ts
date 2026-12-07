import { agentActivityEmpty } from "./agent-page-variants.ts";

export default { ...agentActivityEmpty, webStateProof: { kind: "ordinary-state" } } as const;
