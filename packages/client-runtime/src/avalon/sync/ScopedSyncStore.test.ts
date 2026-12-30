import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { createScopedSyncStore, selectByScope } from "./ScopedSyncStore.ts";

interface Row {
  readonly title: string;
}

const ns = { orgId: AvalonOrgId.make("invented-org"), sessionId: "session-1" };
const other = { orgId: AvalonOrgId.make("invented-other-org"), sessionId: "session-9" };
const row = (title: string): Row => ({ title });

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
    store.hydrateFromSnapshot(ns, {
      scopes: [
        { scopeId: "chat-a", cursor: 3, entities: { message: { m1: row("Kept a") } } },
        { scopeId: "chat-b", cursor: 7, entities: { message: { m2: row("Kept b") } } },
      ],
    });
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

  it("does nothing for a repeat of what it already shows", () => {
    const store = createScopedSyncStore<Row>();
    const kept = { scopeId: "chat-a", cursor: 3, entities: { message: { m1: row("Kept") } } };
    store.hydrateFromSnapshot(ns, { scopes: [kept] });
    const before = store.getState();
    store.hydrateFromSnapshot(ns, { scopes: [kept] });
    expect(store.getState()).toBe(before);
  });

  it("never brings back a session already evicted", () => {
    const store = seeded();
    store.evict(ns);
    store.hydrateFromSnapshot(ns, {
      scopes: [{ scopeId: "chat-a", cursor: 3, entities: { message: { m1: row("Late disk") } } }],
    });
    expect(store.getState().namespaces).toEqual({});
  });

  it("refuses cursors that aren't whole numbers from 0 up", () => {
    const store = seeded();
    const before = store.getState();
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5]) {
      store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: bad, entities: {} });
      store.applyLiveSnapshot(ns, { scopeId: "chat-z", cursor: bad, entities: {} });
      store.hydrateFromSnapshot(ns, { scopes: [{ scopeId: "chat-y", cursor: bad, entities: {} }] });
    }
    expect(store.getState()).toBe(before);
  });
});

describe("structural sharing", () => {
  it("keeps other namespaces, scopes and kinds as the same objects", () => {
    const store = seeded();
    const reaction = row("👍");
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-b",
      cursor: 1,
      entities: { message: { x: row("B") }, reaction: { r: reaction } },
    });
    store.applyLiveSnapshot(other, { scopeId: "chat-a", cursor: 1, entities: {} });
    const before = store.getState();
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-b",
      cursor: 2,
      entities: { message: { x: row("B"), y: row("B2") }, reaction: { r: reaction } },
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
});

describe("keys that look like Object's own", () => {
  it("treats __proto__, constructor and toString as ordinary scope, kind and record ids", () => {
    const store = createScopedSyncStore<Row>();
    for (const name of ["__proto__", "constructor", "toString"]) {
      const entities = JSON.parse(`{"${name}": {"${name}": {"title": "As ${name}"}}}`);
      store.applyLiveSnapshot(ns, { scopeId: name, cursor: 1, entities });
      const scope = selectByScope(store.getState(), ns, name);
      expect(Object.keys(scope?.entities ?? {})).toEqual([name]);
      expect(Object.keys(scope?.entities[name] ?? {})).toEqual([name]);
    }
    expect(Object.keys(store.getState().namespaces)).toHaveLength(1);
    expect(selectByScope(store.getState(), ns, "hasOwnProperty")).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).title).toBeUndefined();
  });
});

describe("evictScope and evict", () => {
  it("forgets one scope without touching others", () => {
    const store = seeded();
    store.applyLiveSnapshot(ns, { scopeId: "chat-b", cursor: 1, entities: {} });
    store.evictScope(ns, "chat-a");
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
    expect(selectByScope(store.getState(), ns, "chat-b")).toBeDefined();
    const after = store.getState();
    store.evictScope(ns, "chat-a");
    store.evictScope(other, "chat-b");
    expect(store.getState()).toBe(after);
  });

  it("forgets one session and nothing else", () => {
    const store = seeded();
    store.applyLiveSnapshot(other, { scopeId: "chat-a", cursor: 1, entities: {} });
    store.evict(ns);
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
    expect(selectByScope(store.getState(), other, "chat-a")).toBeDefined();
  });

  it("ignores late live snapshots for an evicted session", () => {
    const store = seeded();
    store.evict(ns);
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-a",
      cursor: 5,
      entities: { messages: { m1: row("Late") } },
    });
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
    expect(store.getState().namespaces).toEqual({});
  });

  it("ignores late snapshots and hydrations for an evicted scope until admitScope restores it", () => {
    const store = seeded();
    store.evictScope(ns, "chat-a");
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-a",
      cursor: 5,
      entities: { messages: { m1: row("Revoked") } },
    });
    store.hydrateFromSnapshot(ns, {
      scopes: [{ scopeId: "chat-a", cursor: 5, entities: { messages: { m1: row("Disk") } } }],
    });
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();

    store.admitScope(ns, "chat-a");
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-a",
      cursor: 6,
      entities: { messages: { m2: row("Restored") } },
    });
    expect(selectByScope(store.getState(), ns, "chat-a")?.cursor).toBe(6);
  });

  it("admits one revoked scope again on a fresh grant, but never an evicted session", () => {
    const store = seeded();
    store.evictScope(ns, "chat-a");
    expect(store.isEvicted(ns, "chat-a")).toBe(true);
    expect(store.isEvicted(ns)).toBe(false);
    store.admitScope(ns, "chat-a");
    expect(store.isEvicted(ns, "chat-a")).toBe(false);
    store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: 6, entities: {} });
    expect(selectByScope(store.getState(), ns, "chat-a")?.cursor).toBe(6);

    store.evict(ns);
    store.admitScope(ns, "chat-a");
    expect(store.isEvicted(ns)).toBe(true);
    expect(store.isEvicted(ns, "chat-a")).toBe(true);
    store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: 7, entities: {} });
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
  });
});
