import {
  KinAgentId,
  KinChatError,
  KinOrgId,
  KinPersonId,
  type KinOrgState,
  type KinStillRunning,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_STOP,
  kinPauseLeftRunning,
  kinStillRunningLine,
  kinStopChatLine,
  kinStopNotice,
  kinStopReason,
  kinStopRow,
} from "./kinStop.ts";

const orgId = KinOrgId.make("ambermill");
const running: KinOrgState = {
  orgId,
  paused: false,
  pausedAt: null,
  pausedBy: null,
  reason: null,
};
const stopped = (
  reason: string | null,
  stillRunning?: KinStillRunning,
): Extract<KinOrgState, { paused: true }> => ({
  orgId,
  paused: true,
  pausedAt: DateTime.makeUnsafe("2026-11-20T08:30:00.000Z"),
  pausedBy: KinPersonId.make("rhea"),
  reason,
  ...(stillRunning === undefined ? {} : { stillRunning }),
});
const names: Readonly<Record<string, string>> = { rhea: "Rhea" };
const agentNames: Readonly<Record<string, string>> = { ledger: "Ledger", scout: "Scout" };
const row = (
  state: KinOrgState,
  options: Partial<
    Pick<Parameters<typeof kinStopRow>[0], "canAct" | "busy" | "problem" | "everyAgentPaused">
  > = {},
) => {
  const view = kinStopRow({
    read: { _tag: "ready", value: state, stale: false },
    canAct: true,
    busy: null,
    problem: null,
    nameOf: (personId) => names[personId] ?? null,
    nameOfAgent: (agentId) => agentNames[agentId] ?? null,
    // Fixed, so the words are the same in every device zone.
    timeZone: "Asia/Kolkata",
    ...options,
  });
  if (view._tag !== "running" && view._tag !== "stopped") throw new Error(view._tag);
  return view;
};

describe("the company stop switch", () => {
  it("says agents are working and offers Stop all agents to an owner", () => {
    expect(row(running)).toEqual({
      _tag: "running",
      lines: ["Agents are working."],
      reason: null,
      action: { kind: "stop", label: "Stop all agents", busy: false },
      problem: null,
    });
    expect(row(running, { busy: "stop" })).toMatchObject({
      action: { kind: "stop", label: "Stopping…", busy: true },
    });
    expect(row(running, { problem: "This device isn't allowed to change this." }).problem).toBe(
      "This device isn't allowed to change this.",
    );
  });

  it("says Paused, not working, while every agent is paused on its own", () => {
    expect(row(running, { everyAgentPaused: true })).toMatchObject({
      _tag: "running",
      lines: ["Paused"],
      action: { kind: "stop", label: "Stop all agents", busy: false },
    });
    expect(row(stopped(null), { everyAgentPaused: true }).lines[0]).toBe("All agents are stopped.");
  });

  it("says who stopped it, when, and why, and offers Resume", () => {
    expect(row(stopped("Checking a wrong invoice "))).toEqual({
      _tag: "stopped",
      lines: ["All agents are stopped.", "Stopped by Rhea, Fri, Nov 20, 2:00 PM."],
      reason: "Reason: Checking a wrong invoice",
      stillRunning: null,
      retry: null,
      action: { kind: "resume", label: "Resume", busy: false },
      problem: null,
    });
    expect(row(stopped(null), { busy: "resume" })).toMatchObject({
      reason: null,
      action: { kind: "resume", label: "Resuming…", busy: true },
    });
    // Someone no longer in the company's list: the time still shows, without a name.
    const unnamed: KinOrgState = { ...stopped(""), pausedBy: KinPersonId.make("gone") };
    expect(row(unnamed).lines[1]).toBe("Stopped Fri, Nov 20, 2:00 PM.");
  });

  it("shows a teammate the state with no action", () => {
    expect(row(running, { canAct: false }).action).toBeNull();
    expect(row(stopped("Audit"), { canAct: false }).action).toBeNull();
  });

  it("says when it is loading or could not be read, with Try again", () => {
    const base = { canAct: true, busy: null, problem: null, nameOf: () => null };
    expect(kinStopRow({ ...base, read: { _tag: "loading" } })).toEqual({
      _tag: "loading",
      detail: "Checking whether agents are working…",
    });
    expect(kinStopRow({ ...base, read: { _tag: "failed", cause: null } })).toEqual({
      _tag: "failed",
      detail:
        "Couldn't check whether agents are working. Check your connection to the server and try again.",
      retry: "Try again",
    });
  });

  it("sends a reason only when one was typed", () => {
    expect(kinStopReason("  ")).toEqual({});
    expect(kinStopReason(" Audit ")).toEqual({ reason: "Audit" });
    expect(kinStopReason("x".repeat(300)).reason).toHaveLength(200);
  });

  it("tells everyone in a chat that agents are stopped, and owners where to resume", () => {
    expect(kinStopChatLine(running, true)).toBeNull();
    expect(kinStopChatLine(null, false)).toBeNull();
    expect(kinStopChatLine(stopped(null), true)).toBe(KIN_STOP.chat.owner);
    expect(kinStopChatLine(stopped(null), false)).toBe(
      "All agents are stopped. Messages wait until an owner resumes them.",
    );
    // A group's line about a retired agent stays, after the stop line.
    expect(kinStopNotice(KIN_STOP.chat.member, "Finance was retired.")).toBe(
      "All agents are stopped. Messages wait until an owner resumes them. Finance was retired.",
    );
    expect(kinStopNotice(null, "Finance was retired.")).toBe("Finance was retired.");
  });

  it("drops the failure line only for a host that tracks what still runs", () => {
    const left = { agents: [KinAgentId.make("ledger")], other: false };
    const message = "Avalon Flow is paused, but some running work could not be stopped. Try again.";
    expect(
      kinPauseLeftRunning(new KinChatError({ reason: "unavailable", message, stillRunning: left })),
    ).toBe(true);
    // An older host leaves it out: the row keeps today's line.
    expect(kinPauseLeftRunning(new KinChatError({ reason: "unavailable", message }))).toBe(false);
    expect(kinPauseLeftRunning(new Error("socket closed"))).toBe(false);
  });

  it("says what the pause state says still runs, with Try again beside Resume", () => {
    const view = row(
      stopped(null, {
        agents: [KinAgentId.make("ledger"), KinAgentId.make("scout"), KinAgentId.make("gone")],
        other: true,
      }),
    );
    expect(view).toMatchObject({
      _tag: "stopped",
      stillRunning: { names: ["Ledger", "Scout"], unnamedAgents: 1, other: true },
      retry: { busy: false, trying: false },
      action: { kind: "resume", label: "Resume", busy: false },
    });
    const some = { agents: [], other: true };
    expect(row(stopped(null, some), { busy: "stop" })).toMatchObject({
      retry: { busy: true, trying: true },
      action: { busy: true },
    });
    // Nobody who can't pause is offered to try again.
    expect(row(stopped(null, some), { canAct: false })).toMatchObject({
      retry: null,
      action: null,
    });
    // Nothing still runs: all stopped, Resume alone.
    expect(row(stopped(null))).toMatchObject({ stillRunning: null, retry: null });
  });

  it("says it in a chat's line too, short, while anything still runs", () => {
    const short = (names: ReadonlyArray<string>, other: boolean) =>
      kinStillRunningLine({ names, unnamedAgents: 0, other }, "en", undefined, true);
    expect(short(["Ledger", "Scout"], false)).toBe(
      "Paused, but these are still running: Ledger and Scout.",
    );
    expect(short([], true)).toBe("Paused, but this is still running: background work.");
  });

  it("names what still runs in one sentence, singular or plural", () => {
    const line = (names: ReadonlyArray<string>, unnamedAgents = 0, other = false) =>
      kinStillRunningLine({ names, unnamedAgents, other }, "en");
    expect(line(["Ledger"])).toBe("Paused, but this is still running: Ledger. Try again.");
    expect(line(["Ledger", "Scout"])).toBe(
      "Paused, but these are still running: Ledger and Scout. Try again.",
    );
    expect(line(["Ledger"], 1, true)).toBe(
      "Paused, but these are still running: Ledger, another agent, and background work. Try again.",
    );
    expect(line([], 2)).toBe("Paused, but this is still running: 2 other agents. Try again.");
    expect(line([], 0, true)).toBe(
      "Paused, but this is still running: background work. Try again.",
    );
  });
});
