import type { SimScenario } from "../../types.ts";
import type { PhoneOverride } from "./chat-shell.ts";
import { moneyOverride } from "./messages-money/money.ts";
import { chat } from "./messages-money/chat.ts";
import { otherOverride } from "./messages-money/other.ts";
import { freshChatSetup } from "./messages-money/reset.ts";

const messagesMoneyOverrides: Readonly<Record<string, PhoneOverride>> = Object.fromEntries(
  Object.entries(chat).map(([name, recipe]) => [`chat-messages.${name}`, recipe]),
);

export function messagesMoneyOverride(scenario: SimScenario): PhoneOverride | undefined {
  const recipe =
    messagesMoneyOverrides[scenario.id] ?? moneyOverride(scenario) ?? otherOverride(scenario);
  if (!recipe || "unavailable" in recipe) return recipe;
  const setup = freshChatSetup(scenario);
  return setup === undefined ? recipe : { ...recipe, setup };
}
