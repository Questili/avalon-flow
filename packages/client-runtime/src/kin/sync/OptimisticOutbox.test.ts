import { KinChatId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { createOptimisticOutbox, isOwnOutboxItem } from "./OptimisticOutbox.ts";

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

const statesOf = (outbox: ReturnType<typeof seeded>) =>
  Object.fromEntries(outbox.items().map((item) => [item.clientRequestId, item.state]));

describe("ordering and acks", () => {
  it("sends one at a time per chat, oldest first", () => {
    const outbox = seeded();
    expect(outbox.next(chat)?.clientRequestId).toBe("c1");
    outbox.markSending("c1");
    expect(outbox.next(chat)).toBeUndefined();
    expect(outbox.next(otherChat)?.clientRequestId).toBe("c3");
    expect(outbox.ack("c1")).toBe(true);
    expect(outbox.next(chat)?.clientRequestId).toBe("c2");
  });

  it("treats a repeated enqueue or ack as the same item", () => {
    const outbox = seeded();
    const again = outbox.enqueue({
      clientRequestId: "c1",
      orgId: org,
      chatId: chat,
      authorPersonId: ben,
      payload: "Changed",
    });
    expect(again).toMatchObject({ authorPersonId: ana, payload: "First" });
    expect(outbox.items()).toHaveLength(3);
    expect(outbox.ack("c2")).toBe(true);
    const after = outbox.items();
    expect(outbox.ack("c2")).toBe(false);
    expect(outbox.ack("unknown")).toBe(false);
    expect(outbox.items()).toBe(after);
  });
});

describe("failures", () => {
  it("keeps the author through a socket drop, so own messages stay own", () => {
    const outbox = seeded();
    outbox.markSending("c1");
    outbox.fail(org, "offline");
    expect(statesOf(outbox)).toMatchObject({ c1: "queued", c2: "queued", c3: "pending" });
    expect(outbox.next(chat)).toBeUndefined();
    expect(outbox.items().every((item) => isOwnOutboxItem(item, ana))).toBe(true);
    expect(isOwnOutboxItem(outbox.items()[0]!, null)).toBe(false);

    outbox.resume(org, ana);
    expect(outbox.next(chat)?.clientRequestId).toBe("c1");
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
