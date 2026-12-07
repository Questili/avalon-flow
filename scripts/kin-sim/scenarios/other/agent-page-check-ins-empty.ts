import { agentCheckinsEmpty } from "./agent-page-variants.ts";

export default { ...agentCheckinsEmpty, webStateProof: { kind: "ordinary-state" } } as const;
