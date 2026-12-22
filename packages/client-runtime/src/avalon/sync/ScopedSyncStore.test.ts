import { AvalonOrgId } from "@t3tools/contracts";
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

const ns = { orgId: AvalonOrgId.make("invented-org"), sessionId: "session-1" };
const other = { orgId: AvalonOrgId.make("invented-other-org"), sessionId: "session-9" };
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

  it("does nothing for a repeat of what it already shows", () => {
    const store = createScopedSyncStore<Row>();
    const kept = { scopeId: "chat-a", cursor: 3, entities: { message: { m1: row("Kept") } } };
    store.hydrateFromSnapshot(ns, { scopes: [kept] });
    const before = store.getState();
    let notified = 0;
    store.subscribe(() => notified++);
    store.hydrateFromSnapshot(ns, { scopes: [kept] });
    expect(notified).toBe(0);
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

  it("clears a gap only with a snapshot at or past its end", () => {
    const store = seeded();
    expect(store.applyDelta(ns, delta(7, 8))).toBe("gap");
    expect(store.applyDelta(ns, delta(8, 10))).toBe("gap");
    store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: 4, entities: {} });
    expect(selectByScope(store.getState(), ns, "chat-a")).toMatchObject({
      syncState: "resync_needed",
      cursor: 5,
      entities: { message: { m1: row("Invented hello") } },
    });
    store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: 9, entities: {} });
    expect(selectByScope(store.getState(), ns, "chat-a")).toMatchObject({
      syncState: "resync_needed",
      cursor: 9,
    });
    store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: 10, entities: {} });
    expect(selectByScope(store.getState(), ns, "chat-a")).toMatchObject({
      syncState: "live",
      cursor: 10,
    });
  });

  it("refuses cursors that aren't whole numbers from 0 up, or run backwards", () => {
    const store = seeded();
    const before = store.getState();
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5]) {
      expect(store.applyDelta(ns, delta(5, bad))).toBe("invalid");
      expect(store.applyDelta(ns, delta(bad, 6))).toBe("invalid");
      store.applyLiveSnapshot(ns, { scopeId: "chat-a", cursor: bad, entities: {} });
      store.applyLiveSnapshot(ns, { scopeId: "chat-z", cursor: bad, entities: {} });
      store.hydrateFromSnapshot(ns, { scopes: [{ scopeId: "chat-y", cursor: bad, entities: {} }] });
    }
    expect(store.applyDelta(ns, delta(7, 6))).toBe("invalid");
    expect(store.getState()).toBe(before);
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

describe("keys that look like Object's own", () => {
  it("treats __proto__, constructor and toString as ordinary scope, kind and record ids", () => {
    const store = createScopedSyncStore<Row>();
    for (const name of ["__proto__", "constructor", "toString"]) {
      const entities = JSON.parse(`{"${name}": {"${name}": {"title": "As ${name}"}}}`);
      store.applyLiveSnapshot(ns, { scopeId: name, cursor: 1, entities });
      expect(
        store.applyDelta(ns, {
          scopeId: name,
          fromCursor: 1,
          toCursor: 2,
          upserts: [{ kind: name, id: "more", record: row("More") }],
          deletes: [],
        }),
      ).toBe("applied");
      const scope = selectByScope(store.getState(), ns, name);
      expect(Object.keys(scope?.entities ?? {})).toEqual([name]);
      expect(Object.keys(scope?.entities[name] ?? {})).toEqual([name, "more"]);
      expect(selectAcrossScopes(store.getState(), ns, [name], name)).toEqual([
        row(`As ${name}`),
        row("More"),
      ]);
    }
    expect(Object.keys(store.getState().namespaces)).toHaveLength(1);
    expect(selectByScope(store.getState(), ns, "hasOwnProperty")).toBeUndefined();
    expect(selectAcrossScopes(store.getState(), ns, ["valueOf"], "toString")).toEqual([]);
    expect(store.applyDelta(ns, { ...delta(0, 1), scopeId: "valueOf" })).toBe("gap");
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).title).toBeUndefined();
  });
});

describe("evictScope and retainScopes", () => {
  it("forgets one scope and notifies only when something went", () => {
    const store = seeded();
    store.applyLiveSnapshot(ns, { scopeId: "chat-b", cursor: 1, entities: {} });
    let notified = 0;
    store.subscribe(() => notified++);
    store.evictScope(ns, "chat-a");
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
    expect(selectByScope(store.getState(), ns, "chat-b")).toBeDefined();
    store.evictScope(ns, "chat-a");
    store.evictScope(other, "chat-b");
    expect(notified).toBe(1);
  });

  it("keeps only the allowed scopes", () => {
    const store = seeded();
    store.applyLiveSnapshot(ns, { scopeId: "chat-b", cursor: 1, entities: {} });
    store.applyLiveSnapshot(ns, { scopeId: "chat-c", cursor: 1, entities: {} });
    let notified = 0;
    store.subscribe(() => notified++);
    store.retainScopes(ns, ["chat-b"]);
    expect(Object.values(store.getState().namespaces).map((scopes) => Object.keys(scopes))).toEqual(
      [["chat-b"]],
    );
    store.retainScopes(ns, new Set(["chat-b"]));
    expect(notified).toBe(1);
    store.retainScopes(ns, []);
    expect(store.getState().namespaces).toEqual({});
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

  it("ignores late live snapshots and deltas for an evicted session", () => {
    const store = seeded();
    store.evict(ns);
    let notified = 0;
    store.subscribe(() => notified++);
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-a",
      cursor: 5,
      entities: { messages: { m1: row("Late") } },
    });
    expect(store.applyDelta(ns, delta(0, 1))).toBe("stale");
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
    expect(store.getState().namespaces).toEqual({});
    expect(notified).toBe(0);
  });

  it("ignores late snapshots, deltas, and hydrations for an evicted scope until retainScopes restores it", () => {
    const store = seeded();
    store.evictScope(ns, "chat-a");
    let notified = 0;
    store.subscribe(() => notified++);
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-a",
      cursor: 5,
      entities: { messages: { m1: row("Revoked") } },
    });
    store.hydrateFromSnapshot(ns, {
      scopes: [{ scopeId: "chat-a", cursor: 5, entities: { messages: { m1: row("Disk") } } }],
    });
    expect(store.applyDelta(ns, delta(0, 1))).toBe("stale");
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
    expect(notified).toBe(0);

    store.retainScopes(ns, ["chat-a"]);
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-a",
      cursor: 6,
      entities: { messages: { m2: row("Restored") } },
    });
    expect(selectByScope(store.getState(), ns, "chat-a")?.cursor).toBe(6);
    expect(notified).toBe(1);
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

  it("blocks cold-start hydrate, live snapshots, and deltas for scopes outside retainScopes", () => {
    const store = createScopedSyncStore<Row>();
    store.retainScopes(ns, ["chat-b"]);
    store.hydrateFromSnapshot(ns, {
      scopes: [
        { scopeId: "chat-a", cursor: 5, entities: { messages: { m1: row("Old") } } },
        { scopeId: "chat-b", cursor: 2, entities: { messages: { m2: row("Kept") } } },
      ],
    });
    store.applyLiveSnapshot(ns, {
      scopeId: "chat-a",
      cursor: 6,
      entities: { messages: { m3: row("Late") } },
    });
    expect(store.applyDelta(ns, delta(0, 1))).toBe("stale");
    expect(selectByScope(store.getState(), ns, "chat-a")).toBeUndefined();
    expect(selectByScope(store.getState(), ns, "chat-b")?.cursor).toBe(2);
  });
});
