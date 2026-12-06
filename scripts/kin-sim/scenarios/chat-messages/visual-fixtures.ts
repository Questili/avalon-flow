import type { KinVisualCardState } from "@t3tools/contracts";
import type { SimRule, SimScenario } from "../../types.ts";
import { backlogScene } from "./fixtures.ts";

export const visualTitle = "Print pickup schedule";
export const visualAttachment = "sim-print-pickup-html";

export function visualScene(
  name: string,
  title: string,
  scene: Pick<SimScenario, "covers" | "steps" | "settle"> & {
    readonly rules?: ReadonlyArray<SimRule>;
  },
) {
  return backlogScene(name, title, {
    ...scene,
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: "visual",
          state: {
            title: visualTitle,
            height: 160,
            attachmentId: visualAttachment,
          } satisfies KinVisualCardState,
        },
      },
    ],
  });
}
