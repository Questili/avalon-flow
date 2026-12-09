import {
  EnvironmentId,
  ProjectId,
  type PullRequestFilesViewedResult,
  type PullRequestRef,
} from "@t3tools/contracts";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  countViewedFiles,
  createFilesViewedAnswerListeners,
  createFilesViewedStore,
  isFileViewed,
  isStaleViewedState,
  revertFileViewedOverlay,
  settleFileViewedOverlay,
  toFileViewedStates,
  type FilesViewedStoreDeps,
  type FilesViewedTarget,
} from "./pullRequestFilesViewed.ts";

const NOTHING_PENDING: ReadonlySet<string> = new Set();
const NOTHING_ANSWERED: ReadonlySet<string> = new Set();

const states = toFileViewedStates({
  files: [
    { path: "a.ts", state: "viewed" },
    { path: "b.ts", state: "unviewed" },
    { path: "c.ts", state: "dismissed" },
  ],
  truncated: false,
});

describe("isFileViewed", () => {
  it("shows the press ahead of the host's answer", () => {
    const overlay = new Map([
      ["a.ts", false],
      ["b.ts", true],
      ["unloaded.ts", true],
    ]);
    expect(isFileViewed("b.ts", states, overlay)).toBe(true);
    expect(isFileViewed("a.ts", states, overlay)).toBe(false);
    expect(countViewedFiles(states, overlay)).toBe(2);
    expect(isStaleViewedState(states?.get("c.ts"))).toBe(true);
    expect(isStaleViewedState(states?.get("a.ts"))).toBe(false);
  });
});

describe("settleFileViewedOverlay", () => {
  it("drops a press the host has caught up on", () => {
    const settled = settleFileViewedOverlay(
      new Map([["a.ts", true]]),
      states,
      NOTHING_PENDING,
      NOTHING_ANSWERED,
    );
    expect(settled.size).toBe(0);
  });

  it("keeps a press the host cannot have heard yet", () => {
    const overlay = new Map([["a.ts", false]]);
    const settled = settleFileViewedOverlay(overlay, states, new Set(["a.ts"]), NOTHING_ANSWERED);
    expect(settled.get("a.ts")).toBe(false);
  });
});

describe("revertFileViewedOverlay", () => {
  const batch = [
    { path: "a.ts", viewed: true },
    { path: "b.ts", viewed: false },
  ];
  const both = new Set(["a.ts", "b.ts"]);

  it("puts the checkbox back to the host's answer for everything the request answers for", () => {
    const overlay = new Map([
      ["a.ts", true],
      ["b.ts", false],
    ]);
    expect(revertFileViewedOverlay(overlay, batch, both).size).toBe(0);
  });
});

const reference = (number: number): PullRequestRef => ({
  projectId: ProjectId.make("project"),
  repository: "t3/code",
  number,
});

const first: FilesViewedTarget = {
  environmentId: EnvironmentId.make("files-viewed"),
  reference: reference(1),
};
const second: FilesViewedTarget = { ...first, reference: reference(2) };
const otherEnv: FilesViewedTarget = {
  environmentId: EnvironmentId.make("other-env"),
  reference: reference(1),
};

const answer = (viewed: boolean): PullRequestFilesViewedResult => ({
  files: [{ path: "a.ts", state: viewed ? "viewed" : "unviewed" }],
  truncated: false,
});

function setup(initial: PullRequestFilesViewedResult | null = answer(false)) {
  vi.useFakeTimers();
  const answers = new Map<string, (answer: PullRequestFilesViewedResult | null) => void>();
  const settles: Array<(result: AsyncResult.AsyncResult<unknown, unknown>) => void> = [];
  const send = vi.fn<FilesViewedStoreDeps["send"]>(
    () =>
      new Promise((resolve) => {
        settles.push((result) => resolve(result as never));
      }),
  );
  const refresh = vi.fn();
  const reportFailure = vi.fn<FilesViewedStoreDeps["reportFailure"]>();
  const store = createFilesViewedStore({
    flushDelayMs: 400,
    subscribeAnswers: (target, onAnswer) => {
      const key = String(target.reference.number);
      answers.set(key, onAnswer);
      onAnswer(initial);
      return () => answers.delete(key);
    },
    send,
    refresh,
    reportFailure,
  });
  const answerFor = (target: FilesViewedTarget, next: PullRequestFilesViewedResult | null) =>
    answers.get(String(target.reference.number))?.(next);
  return {
    store,
    send,
    refresh,
    reportFailure,
    settles,
    answerFor,
    answers,
    [Symbol.dispose]: () => vi.useRealTimers(),
  };
}

describe("createFilesViewedStore", () => {
  it("batches presses and holds them until a read that could have seen them", async () => {
    const unchanged = { files: [{ path: "a.ts", state: "dismissed" as const }], truncated: false };
    using t = setup(unchanged);
    const scope = t.store.scope(first);
    const release = scope.subscribe(() => {});
    scope.setViewed("a.ts", true, "shown-a");
    expect(scope.getSnapshot().get("a.ts")).toBe(true);
    await vi.advanceTimersByTimeAsync(400);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send.mock.calls[0]?.[1]).toEqual([
      { path: "a.ts", viewed: true, revision: "shown-a" },
    ]);

    t.settles[0]?.(AsyncResult.success(undefined));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.refresh).toHaveBeenCalledWith(first);
    expect(scope.getSnapshot().get("a.ts")).toBe(true);

    // A push landed between the write and the next read: the host's answer wins.
    t.answerFor(first, unchanged);
    expect(scope.getSnapshot().size).toBe(0);
    release();
  });

  it("coalesces rapid presses across multiple files within 400ms into one batch", async () => {
    using t = setup();
    const scope = t.store.scope(first);
    const release = scope.subscribe(() => {});
    scope.setViewed("a.ts", true, "rev-a");
    await vi.advanceTimersByTimeAsync(200);
    scope.setViewed("b.ts", true, "rev-b");
    await vi.advanceTimersByTimeAsync(200);
    expect(t.send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send.mock.calls[0]?.[1]).toEqual([
      { path: "a.ts", viewed: true, revision: "rev-a" },
      { path: "b.ts", viewed: true, revision: "rev-b" },
    ]);
    release();
  });

  it("puts a failed press back and reports failure details", async () => {
    using t = setup();
    const scope = t.store.scope(first);
    const release = scope.subscribe(() => {});
    scope.setViewed("a.ts", true);
    await vi.advanceTimersByTimeAsync(400);
    const failure = AsyncResult.failure(Cause.fail("nope"));
    t.settles[0]?.(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(scope.getSnapshot().size).toBe(0);
    expect(t.reportFailure).toHaveBeenCalledTimes(1);
    expect(t.reportFailure).toHaveBeenCalledWith({ target: first, result: failure });
    expect(t.refresh).toHaveBeenCalledWith(first);
    release();
  });

  it("reverts only failed paths without a newer queued press", async () => {
    using t = setup();
    const scope = t.store.scope(first);
    const release = scope.subscribe(() => {});
    scope.setViewed("a.ts", true);
    scope.setViewed("b.ts", true);
    await vi.advanceTimersByTimeAsync(400);

    // Queue a newer press for a.ts while the first batch is still in flight.
    scope.setViewed("a.ts", false);
    t.settles[0]?.(AsyncResult.failure(Cause.fail("offline")));
    await vi.advanceTimersByTimeAsync(0);

    expect(scope.getSnapshot().get("a.ts")).toBe(false);
    expect(scope.getSnapshot().has("b.ts")).toBe(false);
    expect(t.reportFailure).toHaveBeenCalledTimes(1);
    release();
  });

  it("sends the last presses to the scope being left, and ignores their answer", async () => {
    using t = setup();
    const left = t.store.scope(first);
    const releaseLeft = left.subscribe(() => {});
    left.setViewed("a.ts", true);
    releaseLeft();
    const entered = t.store.scope(second);
    const releaseEntered = entered.subscribe(() => {});

    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send.mock.calls[0]?.[0]).toEqual(first);
    expect(t.answers.has("1")).toBe(false);
    expect(left.getSnapshot().size).toBe(0);

    t.settles[0]?.(AsyncResult.failure(Cause.fail("nope")));
    await vi.advanceTimersByTimeAsync(400);
    expect(t.reportFailure).not.toHaveBeenCalled();
    expect(t.refresh).toHaveBeenCalledWith(first);
    expect(t.send).toHaveBeenCalledTimes(1);
    releaseEntered();
  });
});

describe("createFilesViewedAnswerListeners", () => {
  it("notifies only matching environment and reference subscribers until unsubscribed", () => {
    const listeners = createFilesViewedAnswerListeners();
    const onFirst = vi.fn();
    const onOtherEnv = vi.fn();
    const releaseFirst = listeners.subscribe(first, onFirst);
    const releaseOther = listeners.subscribe(otherEnv, onOtherEnv);

    const next = answer(true);
    listeners.notify(first, next);
    expect(onFirst).toHaveBeenCalledWith(next);
    expect(onOtherEnv).not.toHaveBeenCalled();

    releaseFirst();
    listeners.notify(first, answer(false));
    expect(onFirst).toHaveBeenCalledTimes(1);
    releaseOther();
  });
});
