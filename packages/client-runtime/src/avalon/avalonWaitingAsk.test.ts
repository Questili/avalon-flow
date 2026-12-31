// oxlint-disable effecttsgo/global-date -- Days are read on the device clock, so fixtures use local dates.
import type { AvalonWaitingItem } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { avalonWaitingAskInput, avalonWaitingAskView } from "./avalonWaitingAsk.ts";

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
  it("says plainly when nothing happens without them, and is absent for other items", () => {
    const view = avalonWaitingAskView(
      item({
        agent: "Finance",
        default: null,
        by: new Date(2026, 10, 17, 19, 30).toISOString(),
        revision: 2,
        options,
      }),
    );
    expect(view?.line).toBe("Finance won't act on this without you.");
    expect(avalonWaitingAskView(item(undefined))).toBeNull();
  });

  it("a waiting row carries the host's status line", () => {
    const by = new Date(2026, 10, 16, 8, 0).toISOString();
    const row = {
      ...item({ agent: "Finance", default: null, by, revision: 1, options }),
      askId: "ask-14",
      status: "Owners",
    } as AvalonWaitingItem;
    expect(avalonWaitingAskView(row)?.status).toBe("Owners");
    expect(avalonWaitingAskView(item(undefined))).toBeNull();
    const plain = avalonWaitingAskView(
      item({ agent: "Finance", default: null, by, revision: 1, options }),
    );
    expect(plain?.status).toBeNull();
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
