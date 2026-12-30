import type { AvalonChatSummary, AvalonPresence } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { avalonPausedLineAgent, avalonPresenceWhilePaused } from "./avalonPausedPresence";

const line = (agentId: string, wakeupId: string | null): AvalonPresence =>
  ({
    agentId,
    wakeupId,
    state: "starting",
    label: "Catching up",
    startedAt: "2026-12-10T22:00:00.000Z",
    since: "2026-12-10T22:00:00.000Z",
  }) as AvalonPresence;

const queued = line("chief", null);
const running = line("finance", "wake-1");

describe("avalonPresenceWhilePaused", () => {
  it("shows no working line for a message waiting while every agent is stopped", () => {
    const pause = { orgPaused: true, stillRunning: [], pausedAgents: new Set<string>() };
    expect(avalonPresenceWhilePaused([queued, running], pause)).toEqual([]);
  });

  it("keeps the line of a turn the stop couldn't end", () => {
    const pause = { orgPaused: true, stillRunning: ["finance"], pausedAgents: new Set<string>() };
    expect(avalonPresenceWhilePaused([queued, running], pause)).toEqual([running]);
  });

  it("drops a paused agent's waiting line and keeps a reply it is finishing", () => {
    const pause = {
      orgPaused: false,
      stillRunning: [],
      pausedAgents: new Set(["chief", "finance"]),
    };
    expect(avalonPresenceWhilePaused([queued, running], pause)).toEqual([running]);
  });

  it("keeps a newer host's own waiting line for a paused agent, which says the truth", () => {
    const waiting = {
      ...queued,
      state: "paused",
      label: "Waiting until it's resumed",
    } as AvalonPresence;
    const pause = { orgPaused: false, stillRunning: [], pausedAgents: new Set(["chief"]) };
    expect(avalonPresenceWhilePaused([waiting], pause)).toEqual([waiting]);
    expect(avalonPresenceWhilePaused([waiting], { ...pause, orgPaused: true })).toEqual([waiting]);
  });

  it("leaves every line while nothing is stopped", () => {
    const presence = [queued, running];
    const pause = { orgPaused: false, stillRunning: [], pausedAgents: new Set<string>() };
    expect(avalonPresenceWhilePaused(presence, pause)).toBe(presence);
  });
});

describe("avalonPausedLineAgent", () => {
  const direct = {
    kind: "direct",
    members: [
      { leftAt: null, principal: { _tag: "person", personId: "p-1" } },
      { leftAt: null, principal: { _tag: "agent", agentId: "finance" } },
    ],
  } as unknown as Pick<AvalonChatSummary, "kind" | "members">;
  const pause = { orgPaused: false, stillRunning: [], pausedAgents: new Set(["finance"]) };

  it("names the direct chat's paused agent", () => {
    expect(avalonPausedLineAgent({ summary: direct, pause, name: "Finance" })).toEqual({
      agentId: "finance",
      name: "Finance",
    });
  });

  it("draws no line while the agent's name isn't known, never \" is paused.\"", () => {
    expect(avalonPausedLineAgent({ summary: direct, pause, name: null })).toBeNull();
  });

  it("draws none during a company stop or for an agent that isn't paused", () => {
    expect(
      avalonPausedLineAgent({
        summary: direct,
        pause: { ...pause, orgPaused: true },
        name: "Finance",
      }),
    ).toBeNull();
    expect(
      avalonPausedLineAgent({
        summary: direct,
        pause: { ...pause, pausedAgents: new Set<string>() },
        name: "Finance",
      }),
    ).toBeNull();
  });
});
