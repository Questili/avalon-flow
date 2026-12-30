import { AvalonCacheEviction } from "@t3tools/client-runtime/avalon/avalonStreams";
import { EnvironmentQueryStore } from "@t3tools/client-runtime/state/query-persistence";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { MobileDatabase } from "../../../persistence/mobile-database";

const KIND = "kin";
const VERSION = 1;
const INDEX_KEY = "index";
/** The inbox plus the most recently saved chats; older entries are evicted. */
export const AVALON_CACHE_MAX_ENTRIES = 40;
/** The company's directory, which finds the host and its people offline. */
export const AVALON_ORGS_CACHE_KEY = "orgs";
/** The bar as last drawn from a live answer. */
export const AVALON_DOCK_CACHE_KEY = "phone-dock-v1";
/** One small row each that a cold start needs, so chats never evict them. They go with the person. */
const KEPT_KEYS: ReadonlySet<string> = new Set([AVALON_ORGS_CACHE_KEY, AVALON_DOCK_CACHE_KEY]);
/** A record past this is not worth the disk; the next live answer replaces it anyway. */
export const AVALON_CACHE_MAX_PAYLOAD_BYTES = 512 * 1024;

/** Whose cache this is (absent until the host first answers), and every key, most recent first. */
const AvalonCacheIndex = Schema.Struct({
  identity: Schema.optionalKey(Schema.NullOr(Schema.String)),
  keys: Schema.Array(Schema.String),
});
const indexCodec = Schema.fromJsonString(Schema.toCodecJson(AvalonCacheIndex));
const decodeIndex = Schema.decodeUnknownOption(indexCodec);
const encodeIndex = Schema.encodeSync(indexCodec);

const encoder = new TextEncoder();

// Index read-modify-writes from concurrent streams must not interleave.
const indexLock = Semaphore.makeUnsafe(1);
// One identity sync per host at a time across sweep and index commit, so concurrent orgs reads
// never fire a second session end before the new person is persisted.
const identityLocks = new Map<EnvironmentId, Semaphore.Semaphore>();
const identityLockFor = (environmentId: EnvironmentId) => {
  let lock = identityLocks.get(environmentId);
  if (lock === undefined) {
    lock = Semaphore.makeUnsafe(1);
    identityLocks.set(environmentId, lock);
  }
  return lock;
};

const rowKey = (key: string) => `v${VERSION}:${key}`;

type Database = MobileDatabase["Service"];

const readIndex = (database: Database, environmentId: EnvironmentId) =>
  database.loadCache(environmentId, KIND, INDEX_KEY).pipe(
    Effect.map(Option.flatMap(decodeIndex)),
    Effect.catch(() => Effect.succeedNone),
  );

const writeIndex = (
  database: Database,
  environmentId: EnvironmentId,
  index: typeof AvalonCacheIndex.Type,
) => database.saveCache(environmentId, KIND, INDEX_KEY, VERSION, encodeIndex(index));

const dropEntry = Effect.fnUntraced(function* (
  database: Database,
  environmentId: EnvironmentId,
  key: string,
) {
  yield* database.removeCache(environmentId, KIND, rowKey(key));
  const index = yield* readIndex(database, environmentId);
  if (Option.isNone(index)) return;
  yield* writeIndex(database, environmentId, {
    ...index.value,
    keys: index.value.keys.filter((held) => held !== key),
  });
});

function makeStore(database: Database): NonNullable<typeof EnvironmentQueryStore.Service> {
  return {
    load: (environmentId, key) =>
      database
        .loadCache(environmentId, KIND, rowKey(key))
        .pipe(Effect.catch(() => Effect.succeedNone)),
    save: Effect.fn("AvalonCache.save")(
      function* (environmentId, key, payload) {
        if (encoder.encode(payload).length > AVALON_CACHE_MAX_PAYLOAD_BYTES) {
          // What it replaces is out of date, and would open as current after a restart.
          yield* dropEntry(database, environmentId, key);
          return;
        }
        yield* database.saveCache(environmentId, KIND, rowKey(key), VERSION, payload);
        if (KEPT_KEYS.has(key)) return;
        const index = Option.getOrElse(
          yield* readIndex(database, environmentId),
          (): typeof AvalonCacheIndex.Type => ({ keys: [] }),
        );
        // An older build listed the kept ones here too.
        const keys = [key, ...index.keys.filter((held) => held !== key && !KEPT_KEYS.has(held))];
        for (const evicted of keys.slice(AVALON_CACHE_MAX_ENTRIES)) {
          yield* database.removeCache(environmentId, KIND, rowKey(evicted));
        }
        yield* writeIndex(database, environmentId, {
          ...index,
          keys: keys.slice(0, AVALON_CACHE_MAX_ENTRIES),
        });
      },
      indexLock.withPermit,
      Effect.catch(() => Effect.logWarning("Avalon cache save failed")),
    ),
  };
}

/** Runs Avalon's `persistQuery` loads and saves against the `kin` cache kind. */
export const withAvalonCache = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  MobileDatabase.use((database) =>
    effect.pipe(Effect.provideService(EnvironmentQueryStore, makeStore(database))),
  );

/** Runs an Avalon stream against the `kin` cache kind: its loads, saves and evictions. */
export const withAvalonCacheStream = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  Stream.unwrap(
    MobileDatabase.use((database) =>
      Effect.succeed(
        stream.pipe(
          Stream.provideService(EnvironmentQueryStore, makeStore(database)),
          Stream.provideService(AvalonCacheEviction, (environmentId, key) =>
            removeAvalonCacheEntry(environmentId, key).pipe(
              Effect.provideService(MobileDatabase, database),
            ),
          ),
        ),
      ),
    ),
  );

export const removeAvalonCacheEntry = Effect.fn("AvalonCache.remove")(function* (
  environmentId: EnvironmentId,
  key: string,
) {
  const database = yield* MobileDatabase;
  yield* dropEntry(database, environmentId, key).pipe(
    indexLock.withPermit,
    Effect.catch(() => Effect.logWarning("Avalon cache remove failed")),
  );
});

/**
 * Drops an environment's Avalon cache when the person it maps this session to changes, so a re-paired
 * phone never shows the previous person's inbox. `null` is a host with no identity. `sweep` hears
 * whether the person changed, or the cache could not say; the new person is recorded only once it
 * says the previous one's outbox is gone, so a failed sweep runs again on the next answer.
 */
export const syncAvalonCacheIdentity = Effect.fn("AvalonCache.syncIdentity")(function* (
  environmentId: EnvironmentId,
  identity: string | null,
  sweep: (changed: boolean) => Effect.Effect<boolean>,
) {
  const database = yield* MobileDatabase;
  yield* Effect.gen(function* () {
    const changed = yield* Effect.gen(function* () {
      const index = yield* readIndex(database, environmentId);
      if (Option.isNone(index) || index.value.identity === undefined) {
        // Saved before the host first answered: it was this session's, so adopt it.
        yield* writeIndex(database, environmentId, {
          identity,
          keys: Option.match(index, { onNone: () => [], onSome: (held) => held.keys }),
        });
        return false;
      }
      if (index.value.identity === identity) return false;
      yield* database.clearCacheKind(environmentId, KIND);
      yield* writeIndex(database, environmentId, { identity: index.value.identity, keys: [] });
      return true;
    }).pipe(
      indexLock.withPermit,
      Effect.catch(() => Effect.as(Effect.logWarning("Avalon cache identity sync failed"), true)),
    );
    if (!(yield* sweep(changed)) || !changed) return;
    yield* Effect.gen(function* () {
      const index = yield* readIndex(database, environmentId);
      yield* writeIndex(database, environmentId, {
        identity,
        keys: Option.match(index, { onNone: () => [], onSome: (held) => held.keys }),
      });
    }).pipe(
      indexLock.withPermit,
      Effect.catch(() => Effect.logWarning("Avalon cache identity sync failed")),
    );
  }).pipe(identityLockFor(environmentId).withPermit);
});

/** Drops an environment's whole Avalon cache, as when the host is removed from this phone. */
export const clearAvalonCache = Effect.fn("AvalonCache.clear")(function* (
  environmentId: EnvironmentId,
) {
  const database = yield* MobileDatabase;
  yield* database.clearCacheKind(environmentId, KIND).pipe(
    indexLock.withPermit,
    Effect.catch(() => Effect.logWarning("Avalon cache clear failed")),
  );
});
