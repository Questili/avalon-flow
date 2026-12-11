import type { KinPresence } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinPresenceWhilePaused } from "./kinPausedPresence";

const line = (agentId: string, wakeupId: string | null): KinPresence =>
  ({
    agentId,
    wakeupId,
    state: "starting",
    label: "Catching up",
    startedAt: "2026-12-10T22:00:00.000Z",
    since: "2026-12-10T22:00:00.000Z",
  }) as KinPresence;

const queued = line("chief", null);
const running = line("finance", "wake-1");

describe("kinPresenceWhilePaused", () => {
  it("shows no working line for a message waiting while every agent is stopped", () => {
    const pause = { orgPaused: true, stillRunning: [], pausedAgents: new Set<string>() };
    expect(kinPresenceWhilePaused([queued, running], pause)).toEqual([]);
  });

  it("keeps the line of a turn the stop couldn't end", () => {
    const pause = { orgPaused: true, stillRunning: ["finance"], pausedAgents: new Set<string>() };
    expect(kinPresenceWhilePaused([queued, running], pause)).toEqual([running]);
  });

  it("drops a paused agent's waiting line and keeps a reply it is finishing", () => {
    const pause = {
      orgPaused: false,
      stillRunning: [],
      pausedAgents: new Set(["chief", "finance"]),
    };
    expect(kinPresenceWhilePaused([queued, running], pause)).toEqual([running]);
  });

  it("keeps a newer host's own waiting line for a paused agent, which says the truth", () => {
    const waiting = {
      ...queued,
      state: "paused",
      label: "Waiting until it's resumed",
    } as KinPresence;
    const pause = { orgPaused: false, stillRunning: [], pausedAgents: new Set(["chief"]) };
    expect(kinPresenceWhilePaused([waiting], pause)).toEqual([waiting]);
    expect(kinPresenceWhilePaused([waiting], { ...pause, orgPaused: true })).toEqual([waiting]);
  });

  it("leaves every line while nothing is stopped", () => {
    const presence = [queued, running];
    const pause = { orgPaused: false, stillRunning: [], pausedAgents: new Set<string>() };
    expect(kinPresenceWhilePaused(presence, pause)).toBe(presence);
  });
});
