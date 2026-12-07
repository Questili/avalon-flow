import { describe, expect, it } from "vite-plus/test";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import { kinChatQuiet } from "./kinChatQuiet.ts";
import { applyKinChatEvent, emptyKinChat, type KinChatState } from "./kinInboxModel.ts";
import type { KinSynced } from "./kinStreams.ts";
import type { KinChatStreamEvent } from "@t3tools/contracts";

type ChatResult = AsyncResult.AsyncResult<KinSynced<KinChatState>, unknown> | null;

const synced = (value: KinChatState, savedAt: string): ChatResult =>
  AsyncResult.success({ value, live: true, savedAt });

describe("kinChatQuiet", () => {
  it("keeps typing and read marks from waking the feed, and only those wake the peers", () => {
    const registry = AtomRegistry.make();
    const source = Atom.make<ChatResult>(synced(emptyKinChat, "2026-12-08T10:00:00.000Z"));
    const { feed, peers } = kinChatQuiet(source);
    let feedWakes = 0;
    let peerWakes = 0;
    registry.subscribe(feed, () => (feedWakes += 1));
    registry.subscribe(peers, () => (peerWakes += 1));
    let state = emptyKinChat;
    const apply = (event: KinChatStreamEvent, at: string) => {
      state = applyKinChatEvent(state, event, at);
      registry.set(source, synced(state, at));
    };

    // A busy minute: typing every second and a read batch every two, from three people.
    for (let second = 0; second < 60; second++) {
      const at = new Date(Date.UTC(2026, 11, 8, 10, 0, second)).toISOString();
      apply({ _tag: "typing", memberId: `m${second % 3}` as never, typing: true }, at);
      if (second % 2 === 0)
        apply(
          { _tag: "reads", marks: [{ memberId: `m${second % 3}` as never, seq: second + 1 }] },
          at,
        );
    }
    expect(feedWakes).toBe(0);
    expect(peerWakes).toBe(90);
    expect(registry.get(peers)?.seen).toMatchObject({ m0: 55, m1: 59, m2: 57 });

    // Anything else still reaches the feed.
    apply({ _tag: "read", memberId: "me" as never, seq: 7 }, "2026-12-08T10:01:00.000Z");
    expect(feedWakes).toBe(1);
    expect(registry.get(feed)).toBe(registry.get(source));
  });

  it("has no peers until the stream is live", () => {
    const registry = AtomRegistry.make();
    const source = Atom.make<ChatResult>(
      AsyncResult.success({ value: emptyKinChat, live: false, savedAt: null }),
    );
    expect(registry.get(kinChatQuiet(source).peers)).toBeNull();
    registry.set(source, null);
    expect(registry.get(kinChatQuiet(source).feed)).toBeNull();
  });
});
