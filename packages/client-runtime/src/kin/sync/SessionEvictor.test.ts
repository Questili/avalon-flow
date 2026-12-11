import { KinChatId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { createOptimisticOutbox } from "./OptimisticOutbox.ts";
import { createScopedSyncStore } from "./ScopedSyncStore.ts";
import {
  createSessionEvictor,
  type SessionEndTarget,
  type SessionEvictorTimer,
} from "./SessionEvictor.ts";

const orgId = KinOrgId.make("invented-org");
const target: SessionEndTarget = { orgId, sessionId: "session-1", reason: "sign_out" };

/** Timers that fire only when the test says so. */
const manualTimer = () => {
  const pending = new Set<() => void>();
  const timer: SessionEvictorTimer = (run) => {
    pending.add(run);
    return () => pending.delete(run);
  };
  const fireAll = () => {
    for (const run of pending) {
      pending.delete(run);
      run();
    }
  };
  return { timer, fireAll, pending };
};

describe("createSessionEvictor", () => {
  it("runs every adapter even when one throws, rejects or stalls", async () => {
    const clock = manualTimer();
    const evictor = createSessionEvictor({ timer: clock.timer });
    const ran: Array<string> = [];
    evictor.register({ name: "memory", evict: () => void ran.push("memory") });
    evictor.register({
      name: "disk",
      evict: () => {
        throw new Error("Invented disk fault");
      },
    });
    evictor.register({ name: "push", evict: () => Promise.reject(new Error("Invented push")) });
    evictor.register({ name: "drafts", evict: () => new Promise<void>(() => {}) });
    evictor.register({
      name: "outbox",
      evict: async () => {
        ran.push("outbox");
      },
    });

    const report = evictor.evict(target);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    clock.fireAll();
    const result = await report;

    expect(ran).toEqual(["memory", "outbox"]);
    expect(result.ok).toBe(false);
    expect(result.results.map((r) => [r.name, r.outcome])).toEqual([
      ["memory", "done"],
      ["disk", "failed"],
      ["push", "failed"],
      ["drafts", "timed_out"],
      ["outbox", "done"],
    ]);
    expect(clock.pending.size).toBe(0);
  });

  it("cancels each timer once its adapter settles", async () => {
    const clock = manualTimer();
    const evictor = createSessionEvictor({ timer: clock.timer });
    evictor.register({ name: "memory", evict: () => {} });
    const result = await evictor.evict(target);
    expect(result.ok).toBe(true);
    expect(clock.pending.size).toBe(0);
  });

  it("shares one run between overlapping calls for a session, and unregisters", async () => {
    const clock = manualTimer();
    const evictor = createSessionEvictor({ timer: clock.timer });
    let runs = 0;
    const unregister = evictor.register({ name: "memory", evict: () => void runs++ });
    const first = evictor.evict(target);
    expect(evictor.evict(target)).toBe(first);
    await first;
    expect(runs).toBe(1);

    unregister();
    expect((await evictor.evict(target)).results).toEqual([]);
  });

  it("clears the store and keeps a lapsed session's unsent messages", async () => {
    const store = createScopedSyncStore<string>();
    const outbox = createOptimisticOutbox<string>();
    const ns = { orgId, sessionId: "session-1" };
    store.applyLiveSnapshot(ns, { scopeId: "chat", cursor: 1, entities: { m: { a: "Hi" } } });
    outbox.enqueue({
      clientRequestId: "c1",
      orgId,
      chatId: KinChatId.make("invented-chat"),
      authorPersonId: KinPersonId.make("invented-ana"),
      payload: "Unsent",
    });
    const evictor = createSessionEvictor({ timer: manualTimer().timer });
    evictor.register({ name: "memory", evict: (t) => store.evict(t) });
    evictor.register({ name: "outbox", evict: (t) => outbox.endSession(t.orgId, t.reason) });

    const result = await evictor.evict({ ...target, reason: "session_lapsed" });
    expect(result.ok).toBe(true);
    expect(store.getState().namespaces).toEqual({});
    expect(outbox.items().map((item) => item.state)).toEqual(["paused_auth"]);

    await evictor.evict({ ...target, reason: "removed" });
    expect(outbox.items()).toEqual([]);
  });
});
