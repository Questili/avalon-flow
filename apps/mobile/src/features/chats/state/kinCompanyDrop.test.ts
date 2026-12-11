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
vi.mock("./kinClient", () => ({ forgetKinCache: step("cache") }));
vi.mock("../../../state/use-composer-drafts", () => ({
  clearComposerDraftsEnvironment: step("drafts"),
}));
vi.mock("../notifications/kinNotificationSync", () => ({
  forgetKinNotifications: step("notifications"),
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

const a = "env-a" as EnvironmentId;
const b = "env-b" as EnvironmentId;

beforeEach(() => {
  done.length = 0;
  faults.clear();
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

  it("keeps everything through a lapse", async () => {
    await kinEndSessions([a], "session_lapsed");
    expect(done).toEqual([]);
  });
});
