import type { SimRule, SimScenario } from "../../types.ts";
import { backlogScene } from "./fixtures.ts";

export const stop = "Stop Chief of staff";
export const interrupt = "kin.lead.interrupt";
export const work = "Reading the print notes";

export function stopScene(
  name: string,
  title: string,
  scene: Pick<SimScenario, "covers" | "steps" | "settle"> & {
    readonly rules?: ReadonlyArray<SimRule>;
  },
) {
  return backlogScene(name, title, {
    ...scene,
    working: { label: work },
    messages: [{ by: "viewer", body: "Can you review the print proofs?" }],
  });
}
