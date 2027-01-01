import type { AvalonWaitingItem } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { avalonWaitingAskId, avalonWaitingAskInput } from "./avalonWaitingAsk.ts";

const item = (ask: AvalonWaitingItem["ask"]) =>
  ({
    waitingId: "w-1",
    orgId: "org",
    personId: "rhea",
    chatId: "finance-chat",
    messageId: "m-1",
    widgetId: "widget-1",
    reason: "decision",
    createdAt: "2026-11-16T06:00:00.000Z",
    resolvedAt: null,
    resolution: null,
    question: "Shall I draft VIOM's payment reminder?",
    ...(ask === undefined ? {} : { ask }),
  }) as AvalonWaitingItem;

const options = [
  { optionId: "option-1", label: "Draft it" },
  { optionId: "option-2", label: "Leave it" },
];

describe("an open question on Home", () => {
  it("is read by its ask; a card only its chat holds is answered there", () => {
    const ask = {
      agent: "Finance",
      default: null,
      by: "2026-11-16T08:00:00.000Z",
      revision: 1,
      options,
    };
    expect(avalonWaitingAskId(item(ask))).toBeNull();
    expect(avalonWaitingAskId({ ...item(ask), askId: "ask-14" } as AvalonWaitingItem)).toBe(
      "ask-14",
    );
    // Past eight answers the host leaves their summary out; the whole card still opens by its id.
    expect(avalonWaitingAskId({ ...item(undefined), askId: "ask-14" } as AvalonWaitingItem)).toBe(
      "ask-14",
    );
  });

  it("posts an answer as the card's own tap, and Dismiss as the card's Dismiss", () => {
    const target = { widgetId: "widget-1", revision: 2 } as const;
    expect(avalonWaitingAskInput(target as never, "option-1", "tap-1")).toMatchObject({
      widgetId: "widget-1",
      revision: 2,
      actionId: "choose",
      value: "option-1",
      clientActionId: "tap-1",
    });
    expect(avalonWaitingAskInput(target as never, "dismiss", "tap-2")).toEqual({
      widgetId: "widget-1",
      revision: 2,
      actionId: "dismiss",
      clientActionId: "tap-2",
    });
  });
});
