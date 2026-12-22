import { describe, expect, it, vi } from "vite-plus/test";

import { createAvalonPendingGuard } from "./avalonPendingGuard.ts";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createAvalonPendingGuard", () => {
  it("blocks synchronous re-entrant calls while a single action is in flight", async () => {
    const guard = createAvalonPendingGuard();
    const listener = vi.fn();
    const unsubscribe = guard.subscribe(listener);
    const first = deferred<string>();
    const secondTask = vi.fn(async () => "second");

    const p1 = guard.run(() => first.promise);
    expect(guard.isBusy()).toBe(true);
    expect(guard.getSnapshot().size).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);

    const p2 = guard.run(secondTask);
    expect(secondTask).not.toHaveBeenCalled();
    await expect(p2).resolves.toBeUndefined();

    first.resolve("first");
    await expect(p1).resolves.toBe("first");
    expect(guard.isBusy()).toBe(false);
    expect(guard.getSnapshot().size).toBe(0);
    expect(listener).toHaveBeenCalledTimes(2);

    await expect(guard.run(secondTask)).resolves.toBe("second");
    expect(secondTask).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("blocks re-entrant triggers per key while allowing distinct keys in parallel", async () => {
    const guard = createAvalonPendingGuard();
    const taskA = deferred<string>();
    const taskB = deferred<string>();
    const duplicateA = vi.fn(async () => "dup-a");

    const pA = guard.runKey("a", () => taskA.promise);
    const pB = guard.runKey("b", () => taskB.promise);
    const pDup = guard.runKey("a", duplicateA);

    expect(guard.isBusy()).toBe(true);
    expect(guard.isBusy("a")).toBe(true);
    expect(guard.isBusy("b")).toBe(true);
    expect(guard.isBusy("c")).toBe(false);
    expect(duplicateA).not.toHaveBeenCalled();
    await expect(pDup).resolves.toBeUndefined();

    taskA.resolve("done-a");
    await expect(pA).resolves.toBe("done-a");
    expect(guard.isBusy("a")).toBe(false);
    expect(guard.isBusy("b")).toBe(true);
    expect(guard.isBusy()).toBe(true);

    taskB.resolve("done-b");
    await expect(pB).resolves.toBe("done-b");
    expect(guard.isBusy()).toBe(false);
  });

  it("clears pending state after async rejections and synchronous throws", async () => {
    const guard = createAvalonPendingGuard();

    await expect(
      guard.run(async () => {
        throw new Error("async boom");
      }),
    ).rejects.toThrow("async boom");
    expect(guard.isBusy()).toBe(false);

    await expect(
      guard.runKey("k1", () => {
        throw new Error("sync boom");
      }),
    ).rejects.toThrow("sync boom");
    expect(guard.isBusy("k1")).toBe(false);
    expect(guard.isBusy()).toBe(false);

    await expect(guard.runKey("k1", async () => "recovered")).resolves.toBe("recovered");
  });
});
