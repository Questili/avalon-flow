import { persistQuery } from "@t3tools/client-runtime/state/query-persistence";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { MobileDatabase } from "../../../persistence/mobile-database";
import {
  avalonPhoneDockChosen,
  AvalonPhoneDockPrefSchema,
  type AvalonPhoneDockMutation,
} from "../avalonPhoneDock";
import { removeAvalonCacheEntry, withAvalonCache } from "./avalonCache";
import { avalonHomeTabScopeKey, type AvalonHomeTabScope } from "./avalonHomeTab";

/** The tabs a person chose, in order. Null follows the default bar. */
type Chosen = readonly string[] | null;

interface Held {
  /** Chosen since the app opened, whether or not it is written yet; null shows what is stored. */
  readonly now: { readonly tabs: Chosen } | null;
  /** The last of those that was written, to go back to. */
  readonly written: { readonly tabs: Chosen } | null;
  /** Counts changes, so only the newest one's failure takes the bar back. */
  readonly change: number;
  /** The last change wasn't kept. */
  readonly failed: boolean;
}
const NOTHING: Held = { now: null, written: null, change: 0, failed: false };

const Saved = Schema.fromJsonString(Schema.Record(Schema.String, AvalonPhoneDockPrefSchema));
const decode = Schema.decodeUnknownOption(Saved);
const encode = Schema.encodeSync(Saved);

// Before it had a store of its own, the choice was one more row of the cache, by company.
const cachedPref = persistQuery(AvalonPhoneDockPrefSchema);
const cachedPrefKey = (orgId: string) => `phone-dock-pref:${orgId}`;

/**
 * The bar each person chose, per computer and company. It has a place of its own because chats
 * evict the oldest rows of the device cache. A change shows at once and the next one builds on it;
 * writes follow one at a time.
 */
export function makeAvalonDockPrefs<R, ER, E>(app: {
  readonly runtime: Atom.AtomRuntime<MobileDatabase | R, ER>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly storage: {
    readonly read: Effect.Effect<string | null, E, R>;
    readonly write: (text: string) => Effect.Effect<void, E, R>;
  };
}) {
  const { registry, runtime, storage } = app;
  const lock = Semaphore.makeUnsafe(1);
  /** The bars read or changed since the app opened. */
  const touched = new Set<string>();
  /** How often each computer was forgotten: a change made before the last time is never written. */
  const forgets = new Map<string, number>();
  const forgetsOf = (environmentId: string) => forgets.get(environmentId) ?? 0;

  const readAll = storage.read.pipe(
    Effect.map((text) => (text === null ? {} : Option.getOrElse(decode(text), () => ({})))),
  );
  const writeOne = Effect.fnUntraced(function* (key: string, tabs: Chosen) {
    yield* storage.write(encode({ ...(yield* readAll), [key]: { v: 2, tabs } }));
  });

  const load = Effect.fn("AvalonDockPrefs.load")(function* (key: string) {
    touched.add(key);
    const saved = (yield* readAll)[key];
    if (saved !== undefined) return avalonPhoneDockChosen(saved);
    const [environment = "", orgId = ""] = key.split("\u0000");
    const environmentId = EnvironmentId.make(environment);
    const cached = yield* withAvalonCache(cachedPref.load(environmentId, cachedPrefKey(orgId)));
    if (Option.isNone(cached)) return null;
    const tabs = avalonPhoneDockChosen(cached.value);
    yield* writeOne(key, tabs).pipe(
      Effect.andThen(removeAvalonCacheEntry(environmentId, cachedPrefKey(orgId))),
      Effect.catch(() => Effect.logWarning("Moving the saved bar out of the cache failed")),
    );
    return tabs;
  }, lock.withPermit);

  const storedAtom = Atom.family((key: string) =>
    runtime.atom(load(key)).pipe(Atom.withLabel("avalon:dock-pref:stored")),
  );
  const heldAtom = Atom.family((_key: string) => Atom.make<Held>(NOTHING).pipe(Atom.keepAlive));
  const chosenByKey = Atom.family((key: string) =>
    Atom.make((get): AsyncResult.AsyncResult<Chosen, E | ER> => {
      const { now } = get(heldAtom(key));
      return now === null ? get(storedAtom(key)) : AsyncResult.success(now.tabs);
    }),
  );
  const failedByKey = Atom.family((key: string) => Atom.make((get) => get(heldAtom(key)).failed));

  const settle = (key: string, change: number, tabs: Chosen, kept: boolean) => {
    const held = registry.get(heldAtom(key));
    if (kept) registry.set(heldAtom(key), { ...held, written: { tabs } });
    // A newer change holds this one too, and is still to be written.
    else if (held.change === change)
      registry.set(heldAtom(key), { ...held, now: held.written, failed: true });
  };
  // Concurrent, or a second change would interrupt the first one's write.
  const saveAtom = runtime.fn(
    Effect.fnUntraced(function* (input: {
      readonly environmentId: EnvironmentId;
      readonly forgets: number;
      readonly key: string;
      readonly change: number;
      readonly tabs: Chosen;
    }) {
      if (input.forgets !== forgetsOf(input.environmentId)) return;
      const kept = yield* writeOne(input.key, input.tabs).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.as(Effect.logWarning("Saving the phone's bar failed"), false)),
      );
      settle(input.key, input.change, input.tabs, kept);
    }, lock.withPermit),
    { concurrent: true },
  );
  let mounted = false;

  return {
    chosenAtom: (scope: AvalonHomeTabScope) => chosenByKey(avalonHomeTabScopeKey(scope)),
    failedAtom: (scope: AvalonHomeTabScope) => failedByKey(avalonHomeTabScopeKey(scope)),
    /** `next` gets what is chosen this moment, which can be newer than what the caller drew. */
    change: (
      scope: AvalonHomeTabScope,
      next: (chosen: Chosen) => AvalonPhoneDockMutation,
    ): AvalonPhoneDockMutation => {
      const key = avalonHomeTabScopeKey(scope);
      const chosen = registry.get(chosenByKey(key));
      const held = registry.get(heldAtom(key));
      if (chosen._tag === "Initial") return { kind: "noop" };
      // Being read again, so the value still at hand may be one that was just forgotten.
      if (chosen._tag === "Success" && chosen.waiting) return { kind: "noop" };
      if (chosen._tag === "Failure") {
        // The bar on screen isn't the one they chose, so building on it would lose theirs.
        registry.set(heldAtom(key), { ...held, failed: true });
        registry.refresh(storedAtom(key));
        return { kind: "noop" };
      }
      const result = next(chosen.value);
      if (result.kind !== "save") return result;
      const change = held.change + 1;
      touched.add(key);
      registry.set(heldAtom(key), {
        ...held,
        now: { tabs: result.chosen },
        change,
        failed: false,
      });
      // Held for good: the sheet a change was made on may close before it is written.
      if (!mounted) registry.mount(saveAtom);
      mounted = true;
      const { environmentId } = scope;
      registry.set(saveAtom, {
        environmentId,
        forgets: forgetsOf(environmentId),
        key,
        change,
        tabs: result.chosen,
      });
      return result;
    },
    /** Drops everyone's bars of a computer this phone left. */
    forget: Effect.fn("AvalonDockPrefs.forget")(function* (environmentId: EnvironmentId) {
      const prefix = `${environmentId}\u0000`;
      yield* Effect.gen(function* () {
        const all = Object.entries(yield* readAll);
        const others = all.filter(([key]) => !key.startsWith(prefix));
        if (others.length < all.length) yield* storage.write(encode(Object.fromEntries(others)));
      }).pipe(Effect.catch(() => Effect.logWarning("Dropping the phone's saved bar failed")));
      forgets.set(environmentId, forgetsOf(environmentId) + 1);
      for (const key of [...touched].filter((one) => one.startsWith(prefix))) {
        // Before the refresh, which adds it again if someone still shows it.
        touched.delete(key);
        registry.set(heldAtom(key), NOTHING);
        registry.refresh(storedAtom(key));
      }
    }, lock.withPermit),
  };
}
