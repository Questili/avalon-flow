import {
  chatHintRules,
  chatRoute,
  developerQuestionText,
  developerReplyText,
  phoneChatRoute,
} from "./chat-fixture.ts";
import type { SimRule, SimScenario } from "../../types.ts";
import {
  as,
  at,
  button,
  css,
  defect,
  developerShortcut,
  fail,
  hang,
  hostRoute,
  older,
  phoneDeveloper,
  replace,
  role,
  scenario,
  tap,
  wait,
} from "./fixtures.ts";

const top = "kin.blocks.top";
const recent = "kin.blocks.recent";
const turns = "kin.why.turns";
const push = "kin.why.push";
const held = "kin.why.held";
const whyChat = "kin.why.chat";
const health = "kin.why.health";
const trigger = "kin.why.triggers";
const failed = "Couldn't read these records.";
const unsupported = "This server is older and doesn't keep these records yet.";
const panel = { web: hostRoute, phone: phoneDeveloper };
const marker = css('button[title="Open developer panel"], button[title$="in the last 24 hours"]');
const enable = [tap(role("switch", "Developer mode")), tap(button("Close"))];
const open = [...enable, tap(marker)];
const openChat = { web: chatRoute, phone: phoneChatRoute };

const feed = (ids: ReadonlyArray<string>) => ids.map((id) => `web.developer-feed-rows.${id}`);
const sheet = (ids: ReadonlyArray<string>) => ids.map((id) => `web.developer-panel.${id}`);
const read = (method: string, entries: ReadonlyArray<object>) =>
  replace(method, { entries, next: null });
const emptyBlocks = replace(top, { groups: [] });

type Step = NonNullable<SimScenario["steps"]>[number];
const section = (label: string, narrow = false): ReadonlyArray<Step> =>
  narrow
    ? [tap(role("combobox", "Section")), tap(role("option", label))]
    : [tap(css(`[data-kin-developer-panel] button:text-is("${label}")`))];

const why = (id: string, kind: string, code: string, fields = {}) => ({
  id,
  kind,
  code,
  subject: null,
  platform: null,
  pushOutcome: null,
  httpStatus: null,
  at,
  until: null,
  chatId: null,
  messageId: null,
  eventId: null,
  wakeupId: null,
  agentId: null,
  agentName: null,
  targetAgentId: null,
  targetAgentName: null,
  personId: null,
  personName: null,
  attempts: null,
  startedAt: null,
  endedAt: null,
  ...fields,
});

const oneTurn = why("studio-turn-1", "turn", "timed_out", {
  agentName: "Studio helper",
  attempts: 2,
  startedAt: "2026-12-06T08:37:00.000Z",
  endedAt: at,
});
const oneMessage = why("studio-message-1", "message", "reach_restricted", {
  personName: "Studio guest",
});
const onePush = why("studio-notification-1", "push", "no_device", {
  pushOutcome: "skipped",
  personName: "Studio guest",
});
const oneTrigger = why("studio-schedule-1", "trigger", "nothing_new", { subject: "check_in" });
const oneHeld = why("studio-held-1", "held_post", "post_held", {
  until: "2026-12-07T09:00:00.000Z",
});
const full = {
  id: "studio-agent-allowance",
  kind: "agent_units",
  code: "allowance",
  used: 84,
  limit: 84,
  resetsAt: "2026-12-07T00:00:00.000Z",
  at,
  personId: null,
  personName: null,
  providerId: null,
};
const group = { rule: "session.outside", attempted: "shell", place: "shared", count: 3 };
const blocks = replace(top, { groups: [group] });
const note = {
  seq: 7,
  at,
  rule: "memory.claim",
  attempted: "memory",
  place: "shared",
  agent: null,
  person: null,
  wakeupId: null,
};

const cursor = (id: string) => ({ id, at: Date.parse(at), kind: "turn" });
const moreCursor = cursor("studio-first");
const firstPage = replace(turns, { entries: [oneTurn], next: moreCursor });
const moreButton = button("Show more");
const capPages = Array.from({ length: 4 }, (_, page) => {
  const next = page === 3 ? null : cursor(`studio-page-${page + 1}`);
  const entries = Array.from({ length: 50 }, (_, index) => {
    const row = page * 50 + index + 1;
    return {
      ...oneTurn,
      id: `studio-turn-${row}`,
      attempts: row,
      agentName: `Studio helper ${row}`,
    };
  });
  return { entries, next };
});

const dev = (
  name: string,
  title: string,
  covers: string[],
  label: string | null,
  rules: ReadonlyArray<SimRule>,
  expect: string,
  steps: ReadonlyArray<Step> = [],
  phoneSection?: string,
) =>
  scenario(
    `developer-${name}`,
    title,
    covers,
    {
      ...panel,
      phone:
        phoneSection === undefined ? phoneDeveloper : `${phoneDeveloper}?section=${phoneSection}`,
    },
    {
      rules: rules.some((rule) => rule.match.method === top) ? rules : [...rules, emptyBlocks],
      steps: [...open, ...(label === null ? [] : section(label)), ...steps],
      ...(label === null
        ? {}
        : { webProof: { narrowSteps: [...open, ...section(label, true), ...steps] } }),
      expect,
    },
  );

const phoneFailure = (name: string, title: string, suffix: string, rule: SimRule) =>
  scenario(
    `developer-phone-${name}`,
    title,
    [`phone.developer.panel-failed-${suffix}`],
    { phone: `${phoneDeveloper}?section=turns` },
    { rules: [rule] },
  );

export const developers = {
  blocks: dev(
    "blocks",
    "Developer opens with a count of blocked actions",
    [
      ...sheet([
        "sheet-kin-developer-copy-title",
        "variant-props-permitted",
        "variant-servers-length-2",
        "badge-outline",
      ]),
      "phone.developer.page",
    ],
    null,
    [blocks],
    "What Avalon Flow's rules stopped",
  ),
  noChat: dev(
    "no-chat",
    "This chat explains how to open a conversation",
    sheet(["loading-focus-null"]),
    "This chat",
    [],
    "Open a chat, or use a reply's hint, to see what happened in it.",
    [],
    "chat",
  ),
  picker: scenario(
    "developer-sections",
    "Developer section navigation is a toolbar on wide screens and a picker on narrow screens",
    sheet(["popover-kin-developer-sections-map"]),
    { web: hostRoute },
    {
      rules: [blocks],
      steps: open,
      webProof: {
        witness: [{ target: css('[data-kin-developer-panel] button:text-is("Allowances")') }],
        narrowSteps: [...open, tap(role("combobox", "Section"))],
        narrowWitness: [{ target: role("option", "Allowances") }],
      },
    },
  ),
  turns: dev(
    "turns",
    "Turns shows a timed-out reply, with attempts and timing",
    [...feed(["badge-outline"]), "phone.developer.rows.rows"],
    "Turns",
    [read(turns, [oneTurn])],
    "Timed out",
    [],
    "turns",
  ),
  messages: dev(
    "no-turn",
    "No turn shows a message the agent could not take",
    [],
    "No turn",
    [read(turns, [oneMessage])],
    "Agent not reachable",
    [],
    "messages",
  ),
  notifications: dev(
    "notifications",
    "Notifications explains why a push was skipped",
    [],
    "Notifications",
    [read(push, [onePush])],
    "No registered device",
    [],
    "notifications",
  ),
  scheduled: dev(
    "scheduled",
    "Scheduled explains a check-in with no new work",
    [],
    "Scheduled",
    [read(trigger, [oneTrigger])],
    "Nothing new",
    [],
    "scheduled",
  ),
  held: dev(
    "held",
    "Held shows a post waiting to release",
    [],
    "Held",
    [read(held, [oneHeld])],
    "Post held",
    [],
    "held",
  ),
  allowances: dev(
    "allowances-full",
    "Allowances shows that agent units are used up",
    feed(["badge-view-full"]),
    "Allowances",
    [read(health, [full])],
    "84 of 84",
    [],
    "allowances",
  ),
  quiet: dev(
    "quiet",
    "Turns has nothing to report",
    feed(["variant-view-quiet-null"]),
    "Turns",
    [read(turns, [])],
    "Every turn in the last 7 days finished with a reply.",
    [],
    "turns",
  ),
  noFacts: dev(
    "row-without-facts",
    "An allowance has no supplemental facts",
    feed(["empty-parts-length-0"]),
    "Allowances",
    [read(health, [{ ...full, at: null, resetsAt: null }])],
    "Owner-level agent units today",
    [],
    "allowances",
  ),
  oneFact: dev(
    "row-with-one-fact",
    "A turn record has only its date as a supplemental fact",
    feed(["empty-parts-length-0.one"]),
    "Turns",
    [read(turns, [why("studio-turn-unknown", "turn", "timed_out")])],
    "Timed out",
    [],
    "turns",
  ),
  failed: dev(
    "feed-failed",
    "The first page failed and offers Try again",
    [...feed(["failed-asyncresult-isfailure-result"]), "phone.developer.panel-failed-offline"],
    "Turns",
    [defect(turns)],
    failed,
    [],
    "turns",
  ),
  older: dev(
    "feed-older",
    "An older host has no Developer feed call",
    [
      ...feed(["older-server", "older-server-props-unsupported-true"]),
      "phone.developer.older-host.lacks-call",
    ],
    "Turns",
    [older(turns)],
    unsupported,
    [],
    "turns",
  ),
  loading: dev(
    "feed-loading",
    "The Developer feed is still waiting for records",
    [...feed(["loading"]), "phone.developer.loading"],
    "Turns",
    [hang(turns)],
    role("status", "Loading"),
    [],
    "turns",
  ),
  blocksFailed: dev(
    "blocks-failed",
    "The block count and the block list both failed",
    sheet(["variant-asyncresult-issuccess-result", "failed-asyncresult-isfailure-result"]),
    null,
    [defect(top)],
    failed,
  ),
  markerFailed: scenario(
    "developer-marker-failed",
    "The Developer marker shows that its count failed",
    [
      "web.avalon-flow-s-computer-developer-switch.failed-count-null-asyncresult-isfailure-result-count",
    ],
    { web: hostRoute },
    { rules: [defect(top)], steps: enable, expect: "!" },
  ),
  blocksLoading: dev(
    "blocks-loading",
    "Top blocks has not answered",
    sheet(["variant-asyncresult-issuccess-result"]),
    null,
    [hang(top)],
    role("status", "Loading"),
  ),
  blocksEmpty: dev(
    "blocks-empty",
    "No work was blocked in the selected time",
    [],
    null,
    [],
    "Nothing was blocked in this time.",
  ),
  moreFailed: dev(
    "more-failed",
    "A second page failed while the first page stayed visible",
    feed(["failed-more-failed-true"]),
    "Turns",
    [
      { ...defect(turns), match: { method: turns, payloadContains: { before: moreCursor } } },
      firstPage,
    ],
    failed,
    [tap(moreButton)],
    "turns",
  ),
  morePending: dev(
    "more-pending",
    "The second page is pending",
    feed(["pending"]),
    "Turns",
    [hang(turns, { before: moreCursor }), firstPage],
    css('button:disabled:text-is("Show more")'),
    [tap(moreButton)],
    "turns",
  ),
  capped: dev(
    "feed-capped",
    "A busy studio hits the 200-row Developer cap",
    feed(["variant-view-capped"]),
    "Turns",
    [
      ...capPages
        .slice(1)
        .map((result, index) => replace(turns, result, { before: capPages[index]!.next })),
      replace(turns, capPages[0]),
    ],
    "Showing the newest 200. Narrow it to a chat to see more.",
    [tap(moreButton), tap(moreButton), tap(moreButton)],
    "turns",
  ),
  reconnecting: dev(
    "reconnecting",
    "Developer holds the last rows while reconnecting",
    ["phone.developer.reconnecting"],
    "Turns",
    [read(turns, [oneTurn])],
    "Reconnecting. Rows below are from before the connection dropped.",
    [wait("Timed out"), { do: "wait", target: "sim:offline", ms: 60_000 }],
    "turns",
  ),
  reply: (person: SimScenario["as"]) =>
    scenario(
      "developer-reply",
      "What happened in this reply opens Developer on one turn",
      [...sheet(["variant-narrowed"]), ...feed(["variant-props-showrule", "badge-outline-2"])],
      openChat,
      {
        setup: chatHintRules(
          "reply",
          [
            read(whyChat, [
              why("studio-retry", "turn", "turn_retried", { agentName: "Studio helper" }),
            ]),
            emptyBlocks,
            replace(recent, { blocks: [note], next: null }),
          ],
          person,
        ),
        webProof: {
          before: [wait(css(`main :text-is("${developerReplyText}")`))],
          preparePage: developerShortcut,
        },
        steps: [tap(button("Close")), tap(button("What happened in this reply"))],
        expect: "Not a refusal",
      },
    ),
  whyNoReply: (person: SimScenario["as"]) =>
    scenario(
      "developer-why-no-reply",
      "Why no reply opens Developer on one unanswered message",
      [...sheet(["variant-narrowed"])],
      openChat,
      {
        setup: chatHintRules(
          "message",
          [read(whyChat, [oneMessage]), emptyBlocks, replace(recent, { blocks: [], next: null })],
          person,
        ),
        webProof: {
          before: [wait(css(`main :text-is("${developerQuestionText}")`))],
          preparePage: developerShortcut,
        },
        steps: [tap(button("Close")), tap(button("Why no reply"))],
        expect: button("This message"),
      },
    ),
  refused: scenario(
    "developer-phone-refused",
    "Developer records are refused to a teammate or lead",
    ["phone.developer.not-permitted"],
    { phone: phoneDeveloper },
  ),
  entry: scenario(
    "developer-phone-settings-row",
    "Developer is in the owner's mobile settings",
    ["phone.developer.settings-row"],
    { phone: "settings/kin" },
  ),
  busy: phoneFailure(
    "busy",
    "The Developer feed is busy",
    "busy",
    fail(turns, "unavailable", "Avalon Flow is unavailable."),
  ),
  device: phoneFailure(
    "device-refused",
    "The device cannot read Developer records",
    "device-refused",
    fail(turns, "device", "This device was refused."),
  ),
  notAllowed: phoneFailure(
    "not-allowed",
    "The Developer read is refused",
    "not-allowed",
    fail(turns, "owner-level", "Only the owner or a co-owner can do that."),
  ),
  gone: phoneFailure(
    "gone",
    "The records no longer exist",
    "gone",
    fail(turns, "not_found", "No such org here."),
  ),
};

export const developerAs = (name: keyof typeof developers, person: SimScenario["as"]) => {
  const scene = developers[name];
  return as(typeof scene === "function" ? scene(person) : scene, person);
};
