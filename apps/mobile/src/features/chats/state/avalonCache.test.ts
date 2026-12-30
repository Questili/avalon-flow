import { EnvironmentQueryStore } from "@t3tools/client-runtime/state/query-persistence";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";

import { MobileDatabase } from "../../../persistence/mobile-database";
import {
  AVALON_CACHE_MAX_ENTRIES,
  AVALON_CACHE_MAX_PAYLOAD_BYTES,
  syncAvalonCacheIdentity,
  withAvalonCache,
} from "./avalonCache";

const environmentId = EnvironmentId.make(STORED_ID.hostSubject);

function fakeDatabase(rows: Map<string, string>) {
  const id = (kind: string, key: string) => `${kind}|${key}`;
  return {
    loadCache: (_environmentId: EnvironmentId, kind: string, key: string) =>
      Effect.sync(() => Option.fromNullishOr(rows.get(id(kind, key)))),
    saveCache: (
      _environmentId: EnvironmentId,
      kind: string,
      key: string,
      _version: number,
      payload: string,
    ) => Effect.sync(() => void rows.set(id(kind, key), payload)),
    removeCache: (_environmentId: EnvironmentId, kind: string, key: string) =>
      Effect.sync(() => void rows.delete(id(kind, key))),
    clearCacheKind: () => Effect.sync(() => rows.clear()),
  } as unknown as MobileDatabase["Service"];
}

describe("Avalon cache", () => {
  it.effect("drops the cache when the host maps this session to another person", () =>
    Effect.gen(function* () {
      const rows = new Map([
        ["kin|index", JSON.stringify({ identity: "p1", keys: ["inbox"] })],
        ["kin|v1:inbox", "p1's inbox"],
      ]);
      const sweeps: Array<boolean> = [];
      const sync = (identity: string, swept = true) =>
        syncAvalonCacheIdentity(environmentId, identity, (changed) =>
          Effect.sync(() => {
            sweeps.push(changed);
            return swept;
          }),
        ).pipe(Effect.provideService(MobileDatabase, fakeDatabase(rows)));
      yield* sync("p2");
      expect([...rows.keys()]).toEqual(["kin|index"]);
      expect(JSON.parse(rows.get("kin|index") ?? "")).toEqual({ identity: "p2", keys: [] });
      yield* sync("p2");
      expect(sweeps).toEqual([true, false]);
    }),
  );

  it.effect("keeps the previous person until their outbox is gone, so the sweep runs again", () =>
    Effect.gen(function* () {
      const rows = new Map([
        ["kin|index", JSON.stringify({ identity: "p1", keys: ["inbox"] })],
        ["kin|v1:inbox", "p1's inbox"],
      ]);
      const sweeps: Array<boolean> = [];
      const sync = (swept: boolean) =>
        syncAvalonCacheIdentity(environmentId, "p2", (changed) =>
          Effect.sync(() => {
            sweeps.push(changed);
            return swept;
          }),
        ).pipe(Effect.provideService(MobileDatabase, fakeDatabase(rows)));
      // The outbox could not be written: p1's cache goes, but p2 is not recorded yet.
      yield* sync(false);
      expect([...rows.keys()]).toEqual(["kin|index"]);
      expect(JSON.parse(rows.get("kin|index") ?? "")).toEqual({ identity: "p1", keys: [] });
      // The next answer, as on the next launch, still sees a change and sweeps again.
      yield* sync(true);
      expect(sweeps).toEqual([true, true]);
      expect(JSON.parse(rows.get("kin|index") ?? "")).toEqual({ identity: "p2", keys: [] });
    }),
  );

  it.effect("serializes concurrent identity switches across sweep and index commit", () =>
    Effect.gen(function* () {
      const rows = new Map([
        ["kin|index", JSON.stringify({ identity: "p1", keys: ["inbox"] })],
        ["kin|v1:inbox", "p1's inbox"],
      ]);
      const base = fakeDatabase(rows);
      const writingNewIdentity = yield* Deferred.make<void>();
      const releaseWrite = yield* Deferred.make<void>();
      const database = {
        ...base,
        saveCache: ((...args: Parameters<MobileDatabase["Service"]["saveCache"]>) =>
          Effect.gen(function* () {
            const [, , key, , payload] = args;
            if (key === "index" && typeof payload === "string" && payload.includes('"p2"')) {
              yield* Deferred.succeed(writingNewIdentity, undefined);
              yield* Deferred.await(releaseWrite);
            }
            yield* base.saveCache(...args);
          })) satisfies MobileDatabase["Service"]["saveCache"],
      } as unknown as MobileDatabase["Service"];

      const sweeps: Array<boolean> = [];
      const sync = () =>
        syncAvalonCacheIdentity(environmentId, "p2", (changed) =>
          Effect.sync(() => {
            sweeps.push(changed);
            return true;
          }),
        ).pipe(Effect.provideService(MobileDatabase, database));

      const first = yield* Effect.forkChild(sync());
      // Wait until the first call finished sweep(true) and is mid-commit writing "p2".
      yield* Deferred.await(writingNewIdentity);
      const second = yield* Effect.forkChild(sync());
      yield* Deferred.succeed(releaseWrite, undefined);
      yield* Fiber.join(first);
      yield* Fiber.join(second);

      expect(sweeps).toEqual([true, false]);
      expect(JSON.parse(rows.get("kin|index") ?? "")).toEqual({ identity: "p2", keys: [] });
    }),
  );

  it.effect("skips a payload past the byte cap, even when its length is under it", () =>
    Effect.gen(function* () {
      const rows = new Map<string, string>();
      // Three UTF-8 bytes per character: half the cap in length, 1.5 times it in bytes.
      const payload = "€".repeat(AVALON_CACHE_MAX_PAYLOAD_BYTES / 2);
      yield* EnvironmentQueryStore.use((store) => store!.save(environmentId, "big", payload)).pipe(
        withAvalonCache,
        Effect.provideService(MobileDatabase, fakeDatabase(rows)),
      );
      expect(rows.size).toBe(0);
    }),
  );

  const save = (rows: Map<string, string>, key: string, payload: string) =>
    EnvironmentQueryStore.use((store) => store!.save(environmentId, key, payload)).pipe(
      withAvalonCache,
      Effect.provideService(MobileDatabase, fakeDatabase(rows)),
    );

  it.effect("drops the earlier snapshot when its replacement is too big to keep", () =>
    Effect.gen(function* () {
      const rows = new Map<string, string>();
      yield* save(rows, "chat-1", "monday");
      yield* save(rows, "chat-2", "other");
      yield* save(rows, "chat-1", "x".repeat(AVALON_CACHE_MAX_PAYLOAD_BYTES + 1));
      expect(rows.has("kin|v1:chat-1")).toBe(false);
      expect(rows.get("kin|v1:chat-2")).toBe("other");
      expect(JSON.parse(rows.get("kin|index") ?? "")).toEqual({ keys: ["chat-2"] });
      yield* save(rows, "chat-1", "tuesday");
      expect(rows.get("kin|v1:chat-1")).toBe("tuesday");
    }),
  );

  it.effect("evicts chats past the limit, never what a cold start finds the company with", () =>
    Effect.gen(function* () {
      // An older build counted these with the chats, oldest first to go.
      const rows = new Map([
        ["kin|index", JSON.stringify({ identity: "p1", keys: ["orgs", "phone-dock-v1"] })],
        ["kin|v1:orgs", "directory"],
        ["kin|v1:phone-dock-v1", "bar"],
      ]);
      for (let at = 0; at < AVALON_CACHE_MAX_ENTRIES + 5; at += 1)
        yield* save(rows, `chat-${at}`, "feed");
      expect(rows.get("kin|v1:orgs")).toBe("directory");
      expect(rows.get("kin|v1:phone-dock-v1")).toBe("bar");
      expect([...rows.keys()].filter((key) => key.startsWith("kin|v1:chat-"))).toHaveLength(
        AVALON_CACHE_MAX_ENTRIES,
      );
    }),
  );
});
