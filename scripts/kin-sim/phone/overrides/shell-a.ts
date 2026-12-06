import type { PhoneOverride } from "./chat-shell.ts";
import { agentRecipes } from "./shell-a/agents.ts";
import { collectionRecipes } from "./shell-a/collections.ts";
import { chatRecipes } from "./shell-a/chats.ts";
import { settingsRecipes } from "./shell-a/settings.ts";
import { bills, recipe, scrollTo, steps, tap } from "./shell-a/recipe.ts";

const shell: Readonly<Record<string, PhoneOverride>> = {
  ...agentRecipes,
  ...chatRecipes,
  ...settingsRecipes,
  ...collectionRecipes,
  "appearance.ready": recipe(
    "settings/kin",
    { text: "Text size", type: "Slider", scroll: "down", inViewport: true },
    {
      steps: steps(scrollTo("Appearance"), tap("Appearance")),
    },
  ),
  "bills.loading": recipe(bills, "Loading bills"),
  "bills.only-owner": recipe(bills, "Bills are for the owners"),
  "bills.none": recipe(bills, "No bills scanned yet"),
  "bills.gone": recipe("kin/%20/{orgId}/bills", "These bills aren't here any more"),
};

export const overrides: Readonly<Record<string, PhoneOverride>> = Object.fromEntries(
  Object.entries(shell).map(([id, value]) => [`phone.${id}`, value]),
);
