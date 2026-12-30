// oxlint-disable effecttsgo/global-date -- Fixtures pin the outbox clock to a fixed ISO time.
import { AvalonChatId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { createAvalonOutbox, type AvalonOutboxStorage } from "./avalonOutbox.ts";
import { createAvalonSessionEnds, avalonSessionStoreAdapters } from "./avalonSessionEnd.ts";
import { AVALON_WAITING_EMPTY } from "./avalonWaiting.ts";
import { createAvalonWaiting } from "./avalonWaitingStore.ts";

const env = "env-avalon" as EnvironmentId;
const otherEnv = "env-other" as EnvironmentId;
const chat = AvalonChatId.make("invented-chat");

const memory = () => {
  let payload: string | null = null;
  const storage: AvalonOutboxStorage = {
    load: async () => payload,
    save: async (next) => void (payload = next),
  };
  return { storage, raw: () => payload };
};

/** One device: the real outbox and waiting stores on memory storage, behind one session end. */
const device = () => {
  let person: string | null = "p-ada";
  let id = 0;
  const outboxDisk = memory();
  const waitingDisk = memory();
  const registry = AtomRegistry.make();
  const outbox = createAvalonOutbox({
    registry,
    storage: outboxDisk.storage,
    send: async () => ({ _tag: "offline" }),
    identity: () => person,
    makeId: () => `client-${++id}`,
    now: () => new Date("2026-12-11T09:00:00.000Z"),
  });
  const waiting = createAvalonWaiting({
    registry,
    storage: waitingDisk.storage,
    session: "s-1",
    makeId: () => "id",
  });
  const cacheCleared: Array<string> = [];
  const ends = createAvalonSessionEnds();
  for (const adapter of avalonSessionStoreAdapters({
    outbox,
    waiting,
    afterOutbox: async (environmentId) => void cacheCleared.push(environmentId),
  })) {
    ends.register(adapter);
  }
  const write = async (environmentId: EnvironmentId, body: string) => {
    await outbox.enqueue({ environmentId, chatId: chat, body });
    waiting.write(
      { environmentId, personId: person ?? "", chatId: chat },
      {
        ...AVALON_WAITING_EMPTY,
        items: [
          {
            id: body,
            body,
            createdAt: "2026-12-11T09:00:00.000Z",
            session: "s-1",
            held: null,
            error: null,
          },
        ],
      },
    );
    await waiting.flushWrites();
  };
  const unsent = (environmentId: EnvironmentId) =>
    registry.get(outbox.chatAtom(environmentId, chat)).map((entry) => entry.body);
  const waitingFor = (environmentId: EnvironmentId, personId: string) =>
    waiting.read({ environmentId, personId, chatId: chat }).items.map((item) => item.body);
  return {
    ends,
    write,
    unsent,
    waitingFor,
    cacheCleared,
    outboxDisk,
    waitingDisk,
    signInAs: (next: string | null) => void (person = next),
  };
};

describe("avalon session ends", () => {
  it.each(["sign_out", "removed"] as const)(
    "%s sweeps the ended host's outbox, waiting messages and cache, and no other host's",
    async (reason) => {
      const phone = device();
      await phone.write(env, "Leaving words");
      await phone.write(otherEnv, "Other host");

      const report = await phone.ends.end(env, reason);
      expect(report).toMatchObject({ reason, ok: true });
      expect(phone.unsent(env)).toEqual([]);
      expect(phone.waitingFor(env, "p-ada")).toEqual([]);
      expect(phone.outboxDisk.raw()).not.toContain("Leaving words");
      expect(phone.waitingDisk.raw()).not.toContain("Leaving words");
      expect(phone.cacheCleared).toEqual([env]);
      expect(phone.unsent(otherEnv)).toEqual(["Other host"]);
      expect(phone.waitingFor(otherEnv, "p-ada")).toEqual(["Other host"]);
    },
  );

  it("keeps everything through a lapse, for the same person's return", async () => {
    const phone = device();
    await phone.write(env, "Kept");
    expect((await phone.ends.end(env, "session_lapsed")).ok).toBe(true);
    expect(phone.unsent(env)).toEqual(["Kept"]);
    expect(phone.waitingFor(env, "p-ada")).toEqual(["Kept"]);
    expect(phone.cacheCleared).toEqual([]);
  });

  it("on an identity switch drops the previous person's messages and keeps the cache", async () => {
    const phone = device();
    await phone.write(env, "Ada's words");
    phone.signInAs("p-ben");
    await phone.write(env, "Ben's words");

    await phone.ends.end(env, "sign_out", "p-ben");
    expect(phone.unsent(env)).toEqual(["Ben's words"]);
    expect(phone.waitingFor(env, "p-ada")).toEqual([]);
    expect(phone.waitingFor(env, "p-ben")).toEqual(["Ben's words"]);
    expect(phone.cacheCleared).toEqual([]);
  });

  it("wipes the ended session's chat ledger at once and starts a fresh one", () => {
    const ends = createAvalonSessionEnds();
    const before = ends.chatScope(env, chat);
    const mark = { contiguousSeq: 1, changeSeq: 1 };
    expect(before.live(mark)).toBe(true);
    let gone = 0;
    before.onGone(() => gone++);

    void ends.end(env, "removed");
    // Synchronous: nothing waits on an adapter before the feed is gone.
    expect(gone).toBe(1);
    expect(ends.chats.getState().namespaces).toEqual({});
    expect(before.live(mark)).toBe(false);
    expect(before.hydrate(mark)).toBe(false);

    const after = ends.chatScope(env, chat);
    expect(ends.namespaceOf(env)).not.toEqual({ orgId: env, sessionId: "0" });
    expect(after.live(mark)).toBe(true);
  });

  it("keeps the feed through a lapse, and a sign-out during it still ends the session", async () => {
    let release: () => void = () => {};
    const ends = createAvalonSessionEnds();
    const seen: Array<string> = [];
    ends.register({
      name: "outbox",
      evict: ({ reason }) => {
        seen.push(reason);
        if (reason === "session_lapsed") return new Promise<void>((r) => (release = r));
      },
    });
    const scope = ends.chatScope(env, chat);
    expect(scope.live({ contiguousSeq: 1, changeSeq: 1 })).toBe(true);
    const lapse = ends.end(env, "session_lapsed");
    expect(scope.live({ contiguousSeq: 2, changeSeq: 2 })).toBe(true);
    const signOut = ends.end(env, "sign_out");
    expect(scope.live({ contiguousSeq: 3, changeSeq: 3 })).toBe(false);
    release();
    await lapse;
    expect(await signOut).toMatchObject({ reason: "sign_out", sessionId: "0" });
    expect(seen).toEqual(["session_lapsed", "sign_out"]);
  });

  /** A device whose outbox step holds the first identity switch open until `release`. */
  const stalledSwitch = () => {
    const releases: Array<() => void> = [];
    const seen: Array<string> = [];
    const ends = createAvalonSessionEnds();
    ends.register({
      name: "outbox",
      evict: ({ reason, successor }) => {
        seen.push(successor === undefined ? reason : `${reason}:${successor}`);
        if (successor === "p-ben") return new Promise<void>((r) => releases.push(r));
      },
    });
    return { ends, seen, release: () => releases.forEach((r) => r()) };
  };

  it("wipes everything on a removal during an identity switch", async () => {
    const { ends, seen, release } = stalledSwitch();
    const switching = ends.end(env, "sign_out", "p-ben");
    const removed = ends.end(env, "removed");
    release();
    await switching;
    expect(await removed).toMatchObject({ reason: "removed", ok: true });
    expect(seen).toEqual(["sign_out:p-ben", "removed"]);
  });

  it("never lets a removal pass a lapse that waits behind an identity switch", async () => {
    const { ends, seen, release } = stalledSwitch();
    const switching = ends.end(env, "sign_out", "p-ben");
    const lapse = ends.end(env, "session_lapsed");
    const removed = ends.end(env, "removed");
    await Promise.resolve();
    expect(seen).toEqual(["sign_out:p-ben"]);
    release();
    await Promise.all([switching, lapse, removed]);
    expect(seen.at(-1)).toBe("removed");
    expect(seen.filter((step) => step === "removed")).toHaveLength(1);
  });

  it("never swallows a full sign-out or a second switch during an identity switch", async () => {
    const { ends, seen, release } = stalledSwitch();
    const switching = ends.end(env, "sign_out", "p-ben");
    const second = ends.end(env, "sign_out", "p-carol");
    const full = ends.end(env, "sign_out");
    release();
    await Promise.all([switching, second, full]);
    expect(seen).toEqual(["sign_out:p-ben", "sign_out:p-carol", "sign_out"]);
  });

  it("wipes a new session's chats when it ends while the last end still settles", async () => {
    const { ends, release } = stalledSwitch();
    void ends.end(env, "sign_out", "p-ben");
    const fresh = ends.chatScope(env, chat);
    expect(fresh.live({ contiguousSeq: 1, changeSeq: 1 })).toBe(true);
    let gone = 0;
    fresh.onGone(() => gone++);
    const removed = ends.end(env, "removed");
    expect(gone).toBe(1);
    expect(fresh.isGone()).toBe(true);
    expect(ends.chats.getState().namespaces).toEqual({});
    release();
    await removed;
  });

  it("ends a stream that never held anything, and tells it at once if it subscribes late", () => {
    const ends = createAvalonSessionEnds();
    const cold = ends.chatScope(env, chat);
    let gone = 0;
    cold.onGone(() => gone++);
    void ends.end(env, "removed");
    expect(gone).toBe(1);
    expect(cold.isGone()).toBe(true);
    expect(cold.hydrate({ contiguousSeq: 1, changeSeq: 1 })).toBe(false);
    let late = 0;
    cold.onGone(() => late++);
    expect(late).toBe(1);
  });

  it("lets a chat revoked earlier in the session back in only once the host answers", () => {
    const ends = createAvalonSessionEnds();
    const mark = { contiguousSeq: 1, changeSeq: 1 };
    const first = ends.chatScope(env, chat);
    const peer = ends.chatScope(env, chat);
    expect(first.live(mark)).toBe(true);
    first.revoke();
    expect(first.isGone()).toBe(true);

    const reopened = ends.chatScope(env, chat);
    expect(reopened.isGone()).toBe(false);
    // The device's copy of a revoked chat never shows before the host lets it in again.
    expect(reopened.hydrate(mark)).toBe(false);
    expect(reopened.live({ contiguousSeq: 2, changeSeq: 2 })).toBe(true);
    const current = ends.chats.getState();
    for (const old of [first, peer]) {
      expect(old.isGone()).toBe(true);
      expect(old.hydrate(mark)).toBe(false);
      expect(old.live(mark)).toBe(false);
      old.revoke();
      expect(ends.chats.getState()).toBe(current);
      expect(reopened.isGone()).toBe(false);
    }
  });
});
