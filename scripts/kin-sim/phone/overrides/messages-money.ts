import type { SimHandle, SimRule, SimScenario } from "../../types.ts";
import type { PhoneOverride } from "./chat-shell.ts";
import { moneyOverride } from "./messages-money/money.ts";
import { chat, swatchName } from "./messages-money/chat.ts";
import { otherOverride } from "./messages-money/other.ts";
import { nativeMailRevision } from "./messages-money/mail-revision.ts";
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
  "chat-messages.send-pending-file",
  "chat-messages.upload-pending",
  "chat-messages.upload-refused",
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
    const rules = (scenario.rules ?? []).map((rule) =>
      rule.id === "refuse-attachment-upload"
        ? { ...rule, match: { ...rule.match, payloadContains: { name: swatchName } } }
        : rule,
    );
    return {
      ...recipe,
      rules: [composerBacklog, ...rules],
      ruleHits: [composerBacklog.id, ...rules.map(({ id }) => id)],
    };
  }
  if (scenario.id.startsWith("chat-messages.mail-editor-") && scenario.setup)
    return { ...recipe, ...nativeMailRevision(scenario.setup) };
  const setup = recipe.setup ?? freshChatSetup(scenario);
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
