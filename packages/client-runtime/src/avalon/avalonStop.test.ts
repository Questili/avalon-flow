import {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonStillRunning,
} from "@t3tools/contracts/avalonChat";
import type { AvalonOrgState } from "@t3tools/contracts/avalonLead";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_STOP,
  avalonStillRunningLine,
  avalonStopChatLine,
  avalonStopNotice,
  avalonStopReason,
  avalonStopRow,
} from "./avalonStop.ts";

const orgId = AvalonOrgId.make("ambermill");
const running: AvalonOrgState = {
  orgId,
  paused: false,
  pausedAt: null,
  pausedBy: null,
  reason: null,
};
const stopped = (
  reason: string | null,
  stillRunning?: AvalonStillRunning,
): Extract<AvalonOrgState, { paused: true }> => ({
  orgId,
  paused: true,
  pausedAt: DateTime.makeUnsafe("2026-11-20T08:30:00.000Z"),
  pausedBy: AvalonPersonId.make("rhea"),
  reason,
  ...(stillRunning === undefined ? {} : { stillRunning }),
});
const names: Readonly<Record<string, string>> = { rhea: "Rhea" };
const agentNames: Readonly<Record<string, string>> = { ledger: "Ledger", scout: "Scout" };
const row = (
  state: AvalonOrgState,
  options: Partial<
    Pick<
      Parameters<typeof avalonStopRow>[0],
      "canAct" | "busy" | "problem" | "problemIsPartialPause" | "everyAgentPaused"
    >
  > = {},
) => {
  const view = avalonStopRow({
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
  it("offers Stop all agents to an owner", () => {
    expect(row(running)).toEqual({
      _tag: "running",
      lines: [],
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
    const unnamed: AvalonOrgState = { ...stopped(""), pausedBy: AvalonPersonId.make("gone") };
    expect(row(unnamed).lines[1]).toBe("Stopped Fri, Nov 20, 2:00 PM.");
  });

  it("shows a teammate the state with no action", () => {
    expect(row(running, { canAct: false }).action).toBeNull();
    expect(row(stopped("Audit"), { canAct: false }).action).toBeNull();
  });

  it("says when it is loading or could not be read, with Try again", () => {
    const base = { canAct: true, busy: null, problem: null, nameOf: () => null };
    expect(avalonStopRow({ ...base, read: { _tag: "loading" } })).toEqual({
      _tag: "loading",
      detail: "Checking whether agents are on…",
    });
    expect(avalonStopRow({ ...base, read: { _tag: "failed", cause: null } })).toEqual({
      _tag: "failed",
      detail:
        "Couldn't check whether agents are on. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
      retry: "Try again",
    });
  });

  it("sends a reason only when one was typed", () => {
    expect(avalonStopReason("  ")).toEqual({});
    expect(avalonStopReason(" Audit ")).toEqual({ reason: "Audit" });
    expect(avalonStopReason("x".repeat(300)).reason).toHaveLength(200);
  });

  it("explains what waits, what may finish, and what carries on while stopped", () => {
    expect(AVALON_STOP.ask.detail).not.toContain("Messages wait up to a day");
    expect(AVALON_STOP.ask.detail).toContain(
      "nothing an agent prepared can be sent until you resume",
    );
    expect(AVALON_STOP.ask.detail).toContain("Something already being sent may still go out.");
    expect(AVALON_STOP.ask.detail).toContain("Your team's own messages and reminders carry on.");
  });

  it("tells everyone in a chat that agents are stopped, and owners where to resume", () => {
    expect(avalonStopChatLine(running, true)).toBeNull();
    expect(avalonStopChatLine(null, false)).toBeNull();
    expect(avalonStopChatLine(stopped(null), true)).toBe(AVALON_STOP.chat.owner);
    expect(avalonStopChatLine(stopped(null), false)).toBe(
      "All agents are stopped. Messages wait until an owner resumes them.",
    );
    // A group's line about a retired agent stays, after the stop line.
    expect(avalonStopNotice(AVALON_STOP.chat.member, "Finance was retired.")).toBe(
      "All agents are stopped. Messages wait until an owner resumes them. Finance was retired.",
    );
    expect(avalonStopNotice(null, "Finance was retired.")).toBe("Finance was retired.");
  });

  it("hides a failed press's line only while the row names what still runs", () => {
    const problem = "Avalon Flow is paused, but some running work could not be stopped. Try again.";
    // The host's read finds nothing running, or an older host doesn't say: the failure shows.
    expect(row(stopped(null), { problem })).toMatchObject({ stillRunning: null, problem });
    const running = stopped(null, { agents: [AvalonAgentId.make("ledger")], other: false });
    expect(row(running, { problem, problemIsPartialPause: true })).toMatchObject({
      stillRunning: { names: ["Ledger"] },
      problem: null,
    });
    // A failed Resume, or a press that never left the device, still says so beside the names.
    expect(row(running, { problem: "You're offline. Nothing was sent." })).toMatchObject({
      stillRunning: { names: ["Ledger"] },
      problem: "You're offline. Nothing was sent.",
    });
  });

  it("counts running agents a member may not see as other agents", () => {
    const view = row(
      stopped(null, { agents: [AvalonAgentId.make("ledger")], other: false, hiddenAgents: 2 }),
    );
    expect(view).toMatchObject({
      stillRunning: { names: ["Ledger"], unnamedAgents: 2, other: false },
    });
    if (view._tag !== "stopped" || view.stillRunning === null) throw new Error("not stopped");
    expect(avalonStillRunningLine(view.stillRunning, "en")).toBe(
      "Paused, but these are still running: Ledger and 2 other agents. Try again.",
    );
  });

  it("says what the pause state says still runs, with Try again beside Resume", () => {
    const view = row(
      stopped(null, {
        agents: [
          AvalonAgentId.make("ledger"),
          AvalonAgentId.make("scout"),
          AvalonAgentId.make("gone"),
        ],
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
      avalonStillRunningLine({ names, unnamedAgents: 0, other }, "en", undefined, true);
    expect(short(["Ledger", "Scout"], false)).toBe(
      "Paused, but these are still running: Ledger and Scout.",
    );
    expect(short([], true)).toBe("Paused, but this is still running: background work.");
  });

  it("names what still runs in one sentence, singular or plural", () => {
    const line = (names: ReadonlyArray<string>, unnamedAgents = 0, other = false) =>
      avalonStillRunningLine({ names, unnamedAgents, other }, "en");
    expect(line(["Ledger"])).toBe("Paused, but this is still running: Ledger. Try again.");
    expect(line(["Ledger", "Scout"])).toBe(
      "Paused, but these are still running: Ledger and Scout. Try again.",
    );
    expect(line(["Ledger"], 1, true)).toBe(
      "Paused, but these are still running: Ledger, another agent, and background work. Try again.",
    );
    expect(line([], 2)).toBe("Paused, but these are still running: 2 other agents. Try again.");
    expect(line([], 0, true)).toBe(
      "Paused, but this is still running: background work. Try again.",
    );
  });
});
