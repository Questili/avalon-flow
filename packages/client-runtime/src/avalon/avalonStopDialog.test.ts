import type { AvalonAgentId, AvalonPresence, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import type { AvalonStopState } from "./avalonLive.ts";
import {
  avalonCardStopOptions,
  avalonStopDialogCopy,
  avalonStopDialogView,
  avalonStopOutcome,
  avalonStopRefusal,
} from "./avalonStopDialog.ts";

const NOW = Date.parse("2026-12-08T09:00:30.000Z");

const run = (agentId: string, wakeupId: string, startedAt: string, label: string | null) =>
  ({
    agentId: agentId as AvalonAgentId,
    wakeupId: wakeupId as AvalonWakeupId,
    state: "thinking",
    label,
    startedAt,
    since: startedAt,
  }) satisfies AvalonPresence;

const tova = run("agent-tova", "w-tova", "2026-12-08T09:00:10.000Z", "Reading the menu");
const bram = run("agent-bram", "w-bram", "2026-12-08T09:00:00.000Z", null);
const noStops = new Map<string, AvalonStopState>();

describe("avalonStopDialogView", () => {
  it("lists the runs it opened on in start order, each with what it is doing", () => {
    const view = avalonStopDialogView({
      presence: [tova, bram],
      asked: ["w-tova", "w-bram"],
      stops: noStops,
      now: NOW,
    });
    expect(view).toEqual({
      kind: "several",
      rows: [
        { agentId: "agent-bram", wakeupId: "w-bram", doing: "Thinking…", stop: "idle" },
        { agentId: "agent-tova", wakeupId: "w-tova", doing: "Reading the menu", stop: "idle" },
      ],
      stopAll: ["w-bram", "w-tova"],
    });
  });

  it("drops a run that finished and shows one agent alone", () => {
    const view = avalonStopDialogView({
      presence: [tova],
      asked: ["w-tova", "w-bram"],
      stops: noStops,
      now: NOW,
    });
    expect(view.kind).toBe("one");
  });

  it("leaves out a run that started after it opened, and says none once all are gone", () => {
    expect(
      avalonStopDialogView({ presence: [tova], asked: ["w-bram"], stops: noStops, now: NOW }),
    ).toEqual({ kind: "none" });
    expect(
      avalonStopDialogView({
        presence: [{ ...tova, state: "seen" }],
        asked: ["w-tova"],
        stops: noStops,
        now: NOW,
      }),
    ).toEqual({ kind: "none" });
  });

  it("offers Stop all only while two runs are left to stop", () => {
    const view = avalonStopDialogView({
      presence: [tova, bram],
      asked: ["w-tova", "w-bram"],
      stops: new Map([["w-bram", "stopping"]]),
      now: NOW,
    });
    expect(view.kind === "several" && view.stopAll).toBeNull();
  });
});

describe("avalonStopDialogCopy", () => {
  it("says what it does to agents and that people are untouched", () => {
    const copy = avalonStopDialogCopy();
    expect(copy.title).toBe("Stop agents in this chat?");
    expect(copy.line).toBe(
      "This only stops agents that are working in this chat. It doesn't affect people here or their messages.",
    );
    expect(copy.titleOne("Tova")).toBe("Stop Tova?");
    expect(copy.failedOne("Tova")).toBe("Couldn't stop Tova.");
  });
});

describe("avalonStopRefusal", () => {
  it("reads the host's not_allowed as a refusal with its sentence, and nothing else as one", () => {
    const sentence = "You can't do that here.";
    expect(
      avalonStopRefusal(
        AsyncResult.failure(Cause.fail({ reason: "not_allowed", message: sentence })),
      ),
    ).toEqual({ refused: sentence });
    expect(
      avalonStopRefusal(
        AsyncResult.failure(Cause.fail({ reason: "unavailable", message: "Down." })),
      ),
    ).toBeNull();
    expect(avalonStopRefusal(AsyncResult.success({ interrupted: 1, cancelled: 0 }))).toBeNull();
  });
});

describe("avalonCardStopOptions", () => {
  const options = [
    { label: "Keep going", stopsAgent: false },
    { label: "Stop", stopsAgent: true },
  ];
  it("leaves out a card's Stop where the host says this person may not", () => {
    expect(avalonCardStopOptions(options, false)).toEqual([options[0]]);
  });
  it("keeps every option where the host allows it or has not said", () => {
    expect(avalonCardStopOptions(options, true)).toEqual(options);
    expect(avalonCardStopOptions(options, undefined)).toEqual(options);
  });
});

describe("avalonStopOutcome", () => {
  it("says a group's refusal in its Stop dialog, never as a Stop that failed", () => {
    const refused = {
      refused: "You can't do that here.",
    };
    expect(avalonStopOutcome(refused, false)).toBe("refused");
    expect(avalonStopOutcome(refused, true)).toBe("failed");
    expect(avalonStopOutcome(refused, undefined)).toBe("failed");
    expect(avalonStopOutcome(true, false)).toBe("sent");
    expect(avalonStopOutcome(false, false)).toBe("failed");
  });
});
