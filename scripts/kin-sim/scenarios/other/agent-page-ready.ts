import { agentReady } from "./agent-page-variants.ts";

export default { ...agentReady, webStateProof: { kind: "ordinary-state" } } as const;
