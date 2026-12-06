import type { SimRule, SimScenario } from "../../types.ts";
import { chatRoute, chatWidgetRules, phoneChatRoute } from "./chat-fixture.ts";
import { as, at, button, css, fail, hang, older, replace, scenario, tap } from "./fixtures.ts";

const open = { web: chatRoute, phone: phoneChatRoute };
const retry = "kin.host.retry";
const undo = "kin.memory.undo";
const trouble = {
  cause: "memory",
  agents: [{ agentId: "studio-helper", name: "Studio helper" }],
  count: 2,
  openedAt: at,
  detail: "The studio's sample index was temporarily unavailable.",
  closed: null,
};
const itemTitle = "Studio colours for the winter catalogue";
const memory = (status: null | "undone" | "stale") => ({
  agentId: "studio-helper",
  wakeupId: "studio-turn-1",
  branch: "fixture-memory",
  base: "fixture-base",
  commit: "fixture-commit",
  items: [
    {
      itemId: "studio-winter-colours",
      path: "decisions/winter.md",
      title: itemTitle,
      change: "created",
      undo: status,
    },
  ],
  more: 0,
});
const undoLabel = button(`Undo: Remembered: ${itemTitle}`);
const card = (
  name: string,
  title: string,
  covers: string[],
  type: string,
  state: unknown,
  expect: string,
  rules: ReadonlyArray<SimRule> = [],
  steps: NonNullable<SimScenario["steps"]> = [],
) =>
  scenario(`card-${name}`, title, covers, open, {
    setup: chatWidgetRules(type, state, title, rules),
    steps,
    expect,
  });

export const cards = {
  trouble: card(
    "host-trouble",
    "Host trouble explains that saved memory is unavailable",
    [
      "web.kin-chat.card.host_trouble.shown",
      "web.kin-chat.card.host_trouble.shown-2",
      "phone.chat.card.host-trouble.shown",
    ],
    "host_trouble",
    trouble,
    "Saved memory unavailable",
  ),
  troubleClosed: card(
    "host-trouble-closed",
    "A closed host trouble explains that the held turns ran",
    [],
    "host_trouble",
    { ...trouble, closed: { at, ran: 2 } },
    css('p:has-text("2 held turns ran.")'),
  ),
  troublePending: card(
    "host-trouble-pending",
    "The card is retrying its two held turns",
    ["web.host-trouble-card.pending", "phone.chat.card.host-trouble.busy"],
    "host_trouble",
    trouble,
    button("Trying…"),
    [hang(retry)],
    [tap(button("Try again"))],
  ),
  troubleDone: card(
    "host-trouble-done",
    "Retry says the held turns will run again",
    ["phone.chat.card.host-trouble.done"],
    "host_trouble",
    trouble,
    "Trying 2 waiting things again",
    [replace(retry, { requeued: 2 })],
    [tap(button("Try again"))],
  ),
  troubleFailed: card(
    "host-trouble-failed",
    "Retrying the card failed",
    [
      "web.host-trouble-card.failed-asyncresult-isfailure-result-squashatomcommandfailure",
      "phone.chat.card.host-trouble.failed",
    ],
    "host_trouble",
    trouble,
    "The studio's turns could not be retried.",
    [fail(retry, "invalid_state", "The studio's turns could not be retried.")],
    [tap(button("Try again"))],
  ),
  troubleOlder: card(
    "host-trouble-older",
    "An older host cannot retry from the trouble card",
    ["web.host-trouble-card.older-server-2"],
    "host_trouble",
    trouble,
    "Avalon Flow couldn't do that. Check your connection to the server and try again.",
    [older(retry)],
    [tap(button("Try again"))],
  ),
  troubleCopied: card(
    "host-trouble-copied",
    "The host trouble's details were copied",
    ["phone.chat.card.host-trouble.copied"],
    "host_trouble",
    trouble,
    button("Copied"),
    [],
    [tap(button("Copy details"))],
  ),
  memory: card(
    "memory-changes",
    "A memory change lists what was remembered and offers Undo",
    [
      "web.kin-chat.card.memory_changes.shown",
      "web.kin-chat.card.memory_changes.undo",
      "phone.chat.card.memory-changes.list",
    ],
    "memory_changes",
    memory(null),
    undoLabel,
  ),
  memoryUndone: card(
    "memory-undone",
    "The memory change was undone",
    ["phone.chat.card.memory-changes.undone"],
    "memory_changes",
    memory("undone"),
    "Undone",
  ),
  memoryStale: card(
    "memory-stale",
    "The memory changed again and cannot be undone here",
    ["phone.chat.card.memory-changes.stale"],
    "memory_changes",
    memory("stale"),
    "Changed since",
  ),
  memoryPending: card(
    "memory-undo-pending",
    "Memory Undo is pending",
    ["phone.chat.card.memory-changes.pending"],
    "memory_changes",
    memory(null),
    css('button[aria-busy="true"][aria-label^="Undo: Remembered:"]'),
    [hang(undo)],
    [tap(undoLabel)],
  ),
  memoryFailed: card(
    "memory-undo-failed",
    "A failed memory Undo offers Try again",
    ["phone.chat.card.memory-changes.failed"],
    "memory_changes",
    memory(null),
    "The studio's memory change could not be undone.",
    [fail(undo, "invalid_state", "The studio's memory change could not be undone.")],
    [tap(undoLabel)],
  ),
} satisfies Record<string, SimScenario>;

export const cardAs = (name: keyof typeof cards, person: SimScenario["as"]) =>
  as(cards[name], person);
