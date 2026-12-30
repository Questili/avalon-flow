import {
  avalonComposerDraftKey,
  avalonRecordNoteDraftKey,
} from "@t3tools/client-runtime/avalon/avalonDraft";
import { startComposerDraftOperation } from "../../../state/composerDraftOperations";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const done: Array<string> = [];
const faults = new Set<string>();
const step =
  (name: string) =>
  async (environmentId: string, ...rest: Array<unknown>) => {
    if (faults.has(name)) throw new Error(`Invented ${name} fault`);
    done.push([name, environmentId, ...rest.map(String)].join(":"));
  };

vi.mock("./avalonOutboxDelivery", () => ({
  avalonOutbox: { clearEnvironment: step("outbox"), syncIdentity: step("outbox-identity") },
}));
vi.mock("./avalonWaiting", () => ({
  avalonWaiting: { clearEnvironment: step("waiting"), keepPerson: step("waiting-keep") },
}));
vi.mock("./avalonClient", () => ({
  forgetAvalonCache: step("cache"),
  avalonClient: { inbox: () => "inbox" },
  avalonBell: { shown: () => "bell" },
}));
vi.mock("../../../state/use-composer-drafts", () => ({
  clearComposerDraftsEnvironment: step("drafts"),
}));
const note = (identifier: string, data: unknown) => ({
  request: { identifier, content: { data } },
});
const chat = (host: string) => ({
  kin: 1,
  orgId: STORED_ID.defaultOrg,
  chatId: "chat-1",
  deepLink: `/kin/${host}/${STORED_ID.defaultOrg}/chats/chat-1`,
});
let tray: Array<ReturnType<typeof note>>;
let lastResponse: { notification: ReturnType<typeof note> } | null;
let badge: number;
let active: EnvironmentId;
const askHost = vi.hoisted(() => vi.fn());
vi.mock("../../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  runAtomCommand: askHost,
  environmentSessionGenerationAtom: () => "generation",
}));
const listener = () => ({ remove: () => {} });
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { currentState: "active", addEventListener: listener },
}));
vi.mock("./useAvalonHost", () => ({ avalonHostAtom: "host" }));
vi.mock("../../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: (atom: string) =>
      atom === "generation"
        ? 1
        : {
            _tag: "host",
            environmentId: active,
            connected: true,
            probe: {
              _tag: "ready",
              orgs: { me: [{ orgId: STORED_ID.defaultOrg, personId: "p-ana" }] },
            },
          },
    subscribe: (atom: string, receive: (result?: unknown) => void) => {
      if (atom === "host") receive();
      else if (atom === "bell") receive({ items: [], unread: 0 });
      else if (atom === "inbox")
        receive({
          _tag: "Success",
          value: {
            live: true,
            value: { chats: [{ chatId: "chat-1", archivedAt: null, unread: 3 }] },
          },
        });
      return () => {};
    },
  },
}));
vi.mock("expo-notifications", () => ({
  addNotificationReceivedListener: listener,
  getPresentedNotificationsAsync: async () => tray,
  dismissNotificationAsync: async (id: string) => {
    tray = tray.filter(({ request }) => request.identifier !== id);
    await step("notifications")(id);
  },
  getLastNotificationResponse: () => lastResponse,
  clearLastNotificationResponse: () => {
    lastResponse = null;
  },
  setBadgeCountAsync: async (count: number) => {
    badge = count;
    return true;
  },
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache", document: "document" },
  File: class {
    exists = false;
  },
  Directory: class {
    exists = false;
  },
}));
vi.mock("expo-image", () => ({
  Image: { clearDiskCache: step("files"), clearMemoryCache: async () => {} },
}));

const { AVALON_PHONE_SESSION_ADAPTERS, avalonEndSessions } = await import("./avalonCompanyDrop");
const { dismissAvalonNotifications, installAvalonNotificationSync } =
  await import("../notifications/avalonNotificationSync");

const a = "env-a" as EnvironmentId;
const b = "env-b" as EnvironmentId;

beforeEach(() => {
  done.length = 0;
  faults.clear();
  active = a;
  vi.useFakeTimers();
  askHost.mockReset().mockResolvedValue({ _tag: "Failure" });
  badge = 8;
  lastResponse = null;
  tray = [note(a, chat(a)), note(b, chat(b))];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("avalonEndSessions", () => {
  it("sweeps everything the phone holds of the company in one pass", () => {
    expect(AVALON_PHONE_SESSION_ADAPTERS.map((adapter) => adapter.name)).toEqual([
      "outbox",
      "waiting",
      "drafts",
      "files",
      "notifications",
    ]);
  });

  it.each(["removed", "sign_out"] as const)(
    "on %s drops two companies side by side, the cache only after the outbox",
    async (reason) => {
      await avalonEndSessions([a, b], reason);
      expect(done.toSorted()).toEqual(
        [
          "cache:env-a",
          "cache:env-b",
          "drafts:env-a",
          "drafts:env-b",
          "files:",
          "files:",
          "notifications:env-a",
          "notifications:env-b",
          "outbox:env-a",
          "outbox:env-b",
          "waiting:env-a",
          "waiting:env-b",
        ].toSorted(),
      );
      expect(done.indexOf("outbox:env-a")).toBeLessThan(done.indexOf("cache:env-a"));
    },
  );

  it("keeps the cache when the outbox can't be written, and still runs every other step", async () => {
    // The cache notices a different person joining; without the outbox gone, it must stay, or
    // after a restart the next person would adopt and send the queued message.
    faults.add("outbox");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await avalonEndSessions([a], "removed");
    expect(done).not.toContain("cache:env-a");
    expect(done).toEqual(
      expect.arrayContaining(["waiting:env-a", "drafts:env-a", "notifications:env-a"]),
    );
    expect(warn).toHaveBeenCalledWith("[avalon] couldn't drop outbox for an ended company");
    warn.mockRestore();
  });

  it("on an identity switch keeps only the new person's messages, the cache that noticed, and nothing else", async () => {
    const operation = (environmentId: EnvironmentId) =>
      startComposerDraftOperation(
        avalonComposerDraftKey(
          avalonRecordNoteDraftKey(
            { environmentId, orgId: AvalonOrgId.make(STORED_ID.defaultOrg) },
            "p-ana",
            "tasks:1",
          ),
        ),
      );
    const outgoing = operation(a);
    const other = operation(b);
    const ending = avalonEndSessions([a], "sign_out", "p-ben");
    expect(outgoing.signal.aborted).toBe(true);
    expect(other.signal.aborted).toBe(false);
    outgoing.finish();
    other.finish();
    await ending;
    expect(done.toSorted()).toEqual([
      "drafts:env-a",
      "files:",
      "notifications:env-a",
      "outbox-identity:env-a:p-ben:true",
      "waiting-keep:env-a:p-ben",
    ]);
  });

  it.each(["removed", "sign_out", "switch"] as const)(
    "on %s clears all of the departing host's previews, but reads and lapses keep open topics",
    async (reason) => {
      const device = note("device", {
        kin: 1,
        orgId: STORED_ID.defaultOrg,
        deepLink: `/kin/env-a/${STORED_ID.defaultOrg}/people/person-1/devices`,
      });
      const other = note("other", { ...chat(b), topic: "c:chat-1", version: 2 });
      const coding = note("coding", { deepLink: "/threads/env-a/123" });
      const keepOnRead = [
        device,
        note("question", { ...chat(a), topic: "q:which", version: 1 }),
        note("chat", { ...chat(a), topic: "c:chat-1", version: 2 }),
        note(
          "bundle",
          JSON.stringify({
            kin: 1,
            orgId: STORED_ID.defaultOrg,
            deepLink: `/kin/env-a/${STORED_ID.defaultOrg}/work`,
            topic: "b:held",
          }),
        ),
        other,
        coding,
      ];
      tray = [note("legacy", chat(a)), ...keepOnRead];
      lastResponse = { notification: device };
      await dismissAvalonNotifications(a, () => true);
      await avalonEndSessions([a], "session_lapsed");
      expect(tray).toEqual(keepOnRead);
      expect(lastResponse).toEqual({ notification: device });
      expect(badge).toBe(8);

      await avalonEndSessions(
        [a],
        reason === "switch" ? "sign_out" : reason,
        reason === "switch" ? "p-ben" : undefined,
      );
      expect(tray).toEqual([other, coding]);
      expect(lastResponse).toBeNull();
      expect(badge).toBe(0);
    },
  );

  it("restores a different active company's live badge and keeps its pending tap", async () => {
    active = b;
    const dispose = installAvalonNotificationSync();
    try {
      const pending = { notification: note("other", chat(b)) };
      lastResponse = pending;
      badge = 8;
      await avalonEndSessions([a], "removed");
      expect(lastResponse).toBe(pending);
      expect(badge).toBe(3);
    } finally {
      dispose();
    }
  });

  it("keeps a newer alert replacing the same tag during reconciliation and checks every page", async () => {
    const { AVALON_PUSH_TOPICS_MAX } = await import("@t3tools/contracts/avalonPush");
    tray = Array.from({ length: AVALON_PUSH_TOPICS_MAX + 1 }, (_, i) =>
      note(`tag-${i}`, { ...chat(a), topic: `q:${i}`, version: 1 }),
    );
    const newer = note("tag-0", { ...chat(a), topic: "q:0", version: 2 });
    askHost.mockImplementation(async (_, __, { input }: { input: { topics: string[] } }) => {
      if (input.topics.length > AVALON_PUSH_TOPICS_MAX) return { _tag: "Failure" };
      if (input.topics.includes("q:0")) tray = [newer, ...tray.slice(1)];
      return {
        _tag: "Success",
        value: {
          badge: 2,
          unknown: [],
          remove: input.topics.map((topic) => ({ topic, version: 1 })),
        },
      };
    });
    const dispose = installAvalonNotificationSync();
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(tray).toEqual([newer]);
      expect(badge).toBe(2);
    } finally {
      dispose();
    }
  });

  it("ignores the old person's late reconciliation after an identity switch", async () => {
    const started = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<unknown>();
    askHost.mockImplementation(() => {
      started.resolve();
      return answer.promise;
    });
    const tag = note("reused", { ...chat(a), topic: "q:which", version: 1 });
    tray = [tag];
    const dispose = installAvalonNotificationSync();
    try {
      await started.promise;
      await avalonEndSessions([a], "sign_out", "p-ben");
      expect(tray).toEqual([]);
      tray = [tag];
      answer.resolve({
        _tag: "Success",
        value: { badge: 10, unknown: [], remove: [{ topic: "q:which", version: 1 }] },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(tray).toEqual([tag]);
      expect(badge).toBe(0);
    } finally {
      dispose();
    }
  });

  it("keeps everything through a lapse", async () => {
    await avalonEndSessions([a], "session_lapsed");
    expect(done).toEqual([]);
  });
});
