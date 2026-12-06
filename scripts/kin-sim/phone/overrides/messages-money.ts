import type { SimHandle, SimRule, SimScenario } from "../../types.ts";
import type { PhoneOverride } from "./chat-shell.ts";
import { moneyOverride } from "./messages-money/money.ts";
import { chat } from "./messages-money/chat.ts";
import { otherOverride } from "./messages-money/other.ts";
import { fixtureChatLink } from "./messages-money/route.ts";
import { freshChatSetup, resetChatBacklog } from "./messages-money/reset.ts";

const messagesMoneyOverrides: Readonly<Record<string, PhoneOverride>> = Object.fromEntries(
  Object.entries(chat).map(([name, recipe]) => [`chat-messages.${name}`, recipe]),
);

const emptyComposer = new Set([
  "chat-messages.phone-empty-composer",
  "chat-messages.phone-long-composer",
  "chat-messages.phone-delete-outbox",
  "chat-messages.send-pending",
  "chat-messages.send-refused",
  "chat-messages.send-offline",
  "chat-messages.send-stuck",
]);
const composerBacklog: SimRule = resetChatBacklog({
  id: "native-composer-fresh-window",
  match: { method: "kin.chat.subscribe" },
  action: {
    kind: "replace",
    value: { _tag: "backlog", lastSeq: 0, messages: [], widgets: [], reactions: [], presence: [] },
  },
});

export function messagesMoneyOverride(scenario: SimScenario): PhoneOverride | undefined {
  const recipe =
    messagesMoneyOverrides[scenario.id] ?? moneyOverride(scenario) ?? otherOverride(scenario);
  if (!recipe || "unavailable" in recipe) return recipe;
  if (emptyComposer.has(scenario.id)) {
    return {
      ...recipe,
      rules: [composerBacklog, ...(scenario.rules ?? [])],
      ruleHits: [composerBacklog.id, ...(scenario.rules?.map(({ id }) => id) ?? [])],
    };
  }
  // These setups encode their baseline backlog as a tape, then replace the rule with replay.
  const setup = scenario.id.startsWith("chat-messages.mail-editor-")
    ? scenario.setup
    : freshChatSetup(scenario);
  return {
    ...recipe,
    ...(setup === undefined ? {} : { setup }),
    ...(recipe.route.includes("{fixtureChat}")
      ? {
          resolveRoute: async (sim: SimHandle, route: string) =>
            fixtureChatLink(route, (await sim.state()).rules),
        }
      : {}),
  };
}
