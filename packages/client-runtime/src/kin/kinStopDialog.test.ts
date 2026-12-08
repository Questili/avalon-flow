import type { KinAgentId, KinPresence, KinWakeupId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { KinStopState } from "./kinLive.ts";
import { kinStopDialogCopy, kinStopDialogView } from "./kinStopDialog.ts";

const NOW = Date.parse("2026-12-08T09:00:30.000Z");

const run = (agentId: string, wakeupId: string, startedAt: string, label: string | null) =>
  ({
    agentId: agentId as KinAgentId,
    wakeupId: wakeupId as KinWakeupId,
    state: "thinking",
    label,
    startedAt,
    since: startedAt,
  }) satisfies KinPresence;

const tova = run("agent-tova", "w-tova", "2026-12-08T09:00:10.000Z", "Reading the menu");
const bram = run("agent-bram", "w-bram", "2026-12-08T09:00:00.000Z", null);
const noStops = new Map<string, KinStopState>();

describe("kinStopDialogView", () => {
  it("lists the runs it opened on in start order, each with what it is doing", () => {
    const view = kinStopDialogView({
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
    const view = kinStopDialogView({
      presence: [tova],
      asked: ["w-tova", "w-bram"],
      stops: noStops,
      now: NOW,
    });
    expect(view.kind).toBe("one");
  });

  it("leaves out a run that started after it opened, and says none once all are gone", () => {
    expect(
      kinStopDialogView({ presence: [tova], asked: ["w-bram"], stops: noStops, now: NOW }),
    ).toEqual({ kind: "none" });
    expect(
      kinStopDialogView({
        presence: [{ ...tova, state: "seen" }],
        asked: ["w-tova"],
        stops: noStops,
        now: NOW,
      }),
    ).toEqual({ kind: "none" });
  });

  it("offers Stop all only while two runs are left to stop", () => {
    const view = kinStopDialogView({
      presence: [tova, bram],
      asked: ["w-tova", "w-bram"],
      stops: new Map([["w-bram", "stopping"]]),
      now: NOW,
    });
    expect(view.kind === "several" && view.stopAll).toBeNull();
  });
});

describe("kinStopDialogCopy", () => {
  it("says what it does to agents and that people are untouched", () => {
    const copy = kinStopDialogCopy();
    expect(copy.title).toBe("Stop agents in this chat?");
    expect(copy.line).toBe(
      "This only stops agents that are working in this chat. It doesn't affect people here or their messages.",
    );
    expect(copy.titleOne("Tova")).toBe("Stop Tova?");
    expect(copy.failedOne("Tova")).toBe("Couldn't stop Tova.");
  });
});
