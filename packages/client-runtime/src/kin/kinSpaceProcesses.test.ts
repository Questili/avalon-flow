import { KinRecordKey, type KinSpaceShapeInput } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinSpaceProcessAction,
  kinSpaceProcessButtons,
  kinSpaceProcessOutcome,
  kinSpaceProcessRequests,
  runKinSpaceProcessAction,
  type KinSpaceProcess,
} from "./kinSpaceProcesses.ts";

const base = {
  id: "follow-up",
  name: "Follow up quiet leads",
  rev: 3,
  summary: "Each Monday, make a task for every lead nobody has spoken to in two weeks.",
  manual: true,
} as KinSpaceProcess;
const actions = (process: KinSpaceProcess) =>
  kinSpaceProcessButtons(process).map((button) => [button.action, button.confirm?.detail ?? null]);

describe("kinSpaceProcessButtons", () => {
  it.each<[string, KinSpaceProcess, unknown]>([
    [
      "a former owner's paused workflow offers removal only",
      { ...base, status: "paused", otherMaker: "Meera", canRemoveOther: true },
      [["remove", "summary"]],
    ],
    [
      "a former owner's draft offers removal only",
      { ...base, status: "draft", otherMaker: "Meera", canRemoveOther: true },
      [["remove", "summary"]],
    ],
    [
      "a paused workflow with an archived list cannot resume",
      { ...base, status: "paused", listArchived: true },
      [["remove", "summary"]],
    ],
    [
      "a draft asks before turning on or being removed",
      { ...base, status: "draft" },
      [
        ["activate", "summary"],
        ["remove", "summary"],
      ],
    ],
    [
      "a paused one asks before resuming or being removed",
      { ...base, status: "paused" },
      [
        ["activate", "summary"],
        ["remove", "summary"],
      ],
    ],
    [
      "a paused one with waiting runs can stop them without resuming",
      { ...base, status: "paused", pending: true },
      [
        ["activate", "summary"],
        ["stop", "summary"],
        ["remove", "summary"],
      ],
    ],
    [
      "a paused one with failed steps can stop them without resuming",
      { ...base, status: "paused", canStopFailed: true },
      [
        ["activate", "summary"],
        ["stop", "summary"],
        ["remove", "summary"],
      ],
    ],
    [
      "an active one whose last run failed offers to retry that step first",
      { ...base, status: "active", retry: "manual:a:2" },
      [
        ["retry", null],
        ["run", null],
        ["pause", null],
      ],
    ],
    [
      "another owner's active workflow only offers pause",
      { ...base, status: "active", otherMaker: "Meera" },
      [["pause", null]],
    ],
    [
      "another owner's paused workflow has no controls",
      { ...base, status: "paused", otherMaker: "Meera" },
      [],
    ],
    [
      "another owner's draft has no controls",
      { ...base, status: "draft", otherMaker: "Meera" },
      [],
    ],
    [
      "an active one runs by hand and pauses without asking",
      { ...base, status: "active" },
      [
        ["run", null],
        ["pause", null],
      ],
    ],
    [
      "an active one that only runs on its own can only pause",
      { ...base, status: "active", manual: false },
      [["pause", null]],
    ],
    [
      "a pending review comes first and asks with its question",
      { ...base, status: "active", review: { run: "r1", question: "Send these 4 tasks?" } },
      [
        ["approve", "question"],
        ["decline", "question"],
        ["run", null],
        ["pause", null],
      ],
    ],
  ])("%s", (_, process, expected) => {
    expect(actions(process)).toEqual(expected);
  });
});

describe("kinSpaceProcessAction", () => {
  const reviewing = {
    ...base,
    status: "active",
    review: { run: "r1", question: "Send these 4 tasks?" },
  } as KinSpaceProcess;
  it("names the reviewed run when answering the review, and the failed step when retrying", () => {
    expect(kinSpaceProcessAction(reviewing, "approve", "q1")).toEqual({
      id: "follow-up",
      rev: 3,
      action: "approve",
      requestId: "q1",
      run: "r1",
    });
    expect(
      kinSpaceProcessAction({ ...reviewing, retry: "manual:a:2" }, "retry", "q3"),
    ).toMatchObject({ action: "retry", run: "manual:a:2" });
    expect(kinSpaceProcessAction(reviewing, "pause", "q2")).toEqual({
      id: "follow-up",
      rev: 3,
      action: "pause",
      requestId: "q2",
    });
    // Turning on says the card showed Only me, so a list shared meanwhile can't widen the yes.
    const paused = { ...base, status: "paused", onlyMe: true } as KinSpaceProcess;
    expect(kinSpaceProcessAction(paused, "activate", "q4")).toMatchObject({ onlyMe: true });
    expect(kinSpaceProcessAction(paused, "pause", "q5")).not.toHaveProperty("onlyMe");
  });
});

describe("kinSpaceProcessRequests", () => {
  const active = { ...base, status: "active" } as KinSpaceProcess;
  it("keeps one id for a press until it is settled, and a new version gets a new one", () => {
    let n = 0;
    const requests = kinSpaceProcessRequests(() => `id-${++n}`);
    expect(requests.idFor(active, "run")).toBe("id-1");
    expect(requests.idFor(active, "run")).toBe("id-1");
    expect(requests.idFor(active, "pause")).toBe("id-2");
    expect(requests.idFor({ ...active, rev: 4 }, "run")).toBe("id-3");
    requests.settle(active, "run");
    expect(requests.idFor(active, "run")).toBe("id-4");
  });
});

describe("kinSpaceProcessOutcome", () => {
  it.each<[string, Parameters<typeof kinSpaceProcessOutcome>[0], unknown]>([
    ["done", { ok: true, value: { ok: true, rev: 4, receipt: "" } }, { done: true }],
    ["the send threw", null, { done: false, problem: null, uncertain: true }],
    [
      "not sent while offline",
      { ok: false, problem: "Offline", changed: false, retry: true },
      { done: false, problem: "Offline", uncertain: true },
    ],
    [
      "refused",
      { ok: false, problem: "Not allowed", changed: false, retry: false },
      { done: false, problem: "Not allowed", uncertain: false },
    ],
    [
      "moved on since it was read",
      { ok: false, problem: "Changed", changed: true },
      { done: false, problem: "Changed", uncertain: false },
    ],
    [
      "the host answered with a problem",
      {
        ok: true,
        value: { ok: false, rev: 3, errors: [{ code: "stale", message: "It changed." }] },
      },
      { done: false, problem: "It changed.", uncertain: false },
    ],
  ])("%s", (_, out, expected) => {
    expect(kinSpaceProcessOutcome(out)).toEqual(expected);
  });
});

it("binds double taps and retries to the opened record only", async () => {
  const flow = { ...base, status: "active", manual: false, recordList: "work" } as const;
  let next = 0;
  const requests = kinSpaceProcessRequests(() => String(++next));
  const sent: KinSpaceShapeInput["processAction"][] = [];
  const tap = (key: string) =>
    runKinSpaceProcessAction(
      flow,
      "run",
      requests,
      {
        shape: async ({ processAction }) => {
          sent.push(processAction);
          return { ok: true, value: { ok: true, rev: 1, receipt: "" } };
        },
      },
      undefined,
      { key: KinRecordKey.make(key), rev: 5 },
    );
  await tap("T-1");
  await tap("T-1");
  await tap("T-2");
  expect(sent[0]).toMatchObject({ action: "run", record: { key: "T-1", rev: 5 } });
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[2]?.requestId).not.toEqual(sent[0]?.requestId);
});
