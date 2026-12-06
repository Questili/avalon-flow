import { KinOrgsListResult, type KinAskBlocks, type KinChoiceCardState } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { at, backlogScene, chatScenario, phone } from "./fixtures.ts";

const name = "ask-for-person";
const title = "The Team room’s question names who may answer";
const scene = {
  chat: "team",
  covers: phone("card.ask-blocks.for-person"),
  settle: { text: "For Meera Iyer" },
} as const;

const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const blocks = {
  v: 1,
  show: [
    { type: "text", text: "The matte sheet is at the counter.", fallback: "Matte proof ready." },
  ],
  ask: [],
  buttons: [
    { id: "approve", label: "Approve the cover", main: true, does: "answer" },
    { id: "change", label: "Ask for another proof", does: "answer" },
  ],
} satisfies KinAskBlocks;

export default chatScenario(name, title, {
  ...scene,
  setup: async (sim) => {
    const meera = decodeOrgs(await sim.rpc("co-owner", "kin.orgs.list")).me[0];
    if (meera === undefined) throw new Error("The seed needs its co-owner");
    await backlogScene(name, title, {
      ...scene,
      messages: [{ body: "" }],
      cards: [
        {
          row: 0,
          widget: {
            type: "choice",
            awaiting: [meera.personId],
            updatedAt: at,
            state: {
              question: "Can you approve the catalogue cover, Meera?",
              detail: "This is addressed to Meera, not to the whole team.",
              options: blocks.buttons.map((button) => ({
                optionId: button.id,
                label: button.label,
              })),
              answer: null,
              untilAnswered: true,
              addressedTo: { kind: "person", personId: meera.personId },
              blocks,
            } satisfies KinChoiceCardState,
          },
        },
      ],
    }).setup?.(sim);
  },
});
