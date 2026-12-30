import { EnvironmentQueryStore } from "@t3tools/client-runtime/state/query-persistence";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { MobileDatabase } from "../../../persistence/mobile-database";
import {
  avalonPhoneDockLayout,
  avalonPhoneDockMutate,
  type AvalonPhoneDockAction,
} from "../avalonPhoneDock";
import { AVALON_CACHE_MAX_ENTRIES, withAvalonCache } from "./avalonCache";
import { makeAvalonDockPrefs } from "./avalonDockPrefs";
import type { AvalonHomeTabScope } from "./avalonHomeTab";

const environmentId = EnvironmentId.make("env-a");
const ana: AvalonHomeTabScope = {
  environmentId,
  orgId: AvalonOrgId.make("org-a"),
  personId: AvalonPersonId.make("p-ana"),
};
const ben = { ...ana, personId: AvalonPersonId.make("p-ben") };
const elsewhere = EnvironmentId.make("env-b");

class StorageFull extends Schema.TaggedError<StorageFull>()("StorageFull", {}) {}

/** One phone's disk, which outlives each launch of the app on it. */
function makePhone() {
  const rows = new Map<string, string>();
  const disk = { text: null as string | null, full: false };
  const database = {
    loadCache: (_: EnvironmentId, kind: string, key: string) =>
      Effect.sync(() => Option.fromNullishOr(rows.get(`${kind}|${key}`))),
    saveCache: (_: EnvironmentId, kind: string, key: string, _v: number, payload: string) =>
      Effect.sync(() => void rows.set(`${kind}|${key}`, payload)),
    removeCache: (_: EnvironmentId, kind: string, key: string) =>
      Effect.sync(() => void rows.delete(`${kind}|${key}`)),
  } as unknown as MobileDatabase["Service"];
  const launch = (beforeWrite: Effect.Effect<void> = Effect.void) => {
    const registry = AtomRegistry.make();
    const prefs = makeAvalonDockPrefs({
      runtime: Atom.runtime(Layer.succeed(MobileDatabase, database)),
      registry,
      storage: {
        read: Effect.sync(() => disk.text),
        write: (text) =>
          beforeWrite.pipe(
            Effect.andThen(
              Effect.suspend(() => {
                if (disk.full) return Effect.fail(new StorageFull({}));
                disk.text = text;
                return Effect.void;
              }),
            ),
          ),
      },
    });
    const chosen = (scope: AvalonHomeTabScope) =>
      AtomRegistry.getResult(registry, prefs.chosenAtom(scope));
    return {
      prefs,
      registry,
      chosen,
      /** Past a value that is only at hand until it is read again. */
      settled: (scope: AvalonHomeTabScope) =>
        AtomRegistry.getResult(registry, prefs.chosenAtom(scope), { suspendOnWaiting: true }),
      failed: (scope: AvalonHomeTabScope) => registry.get(prefs.failedAtom(scope)),
      act: (scope: AvalonHomeTabScope, action: AvalonPhoneDockAction) =>
        prefs.change(scope, (now) => {
          const spaces = ["clinic", "stock", "repairs"].map((space) => ({ space, name: space }));
          const { places, tabs } = avalonPhoneDockLayout({
            spaces,
            chosen: now,
            start: [],
          } as never);
          return avalonPhoneDockMutate({ spaces: places, tabs, action });
        }),
      /** Until the atom says so, without a clock. */
      until: (atom: Atom.Atom<boolean>) =>
        Effect.callback<void>((resume) => {
          const stop = registry.subscribe(
            atom,
            (is) => {
              if (is) resume(Effect.void);
            },
            { immediate: true },
          );
          return Effect.sync(() => stop());
        }),
    };
  };
  const cache = <A, E>(effect: Effect.Effect<A, E, MobileDatabase>) =>
    effect.pipe(Effect.provideService(MobileDatabase, database));
  return { rows, disk, launch, cache };
}

describe("the bar each person chose", () => {
  it.effect("keeps every one of several quick changes, past more chats than the cache holds", () =>
    Effect.gen(function* () {
      const phone = makePhone();
      const release = yield* Deferred.make<void>();
      const app = phone.launch(Deferred.await(release));
      expect(yield* app.chosen(ana)).toBeNull();
      // All in one tick, with the first still being written.
      app.act(ana, { kind: "toggle", tab: "engine:clinic" });
      app.act(ana, { kind: "toggle", tab: "engine:stock" });
      app.act(ana, { kind: "move", from: 3, to: 0 });
      const bar = ["engine:stock", "chats", "files", "engine:clinic"];
      expect(yield* app.chosen(ana)).toEqual(bar);
      yield* Deferred.succeed(release, undefined);
      // Waits its turn behind them, and drops nothing of this computer's.
      yield* app.prefs.forget(elsewhere).pipe(phone.cache);

      for (let at = 0; at < AVALON_CACHE_MAX_ENTRIES + 5; at += 1)
        yield* EnvironmentQueryStore.use((store) =>
          store!.save(environmentId, `chat-${at}`, "feed"),
        ).pipe(withAvalonCache, phone.cache);

      const next = phone.launch();
      expect(yield* next.chosen(ana)).toEqual(bar);
      expect(yield* next.chosen(ben)).toBeNull();
    }),
  );

  it.effect("goes back to the last bar it kept, and says so, when one can't be written", () =>
    Effect.gen(function* () {
      const phone = makePhone();
      const app = phone.launch();
      yield* app.chosen(ana);
      app.act(ana, { kind: "toggle", tab: "engine:clinic" });
      yield* app.prefs.forget(elsewhere).pipe(phone.cache);
      phone.disk.full = true;
      app.act(ana, { kind: "toggle", tab: "engine:stock" });
      yield* app.until(app.prefs.failedAtom(ana));
      expect(yield* app.chosen(ana)).toEqual(["chats", "files", "engine:clinic"]);
      phone.disk.full = false;
      app.act(ana, { kind: "reset" });
      expect(app.failed(ana)).toBe(false);
      yield* app.prefs.forget(elsewhere).pipe(phone.cache);
      expect(yield* phone.launch().chosen(ana)).toBeNull();
    }),
  );

  it.effect(
    "takes over the bar an older build left in the cache, and drops a left computer's",
    () =>
      Effect.gen(function* () {
        const phone = makePhone();
        const old = JSON.stringify({ v: 1, chosen: ["clinic"] });
        phone.rows.set("kin|v1:phone-dock-pref:org-a", old);
        phone.rows.set("kin|index", JSON.stringify({ keys: ["phone-dock-pref:org-a"] }));
        expect(yield* phone.launch().chosen(ana)).toEqual(["chats", "files", "engine:clinic"]);
        expect(phone.rows.has("kin|v1:phone-dock-pref:org-a")).toBe(false);
        const app = phone.launch();
        expect(yield* app.chosen(ana)).toEqual(["chats", "files", "engine:clinic"]);
        yield* app.prefs.forget(environmentId).pipe(phone.cache);
        expect(yield* phone.launch().chosen(ana)).toBeNull();
      }),
  );

  it.effect("forgets a bar that was only read, in the app that is still open", () =>
    Effect.gen(function* () {
      const phone = makePhone();
      const before = phone.launch();
      yield* before.chosen(ana);
      before.act(ana, { kind: "toggle", tab: "engine:clinic" });
      yield* before.prefs.forget(elsewhere).pipe(phone.cache);

      const app = phone.launch();
      app.registry.mount(app.prefs.chosenAtom(ana));
      expect(yield* app.chosen(ana)).toEqual(["chats", "files", "engine:clinic"]);
      yield* app.prefs.forget(environmentId).pipe(phone.cache);
      // Until it is read again the old bar is still at hand, and nothing may build on it.
      expect(app.act(ana, { kind: "toggle", tab: "engine:stock" }).kind).toBe("noop");
      expect(yield* app.settled(ana)).toBeNull();
      app.act(ana, { kind: "toggle", tab: "engine:stock" });
      yield* app.prefs.forget(elsewhere).pipe(phone.cache);
      expect(yield* phone.launch().chosen(ana)).toEqual(["chats", "files", "engine:stock"]);
    }),
  );

  it.effect("never brings back a forgotten bar from changes that were still being written", () =>
    Effect.gen(function* () {
      const phone = makePhone();
      const writing = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const app = phone.launch(
        Deferred.succeed(writing, undefined).pipe(Effect.andThen(Deferred.await(release))),
      );
      app.registry.mount(app.prefs.chosenAtom(ana));
      yield* app.chosen(ana);
      app.act(ana, { kind: "toggle", tab: "engine:clinic" });
      yield* Deferred.await(writing);
      const forgetting = yield* app.prefs
        .forget(environmentId)
        .pipe(phone.cache, Effect.forkChild({ startImmediately: true }));
      // Behind the forget, which waits for the first one's write.
      app.act(ana, { kind: "toggle", tab: "engine:stock" });
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(forgetting);
      yield* app.prefs.forget(elsewhere).pipe(phone.cache);
      expect(yield* app.settled(ana)).toBeNull();
      expect(yield* phone.launch().chosen(ana)).toBeNull();

      // Nor by going back to it when a later one can't be written.
      phone.disk.full = true;
      app.act(ana, { kind: "toggle", tab: "engine:repairs" });
      yield* app.until(app.prefs.failedAtom(ana));
      expect(yield* app.settled(ana)).toBeNull();
    }),
  );
});
