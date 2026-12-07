import { subscriptionScene } from "../../../scenarios/money/subscription-fixtures.ts";
import type { SimHandle, SimRule } from "../../../types.ts";
import { at, org, reject, returnValue, tap, wait } from "./recipe.ts";

const route = org + "/subscriptions";
const update = "kin.work.update";
const selected = "Press scheduling";
const steps = [wait(selected), tap("Mark cancelled")];

function setup(write?: SimRule | "accepted") {
  return {
    setup: async (sim: SimHandle) => {
      const invoice =
        write === "accepted" ? await sim.rpc("owner", "kin.work.get", { key: "INV-1" }) : undefined;
      const seed = subscriptionScene("many").setup;
      if (!seed) throw new Error("Expected seeded subscriptions");
      await seed(sim);
      if (write !== undefined)
        await sim.addRule(write === "accepted" ? returnValue(update, invoice) : write);
    },
  };
}

export const subscriptionRecipes = {
  "subscriptions.many": at(route, selected, setup()),
  "subscriptions.problem": at(route, "The studio couldn't cancel this plan.", {
    ...setup(reject(update, "invalid_state", "The studio couldn't cancel this plan.")),
    steps,
  }),
  "subscriptions.notice": at(route, "Marked Press scheduling cancelled.", {
    ...setup("accepted"),
    steps,
  }),
};
