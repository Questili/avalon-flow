import { KinChatId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  createOptimisticOutbox,
  isOwnOutboxItem,
  OUTBOX_AUTO_TRIES,
  OUTBOX_RETRY_MAX_MS,
  outboxRetryDelay,
} from "./OptimisticOutbox.ts";

const org = KinOrgId.make("invented-org");
const otherOrg = KinOrgId.make("invented-other-org");
const chat = KinChatId.make("invented-chat");
const otherChat = KinChatId.make("invented-other-chat");
const ana = KinPersonId.make("invented-ana");
const ben = KinPersonId.make("invented-ben");

const seeded = () => {
  const outbox = createOptimisticOutbox<string>();
  outbox.enqueue({
    clientRequestId: "c1",
    orgId: org,
    chatId: chat,
    authorPersonId: ana,
    payload: "First",
  });
  outbox.enqueue({
    clientRequestId: "c2",
    orgId: org,
    chatId: chat,
    authorPersonId: ana,
    payload: "Second",
  });
  outbox.enqueue({
    clientRequestId: "c3",
    orgId: otherOrg,
    chatId: otherChat,
    authorPersonId: ana,
    payload: "Elsewhere",
  });
  return outbox;
};

const key = (clientRequestId: string, authorPersonId = ana, orgId = org) => ({
  orgId,
  authorPersonId,
  clientRequestId,
});

const statesOf = (outbox: ReturnType<typeof seeded>) =>
  Object.fromEntries(outbox.items().map((item) => [item.clientRequestId, item.state]));

describe("ordering and acks", () => {
  it("sends one at a time per author and chat, oldest first", () => {
    const outbox = seeded();
    expect(outbox.next(org, chat, ana)?.clientRequestId).toBe("c1");
    expect(outbox.markSending(key("c1"))).toBe(true);
    expect(outbox.next(org, chat, ana)).toBeUndefined();
    expect(outbox.next(otherOrg, otherChat, ana)?.clientRequestId).toBe("c3");
    expect(outbox.ack(key("c1"))).toBe(true);
    expect(outbox.next(org, chat, ana)?.clientRequestId).toBe("c2");
  });

  it("treats a repeated enqueue or ack as the same item", () => {
    const outbox = seeded();
    const first = outbox.items()[0];
    const again = outbox.enqueue({
      clientRequestId: "c1",
      orgId: org,
      chatId: chat,
      authorPersonId: ana,
      payload: "Changed",
    });
    expect(again).toBe(first);
    expect(outbox.items()).toHaveLength(3);
    expect(() =>
      outbox.enqueue({
        clientRequestId: "c1",
        orgId: org,
        chatId: otherChat,
        authorPersonId: ana,
        payload: "Moved",
      }),
    ).toThrow();
    expect(outbox.ack(key("c2"))).toBe(true);
    const after = outbox.items();
    expect(outbox.ack(key("c2"))).toBe(false);
    expect(outbox.ack(key("unknown"))).toBe(false);
    expect(outbox.items()).toBe(after);
  });

  it("keeps another person's or company's item under the same clientRequestId apart", () => {
    const outbox = seeded();
    const bens = outbox.enqueue({
      clientRequestId: "c1",
      orgId: org,
      chatId: chat,
      authorPersonId: ben,
      payload: "Ben's own",
    });
    expect(bens).toMatchObject({ authorPersonId: ben, payload: "Ben's own", state: "pending" });
    const elsewhere = outbox.enqueue({
      clientRequestId: "c1",
      orgId: otherOrg,
      chatId: otherChat,
      authorPersonId: ana,
      payload: "Other company",
    });
    expect(elsewhere.orgId).toBe(otherOrg);
    expect(outbox.items()).toHaveLength(5);

    expect(outbox.markSending(key("c1", ben))).toBe(true);
    expect(outbox.items()[0]?.state).toBe("pending");
    expect(outbox.ack(key("c1", ben))).toBe(true);
    expect(outbox.items().find((item) => item.authorPersonId === ben)).toBeUndefined();
    expect(outbox.items().filter((item) => item.clientRequestId === "c1")).toHaveLength(2);
  });

  it("lets another person send while one person's message waits on sign-in", () => {
    const outbox = seeded();
    outbox.fail(org, "session_lapsed");
    outbox.enqueue({
      clientRequestId: "b1",
      orgId: org,
      chatId: chat,
      authorPersonId: ben,
      payload: "Ben now",
    });
    expect(outbox.next(org, chat, ana)).toBeUndefined();
    expect(outbox.next(org, chat, ben)?.clientRequestId).toBe("b1");
    expect(outbox.markSending(key("b1", ben))).toBe(true);
    expect(outbox.ack(key("b1", ben))).toBe(true);
  });

  it("claims only a pending item for sending", () => {
    const outbox = seeded();
    outbox.fail(org, "session_lapsed");
    expect(outbox.markSending(key("c1"))).toBe(false);
    expect(statesOf(outbox)).toMatchObject({ c1: "paused_auth" });
    outbox.resume(org, ana);
    outbox.fail(org, "offline");
    expect(outbox.markSending(key("c1"))).toBe(false);
    expect(statesOf(outbox)).toMatchObject({ c1: "queued" });
    outbox.resume(org, ana);
    expect(outbox.markSending(key("c1"))).toBe(true);
    expect(outbox.markSending(key("c1"))).toBe(false);
    expect(statesOf(outbox)).toMatchObject({ c1: "sending" });
  });

  it("answers an ack truthfully when a listener enqueues during it", () => {
    const outbox = seeded();
    let n = 0;
    outbox.subscribe(() => {
      if (n++ > 0) return;
      for (const id of ["r1", "r2"]) {
        outbox.enqueue({
          clientRequestId: id,
          orgId: org,
          chatId: chat,
          authorPersonId: ana,
          payload: id,
        });
      }
    });
    expect(outbox.ack(key("c1"))).toBe(true);
    expect(outbox.items().map((item) => item.clientRequestId)).toEqual(["c2", "c3", "r1", "r2"]);
  });
});

describe("failures", () => {
  it("keeps the author through a socket drop, so own messages stay own", () => {
    const outbox = seeded();
    outbox.markSending(key("c1"));
    outbox.fail(org, "offline");
    expect(statesOf(outbox)).toMatchObject({ c1: "queued", c2: "queued", c3: "pending" });
    expect(outbox.next(org, chat, ana)).toBeUndefined();
    expect(outbox.items().every((item) => isOwnOutboxItem(item, ana))).toBe(true);
    expect(isOwnOutboxItem(outbox.items()[0]!, null)).toBe(false);

    outbox.resume(org, ana);
    expect(outbox.next(org, chat, ana)?.clientRequestId).toBe("c1");
  });

  it("holds a lapsed session's items for the same person's next sign-in", () => {
    const outbox = seeded();
    for (const reason of ["session_lapsed", "host_restored"] as const) {
      expect(outbox.fail(org, reason)).toEqual([]);
      expect(statesOf(outbox)).toMatchObject({ c1: "paused_auth", c2: "paused_auth" });
      outbox.fail(org, "offline");
      expect(statesOf(outbox)).toMatchObject({ c1: "paused_auth" });
      outbox.resume(org, ben);
      expect(statesOf(outbox)).toMatchObject({ c1: "paused_auth" });
      outbox.resume(org, ana);
      expect(statesOf(outbox)).toMatchObject({ c1: "pending", c2: "pending" });
    }
  });

  it("drops only that company's items on removal from the team", () => {
    const outbox = seeded();
    const dropped = outbox.fail(org, "removed_from_team");
    expect(dropped.map((item) => item.clientRequestId)).toEqual(["c1", "c2"]);
    expect(outbox.items().map((item) => item.clientRequestId)).toEqual(["c3"]);
  });
});

describe("endSession", () => {
  it("keeps items for a lapsed session and drops them for sign-out or removal", () => {
    const lapsed = seeded();
    lapsed.endSession(org, "session_lapsed");
    expect(statesOf(lapsed)).toEqual({ c1: "paused_auth", c2: "paused_auth", c3: "pending" });

    for (const reason of ["sign_out", "removed"] as const) {
      const outbox = seeded();
      outbox.endSession(org, reason);
      expect(outbox.items().map((item) => item.clientRequestId)).toEqual(["c3"]);
    }
  });

  it("notifies once per change and not for a no-op", () => {
    const outbox = seeded();
    let notified = 0;
    outbox.subscribe(() => notified++);
    outbox.fail(org, "session_lapsed");
    outbox.fail(org, "session_lapsed");
    expect(notified).toBe(1);
  });
});

describe("terminal and retryable failures", () => {
  it("fails a refused item for good without holding the author's next one", () => {
    const outbox = seeded();
    expect(outbox.markSending(key("c1"))).toBe(true);
    outbox.reject(key("c1"), "not_allowed");
    expect(outbox.items()[0]).toMatchObject({ state: "failed", failure: "not_allowed" });
    expect(outbox.next(org, chat, ana)?.clientRequestId).toBe("c2");
    // Going offline, lapsing or resuming never brings it back on its own.
    outbox.fail(org, "offline");
    outbox.endSession(org, "session_lapsed");
    outbox.resume(org, ana);
    expect(statesOf(outbox).c1).toBe("failed");
    expect(outbox.next(org, chat, ana)?.clientRequestId).toBe("c2");

    outbox.retry(key("c1"));
    expect(outbox.items()[0]).not.toHaveProperty("failure");
    expect(outbox.next(org, chat, ana)?.clientRequestId).toBe("c1");
  });

  it("retries a transient failure with a bounded backoff, then waits for Try again", () => {
    const outbox = seeded();
    const waits: Array<number | null> = [];
    for (let tries = 0; tries < OUTBOX_AUTO_TRIES; tries++) {
      expect(outbox.next(org, chat, ana)?.clientRequestId).toBe("c1");
      outbox.markSending(key("c1"));
      waits.push(outbox.release(key("c1")));
    }
    expect(waits).toEqual([5_000, 10_000, null]);
    expect(statesOf(outbox).c1).toBe("queued");
    // Stopped, it holds its place: the author's order is kept, and nothing spins.
    expect(outbox.next(org, chat, ana)).toBeUndefined();
    expect(outbox.release(key("c1"))).toBeNull();

    outbox.retry(key("c1"));
    expect(outbox.items()[0]).toMatchObject({ state: "pending" });
    expect(outbox.items()[0]).not.toHaveProperty("tries");
    expect(outboxRetryDelay(50)).toBe(OUTBOX_RETRY_MAX_MS);
  });

  it("starts the tries over when the author's session comes back", () => {
    const outbox = seeded();
    for (let tries = 0; tries < OUTBOX_AUTO_TRIES; tries++) {
      outbox.markSending(key("c1"));
      outbox.release(key("c1"));
    }
    outbox.resume(org, ana);
    outbox.markSending(key("c1"));
    expect(outbox.release(key("c1"))).toBe(5_000);
  });

  it("holds a retried earlier item while a later one is with the host", () => {
    const outbox = seeded();
    outbox.markSending(key("c1"));
    outbox.reject(key("c1"), "not_allowed");
    expect(outbox.markSending(key("c2"))).toBe(true);
    outbox.retry(key("c1"));
    expect(outbox.next(org, chat, ana)).toBeUndefined();
    outbox.ack(key("c2"));
    expect(outbox.next(org, chat, ana)?.clientRequestId).toBe("c1");
  });

  it("starts a waiting retry's count over on Try again or a new session", () => {
    const outbox = seeded();
    outbox.markSending(key("c1"));
    outbox.release(key("c1"));
    expect(outbox.items()[0]).toMatchObject({ state: "pending", tries: 1 });
    outbox.retry(key("c1"));
    expect(outbox.items()[0]).not.toHaveProperty("tries");
    outbox.markSending(key("c1"));
    outbox.release(key("c1"));
    outbox.resume(org, ana);
    expect(outbox.items()[0]).not.toHaveProperty("tries");
  });
});
