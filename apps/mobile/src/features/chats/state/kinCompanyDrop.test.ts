import type { EnvironmentId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const done: Array<string> = [];
const faults = new Set<string>();
const step =
  (name: string) =>
  async (environmentId: string, ...rest: Array<unknown>) => {
    if (faults.has(name)) throw new Error(`Invented ${name} fault`);
    done.push([name, environmentId, ...rest.map(String)].join(":"));
  };

vi.mock("./kinOutboxDelivery", () => ({
  kinOutbox: { clearEnvironment: step("outbox"), syncIdentity: step("outbox-identity") },
}));
vi.mock("./kinWaiting", () => ({
  kinWaiting: { clearEnvironment: step("waiting"), keepPerson: step("waiting-keep") },
}));
vi.mock("./kinClient", () => ({
  forgetKinCache: step("cache"),
  kinClient: { inbox: () => "inbox" },
  kinBell: { shown: () => "bell" },
}));
vi.mock("../../../state/use-composer-drafts", () => ({
  clearComposerDraftsEnvironment: step("drafts"),
}));
const note = (identifier: string, data: unknown) => ({
  request: { identifier, content: { data } },
});
const chat = (host: string) => ({
  kin: 1,
  orgId: "kin-default",
  chatId: "chat-1",
  deepLink: `/kin/${host}/kin-default/chats/chat-1`,
});
let tray: Array<ReturnType<typeof note>>;
let lastResponse: { notification: ReturnType<typeof note> } | null;
let badge: number;
let active: EnvironmentId;
let reconciliation: Promise<void> | undefined;
const askHost = vi.fn();
vi.mock("@t3tools/client-runtime/state/runtime", () => ({ runAtomCommand: askHost }));
vi.mock("../notifications/kinCoalesced", async (importOriginal) => {
  const { kinCoalesced } = await importOriginal<typeof import("../notifications/kinCoalesced")>();
  return {
    kinCoalesced: (run: () => Promise<void>) =>
      kinCoalesced(() => {
        reconciliation = run();
        return reconciliation;
      }),
  };
});
const listener = () => ({ remove: () => {} });
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { currentState: "active", addEventListener: listener },
}));
vi.mock("./useKinHost", () => ({ kinHostAtom: "host" }));
vi.mock("../../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: () => ({ _tag: "host", environmentId: active, probe: { _tag: "loading" } }),
    subscribe: (atom: string, receive: (result?: unknown) => void) => {
      if (atom === "host") receive();
      else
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
  },
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  Directory: class {
    exists = false;
  },
}));
vi.mock("expo-image", () => ({
  Image: { clearDiskCache: step("files"), clearMemoryCache: async () => {} },
}));

const { KIN_PHONE_SESSION_ADAPTERS, kinEndSessions } = await import("./kinCompanyDrop");
const { dismissKinNotifications, installKinNotificationSync } =
  await import("../notifications/kinNotificationSync");

const a = "env-a" as EnvironmentId;
const b = "env-b" as EnvironmentId;

beforeEach(() => {
  done.length = 0;
  faults.clear();
  active = a;
  reconciliation = undefined;
  askHost.mockReset();
  badge = 8;
  lastResponse = null;
  tray = [note(a, chat(a)), note(b, chat(b))];
});

describe("kinEndSessions", () => {
  it("sweeps everything the phone holds of the company in one pass", () => {
    expect(KIN_PHONE_SESSION_ADAPTERS.map((adapter) => adapter.name)).toEqual([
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
      await kinEndSessions([a, b], reason);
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
    await kinEndSessions([a], "removed");
    expect(done).not.toContain("cache:env-a");
    expect(done).toEqual(
      expect.arrayContaining(["waiting:env-a", "drafts:env-a", "notifications:env-a"]),
    );
    expect(warn).toHaveBeenCalledWith("[kin] couldn't drop outbox for an ended company");
    warn.mockRestore();
  });

  it("on an identity switch keeps only the new person's messages, the cache that noticed, and nothing else", async () => {
    await kinEndSessions([a], "sign_out", "p-ben");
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
        orgId: "kin-default",
        deepLink: "/kin/env-a/kin-default/people/person-1/devices",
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
            orgId: "kin-default",
            deepLink: "/kin/env-a/kin-default/work",
            topic: "b:held",
          }),
        ),
        other,
        coding,
      ];
      tray = [note("legacy", chat(a)), ...keepOnRead];
      lastResponse = { notification: device };
      await dismissKinNotifications(a, () => true);
      await kinEndSessions([a], "session_lapsed");
      expect(tray).toEqual(keepOnRead);
      expect(lastResponse).toEqual({ notification: device });
      expect(badge).toBe(8);

      await kinEndSessions(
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
    const dispose = installKinNotificationSync();
    try {
      const pending = { notification: note("other", chat(b)) };
      lastResponse = pending;
      badge = 8;
      await kinEndSessions([a], "removed");
      expect(lastResponse).toBe(pending);
      expect(badge).toBe(3);
    } finally {
      dispose();
    }
  });

  it("keeps a newer alert replacing the same tag during reconciliation and checks every page", async () => {
    const { KIN_PUSH_TOPICS_MAX } = await import("@t3tools/contracts");
    tray = Array.from({ length: KIN_PUSH_TOPICS_MAX + 1 }, (_, i) =>
      note(`tag-${i}`, { ...chat(a), topic: `q:${i}`, version: 1 }),
    );
    const newer = note("tag-0", { ...chat(a), topic: "q:0", version: 2 });
    askHost.mockImplementation(async (_, __, { input }: { input: { topics: string[] } }) => {
      if (input.topics.length > KIN_PUSH_TOPICS_MAX) return { _tag: "Failure" };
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
    const dispose = installKinNotificationSync();
    try {
      await reconciliation;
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
    const dispose = installKinNotificationSync();
    try {
      await started.promise;
      await kinEndSessions([a], "sign_out", "p-ben");
      expect(tray).toEqual([]);
      tray = [tag];
      answer.resolve({
        _tag: "Success",
        value: { badge: 10, unknown: [], remove: [{ topic: "q:which", version: 1 }] },
      });
      await reconciliation;
      expect(tray).toEqual([tag]);
      expect(badge).toBe(0);
    } finally {
      dispose();
    }
  });

  it("keeps everything through a lapse", async () => {
    await kinEndSessions([a], "session_lapsed");
    expect(done).toEqual([]);
  });
});
