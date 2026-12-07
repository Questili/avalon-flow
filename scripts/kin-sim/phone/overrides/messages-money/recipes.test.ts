import { describe, expect, it } from "vite-plus/test";
import { listScenarios } from "../../../core/scenarios.ts";
import type { SimRule } from "../../../types.ts";
import { planPhone } from "../../plan.ts";
import { messagesMoneyOverride } from "../messages-money.ts";
import { mailTimeline } from "./mail-revision.ts";
import { fixtureChatLink } from "./route.ts";
import { resetChatBacklog } from "./reset.ts";

describe("native chat and money recipes", () => {
  it("resolves the scenario ID even when one recipe covers several catalogue entries", async () => {
    const scenarios = await listScenarios("scripts/kin-sim/scenarios/chat-messages");
    const row = scenarios.find(
      ({ scenario }) => scenario.id === "chat-messages.phone-message-actions",
    );
    expect(row).toBeDefined();
    const plan = planPhone(row!.scenario, "t3code-dev");
    expect(plan.link).toBe("t3code-dev://kin/{environmentId}/{orgId}/chats/{chiefChat}");
    expect(plan.steps[0]?.do).toBe("longpress");
    expect(plan.witness).toEqual({ text: "More reactions", type: "Button", inViewport: true });
  });

  it("has an executable plan for each registered recipe without changing its role or catalogue", async () => {
    for (const area of ["chat-messages", "money", "other"]) {
      for (const { scenario } of await listScenarios(`scripts/kin-sim/scenarios/${area}`)) {
        const recipe = messagesMoneyOverride(scenario);
        if (!recipe || "unavailable" in recipe) continue;
        const plan = planPhone(scenario, "t3code-dev");
        expect(plan.scenario.as).toBe(scenario.as);
        expect(plan.scenario.covers).toBe(scenario.covers);
        expect(plan.link).not.toContain("→");
      }
    }
  });

  it("proves an offline attachment without relying on an unrelated connection banner", async () => {
    const scenarios = await listScenarios("scripts/kin-sim/scenarios/chat-messages");
    const row = scenarios.find(
      ({ scenario }) => scenario.id === "chat-messages.phone-attachments-offline",
    );
    const plan = planPhone(row!.scenario, "t3code-dev");
    expect(plan.steps.at(-1)).toEqual({ do: "offline", ms: 60_000 });
    expect(plan.witness).toMatchObject({
      text: "Attachments send once the server is connected.",
      enabled: false,
      inViewport: true,
      alongside: [{ text: "Remove Ambermill-cover-swatch.png", type: "Button", inViewport: true }],
      rendered: { text: "Attachments send once the server is connected." },
    });
  });

  it("scrolls for the visible empty balance witness without resolving it as a control", async () => {
    const scenarios = await listScenarios("scripts/kin-sim/scenarios/money");
    const row = scenarios.find(({ scenario }) => scenario.id === "money.home.nothing-owed");
    const plan = planPhone(row!.scenario, "kin-dev");

    expect(plan.steps).toEqual([{ do: "tap", target: 'label="Money"' }]);
    expect(plan.witness).toEqual({
      text: "Nothing owed either way",
      exact: true,
      inViewport: true,
      scroll: "down",
    });
  });

  it("binds the no-spinner quote pending controls to the held action, not a disabled sibling", async () => {
    const scenarios = await listScenarios("scripts/kin-sim/scenarios/money");
    for (const [id, text, rule] of [
      ["money.quote.accept-pending", "Mark accepted", "hold.kin.work.update"],
      ["money.quote.decline-pending", "Mark declined", "hold.kin.work.void"],
    ]) {
      const row = scenarios.find(({ scenario }) => scenario.id === id);
      const plan = planPhone(row!.scenario, "t3code-dev");
      expect(plan.witness).toMatchObject({ text, enabled: false, inViewport: true });
      expect(plan.ruleHits).toEqual([rule]);
    }
  });

  it("encodes decoded timestamps in the authored attention stream before sending Rules", async () => {
    const scenarios = await listScenarios("scripts/kin-sim/scenarios/other");
    const row = scenarios.find(({ scenario }) => scenario.id === "other.attention.one");
    const plan = planPhone(row!.scenario, "t3code-dev");
    expect(plan.scenario.rules).toContainEqual(
      expect.objectContaining({
        match: { method: "kin.pulse.subscribe", payloadContains: { scope: { family: "money" } } },
        action: {
          kind: "replace",
          value: expect.objectContaining({
            read: expect.objectContaining({
              asOf: "2026-12-06T09:00:00.000Z",
              facts: [expect.objectContaining({ since: "2026-12-06T09:00:00.000Z" })],
            }),
          }),
        },
      }),
    );
  });

  it("clears the cached chat before a synthetic backlog, preserving author-supplied streams", () => {
    const backlog = { _tag: "backlog", messages: [], widgets: [], lastSeq: 0 };
    const rule: SimRule = {
      id: "fixture-chat",
      match: { method: "kin.chat.subscribe", payloadContains: { chatId: "fixture" } },
      action: { kind: "replace", value: backlog },
    };
    const result = resetChatBacklog(rule);
    expect(result.match).toBe(rule.match);
    expect(result.action).toEqual({
      kind: "replace",
      value: [
        { _tag: "reset", lastSeq: 0, lastChangeSeq: 0, clearedSeq: 0, cleared: true },
        backlog,
      ],
    });
    expect(resetChatBacklog(result)).toBe(result);
    const different = { ...rule, match: { method: "kin.chat.history" } };
    expect(resetChatBacklog(different)).toBe(different);
  });
});

it("resolves a phone chat only from one authored subscription matcher", () => {
  const route = "t3code-dev://kin/test/test/chats/{fixtureChat}";
  const rule = {
    id: "fixture",
    match: { method: "kin.chat.subscribe", payloadContains: { chatId: "invented/chat" } },
    action: { kind: "hang" },
  } as const;
  expect(fixtureChatLink(route, [rule])).toBe("t3code-dev://kin/test/test/chats/invented%2Fchat");
  expect(() => fixtureChatLink(route, [])).toThrow("one exact chat");
  expect(() =>
    fixtureChatLink(route, [
      rule,
      { ...rule, match: { ...rule.match, payloadContains: { chatId: "ambiguous" } } },
    ]),
  ).toThrow("one exact chat");
});

it("binds the authored mail revision to the same card as the reset baseline", () => {
  const widget = {
    orgId: "fixture-org",
    chatId: "fixture-chat",
    widgetId: "fixture-mail",
    messageId: "fixture-message",
    widgetClass: "generated",
    type: "choice",
    revision: 1,
    state: {},
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: "2026-12-01T12:00:00.000Z",
  };
  const baseline = { _tag: "backlog", messages: [], widgets: [widget], lastSeq: 1 };
  const revision = { _tag: "widget", widget: { ...widget, revision: 2 } };
  const request = {
    t: 0,
    conn: "mail-editor",
    id: "subscribe",
    kind: "request",
    method: "kin.chat.subscribe",
    payload: { chatId: widget.chatId },
  };
  const initial = { ...request, kind: "item", payload: baseline };
  const update = { ...request, t: 1, kind: "item", payload: revision };
  const makeTape = (next: unknown) =>
    [{ tape: 1 }, request, initial, next].map((line) => JSON.stringify(line)).join("\n");
  expect(mailTimeline(makeTape(update))).toEqual({ chatId: widget.chatId, baseline, revision });
  expect(() =>
    mailTimeline(
      makeTape({
        ...update,
        payload: { ...revision, widget: { ...revision.widget, chatId: "wrong-chat" } },
      }),
    ),
  ).toThrow("Mail revision does not match the staged card");
});
