import type { KinCountryCardState } from "@t3tools/contracts";
import type { SimScenario, SimRule } from "../../types.ts";
import { at, backlogScene } from "./fixtures.ts";

export const countryQuestion =
  "Which country is Ambermill Studio in? It sets tax words and date formats.";
export const countryMethod = "kin.work.answerCountryCard";

export function countryScene(
  name: string,
  title: string,
  scene: Pick<SimScenario, "covers" | "steps" | "settle"> & {
    readonly rules?: ReadonlyArray<SimRule>;
    readonly answered?: KinCountryCardState["answered"];
    readonly as?: SimScenario["as"];
  },
) {
  const { answered, ...options } = scene;
  return backlogScene(name, title, {
    ...options,
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: "country",
          state: {
            company: "Ambermill Studio",
            round: 1,
            fits: ["CA"],
            ...(answered === undefined ? {} : { answered }),
          } satisfies KinCountryCardState,
          closedAt: answered === undefined ? null : at,
        },
      },
    ],
  });
}
