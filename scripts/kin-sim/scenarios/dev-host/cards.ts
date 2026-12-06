import type { SimRule, SimScenario, WebProof } from "../../types.ts";
import { chatRoute, chatWidgetRules, phoneChatRoute } from "./chat-fixture.ts";
import { as, at, button, css, fail, hang, older, replace, scenario, tap } from "./fixtures.ts";

const open = { web: chatRoute, phone: phoneChatRoute };
const retry = "kin.host.retry";
const trouble = {
  cause: "memory",
  agents: [{ agentId: "studio-helper", name: "Studio helper" }],
  count: 2,
  openedAt: at,
  detail: "The studio's sample index was temporarily unavailable.",
  closed: null,
};
const itemTitle = "Studio colours for the winter catalogue";
const memory = {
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
      undo: null,
    },
  ],
  more: 0,
};
const card =
  (
    name: string,
    title: string,
    covers: string[],
    type: string,
    state: unknown,
    expect: string,
    rules: ReadonlyArray<SimRule> = [],
    steps: NonNullable<SimScenario["steps"]> = [],
    webProof?: WebProof,
  ) =>
  (person: SimScenario["as"]): SimScenario =>
    as(
      scenario(`card-${name}`, title, covers, open, {
        setup: chatWidgetRules(type, state, title, rules, person),
        steps,
        expect,
        ...(webProof ? { webProof } : {}),
      }),
      person,
    );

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
    "contains:Avalon Flow isn't answering right now.",
    [fail(retry, "unavailable", "Avalon Flow is unavailable.")],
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
    {
      preparePage: (page) =>
        page
          .context()
          .grantPermissions(["clipboard-write"], { origin: new URL(page.url()).origin }),
      steady: false,
    },
  ),
  memory: card(
    "memory-bookkeeping-hidden",
    "The legacy memory bookkeeping card is hidden from the feed",
    [],
    "memory_changes",
    memory,
    css('main:not(:has([aria-label="Memory changes"])) :is(textarea, [contenteditable="true"])'),
  ),
};

export const cardAs = (name: keyof typeof cards, person: SimScenario["as"]) => cards[name](person);
