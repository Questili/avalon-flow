import { KinOrgId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  createAcrossScopesSelector,
  createScopedSyncStore,
  selectAcrossScopes,
  selectByScope,
  type SyncDelta,
} from "./ScopedSyncStore.ts";

interface Row {
  readonly title: string;
}

const ns = { orgId: KinOrgId.make("invented-org"), sessionId: "session-1" };
const other = { orgId: KinOrgId.make("invented-other-org"), sessionId: "session-9" };
const row = (title: string): Row => ({ title });

const delta = (fromCursor: number, toCursor: number, extra?: Partial<SyncDelta<Row>>) => ({
  scopeId: "chat-a",
  fromCursor,
  toCursor,
  upserts: [],
  deletes: [],
  ...extra,
});

const seeded = () => {
  const store = createScopedSyncStore<Row>();
  store.applyLiveSnapshot(ns, {
    scopeId: "chat-a",
    cursor: 5,
    entities: { message: { m1: row("Invented hello") } },
  });
  return store;
};

describe("hydrateFromSnapshot", () => {
  it("shows every cached scope at once and never as live", () => {
    const store = createScopedSyncStore<Row>();
    let notified = 0;
    store.subscribe(() => notified++);
    store.hydrateFromSnapshot(ns, {
      scopes: [
        { scopeId: "chat-a", cursor: 3, entities: { message: { m1: row("Kept a") } } },
        { scopeId: "chat-b", cursor: 7, entities: { message: { m2: row("Kept b") } } },
      ],
    });
    expect(notified).toBe(1);
    expect(selectByScope(store.getState(), ns, "chat-a")?.syncState).toBe("cached");
    expect(selectByScope(store.getState(), ns, "chat-b")?.cursor).toBe(7);
  });

  it("leaves a scope the host already answered for", () => {
    const store = seeded();
    const before = store.getState();
    store.hydrateFromSnapshot(ns, {
      scopes: [{ scopeId: "chat-a", cursor: 9, entities: { message: { old: row("Stale") } } }],
    });
    expect(store.getState()).toBe(before);
    expect(selectByScope(store.getState(), ns, "chat-a")?.syncState).toBe("live");
  });
});

describe("applyDelta", () => {
  it("applies an in-order delta and moves the cursor", () => {
    const store = seeded();
    const outcome = store.applyDelta(
      ns,
      delta(5, 6, {
        upserts: [{ kind: "message", id: "m2", record: row("Invented reply") }],
        deletes: [{ kind: "message", id: "m1" }],
      }),
    );
    expect(outcome).toBe("applied");
    const scope = selectByScope(store.getState(), ns, "chat-a");
    expect(scope?.cursor).toBe(6);
    expect(scope?.entities).toEqual({ message: { m2: row("Invented reply") } });
  });

  it("ignores a repeated or older delta without notifying", () => {
    const store = seeded();
    const before = store.getState();
    let notified = 0;
    store.subscribe(() => notified++);
    expect(store.applyDelta(ns, delta(4, 5))).toBe("stale");
    expect(store.applyDelta(ns, delta(1, 2))).toBe("stale");
    expect(store.getState()).toBe(before);
    expect(notified).toBe(0);
  });

  it("marks a gap for one snapshot instead of dropping rows, and holds until it comes", () => {
    const store = seeded();
    expect(store.applyDelta(ns, delta(7, 8))).toBe("gap");
    const waiting = selectByScope(store.getState(), ns, "chat-a");
    expect(waiting?.syncState).toBe("resync_needed");
    expect(waiting?.cursor).toBe(5);
    expect(waiting?.entities.message?.m1).toEqual(row("Invented hello"));
    expect(store.applyDelta(ns, delta(5, 6))).toBe("gap");

    store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: 8, entities: {} });
    expect(selectByScope(store.getState(), ns, "chat-a")).toMatchObject({
      syncState: "live",
      cursor: 8,
    });
    expect(store.applyDelta(ns, delta(8, 9))).toBe("applied");
  });

  it("asks for a snapshot for a scope it never held", () => {
    const store = createScopedSyncStore<Row>();
    expect(store.applyDelta(ns, delta(0, 1))).toBe("gap");
    expect(selectByScope(store.getState(), ns, "chat-a")?.syncState).toBe("resync_needed");
  });

  it("keeps a cached scope cached until the live snapshot", () => {
    const store = createScopedSyncStore<Row>();
    store.hydrateFromSnapshot(ns, { scopes: [{ scopeId: "chat-a", cursor: 2, entities: {} }] });
    expect(store.applyDelta(ns, delta(2, 3))).toBe("applied");
    expect(selectByScope(store.getState(), ns, "chat-a")?.syncState).toBe("cached");
  });
});

describe("structural sharing", () => {
  it("keeps other namespaces, scopes and kinds as the same objects", () => {
    const store = seeded();
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-b",
      cursor: 1,
      entities: { message: { x: row("B") }, reaction: { r: row("👍") } },
    });
    store.applyLiveSnapshot(other, { scopeId: "chat-a", cursor: 1, entities: {} });
    const before = store.getState();
    store.applyDelta(ns, {
      scopeId: "chat-b",
      fromCursor: 1,
      toCursor: 2,
      upserts: [{ kind: "message", id: "y", record: row("B2") }],
      deletes: [],
    });
    const after = store.getState();
    expect(after.namespaces).not.toBe(before.namespaces);
    expect(selectByScope(after, ns, "chat-a")).toBe(selectByScope(before, ns, "chat-a"));
    expect(selectByScope(after, other, "chat-a")).toBe(selectByScope(before, other, "chat-a"));
    expect(selectByScope(after, ns, "chat-b")?.entities.reaction).toBe(
      selectByScope(before, ns, "chat-b")?.entities.reaction,
    );
  });

  it("a live snapshot with the same records changes nothing", () => {
    const store = seeded();
    const before = store.getState();
    const m1 = selectByScope(before, ns, "chat-a")!.entities.message!.m1!;
    store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: 5, entities: { message: { m1 } } });
    expect(store.getState()).toBe(before);
  });

  it("a later live snapshot replaces the scope whole", () => {
    const store = seeded();
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-a",
      cursor: 9,
      entities: { message: { m3: row("Only this") } },
    });
    expect(selectByScope(store.getState(), ns, "chat-a")?.entities).toEqual({
      message: { m3: row("Only this") },
    });
  });

  it("the across-scopes selector returns the same array while its scopes stand still", () => {
    const store = seeded();
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-b",
      cursor: 1,
      entities: { message: { m1: row("B wins"), m9: row("B only") } },
    });
    store.applyLiveSnapshot(ns, { scopeId: "chat-c", cursor: 1, entities: {} });
    const select = createAcrossScopesSelector<Row>();
    const first = select(store.getState(), ns, ["chat-a", "chat-b"], "message");
    expect(first).toEqual([row("B wins"), row("B only")]);

    store.applyDelta(ns, {
      scopeId: "chat-c",
      fromCursor: 1,
      toCursor: 2,
      upserts: [{ kind: "message", id: "z", record: row("Elsewhere") }],
      deletes: [],
    });
    expect(select(store.getState(), ns, ["chat-a", "chat-b"], "message")).toBe(first);
    expect(selectAcrossScopes(store.getState(), ns, ["chat-b", "chat-a"], "message")).toEqual([
      row("Invented hello"),
      row("B only"),
    ]);
  });
});

describe("evict", () => {
  it("forgets one session and nothing else", () => {
    const store = seeded();
    store.applyLiveSnapshot(other, { scopeId: "chat-a", cursor: 1, entities: {} });
    store.evict(ns);
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
    expect(selectByScope(store.getState(), other, "chat-a")).toBeDefined();
  });
});
