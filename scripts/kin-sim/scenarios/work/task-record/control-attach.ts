import { taskControl } from "./detail-controls.ts";

export default { ...taskControl("attach"), webStateProof: { kind: "ordinary-state" } } as const;
