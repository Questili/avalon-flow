import { useAtomValue } from "@effect/atom-react";
import { persistQuery } from "@t3tools/client-runtime/state/query-persistence";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import {
  avalonBarOrderAtom,
  avalonEngineShownAtom,
  useAvalonEngineSpaces,
} from "../engine/useAvalonEngine";
import {
  buildAvalonPhoneCachedDock,
  avalonPhoneDockLayout,
  avalonPhoneDockMutate,
  AvalonPhoneCachedDockSchema,
  normalizeAvalonPhoneCachedDock,
  type AvalonPhoneCachedDock,
  type AvalonPhoneDockAction,
  type AvalonPhoneDockMutation,
} from "../avalonPhoneDock";
import { AVALON_DOCK_CACHE_KEY, withAvalonCache } from "./avalonCache";
import { avalonDockPrefs } from "./avalonClient";
import {
  avalonHomeTabAtom,
  avalonTargetScope,
  selectAvalonHomeTab,
  setAvalonHomeTab,
} from "./avalonHomeTab";
import { useAvalonHostAt } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

const dockCache = persistQuery(AvalonPhoneCachedDockSchema);
/** Before the host has said who this is, whose bar to show isn't known either. */
const nobodysAtom = Atom.make<AsyncResult.AsyncResult<readonly string[] | null, unknown>>(
  AsyncResult.initial(),
);
const notFailedAtom = Atom.make(false);

/** The dynamic phone dock last drawn from a live answer, for a cold start before the host answers. */
export const avalonPhoneCachedDockAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom(
      Effect.gen(function* () {
        const stored = yield* withAvalonCache(dockCache.load(environmentId, AVALON_DOCK_CACHE_KEY));
        return Option.getOrNull(Option.map(stored, normalizeAvalonPhoneCachedDock));
      }),
    )
    .pipe(Atom.withLabel(`avalon:phone-dock-cache:${environmentId}`)),
);

export const saveAvalonPhoneCachedDockAtom = connectionAtomRuntime.fn(
  (input: { readonly environmentId: EnvironmentId; readonly snapshot: AvalonPhoneCachedDock }) =>
    withAvalonCache(
      dockCache.save(
        input.environmentId,
        AVALON_DOCK_CACHE_KEY,
        buildAvalonPhoneCachedDock(input.snapshot),
      ),
    ).pipe(
      Effect.andThen(
        Effect.sync(() => appAtomRegistry.refresh(avalonPhoneCachedDockAtom(input.environmentId))),
      ),
    ),
);

/** Live Spaces, drafts, and this person's own phone dock. */
export function useAvalonPhoneDock(target: AvalonWorkTarget) {
  const host = useAvalonHostAt(target.environmentId);
  const state = useAvalonEngineSpaces(target);
  const shown = useAtomValue(avalonEngineShownAtom(target));
  // Scoped to this company and viewer, so company B's bar and open tab never overwrite A's.
  const scope = host._tag === "host" ? avalonTargetScope(host, target.orgId) : null;
  const prefResult = useAtomValue(scope === null ? nobodysAtom : avalonDockPrefs.chosenAtom(scope));
  const unsaved = useAtomValue(scope === null ? notFailedAtom : avalonDockPrefs.failedAtom(scope));

  const chosen = AsyncResult.getOrElse(prefResult, () => null);
  const spaces: readonly AvalonEngineCard[] = state._tag === "ready" ? state.value.spaces : [];
  const start = useAtomValue(avalonBarOrderAtom(target));
  const layoutOf = (tabs: readonly string[] | null) =>
    avalonPhoneDockLayout({
      spaces,
      chosen: tabs,
      start: start ?? [],
    });
  const layout = layoutOf(chosen);
  const decided = chosen !== null || start !== null || state._tag !== "ready";
  const answered = state._tag !== "loading" && prefResult._tag !== "Initial" && decided;
  const known = state._tag === "ready" && prefResult._tag === "Success" && decided;

  const apply = (action: AvalonPhoneDockAction): AvalonPhoneDockMutation => {
    if (scope === null) return { kind: "noop" };
    const result = avalonDockPrefs.change(scope, (now) => {
      const { places, tabs } = layoutOf(now);
      return avalonPhoneDockMutate({ spaces: places, tabs, action });
    });
    if (result.kind === "save") {
      // Whoever is still where the app opened stays there when another tab becomes the first,
      // unless they just took that one off.
      const open =
        selectAvalonHomeTab(appAtomRegistry.get(avalonHomeTabAtom), scope) ??
        layout.tabs[0] ??
        null;
      const kept = result.chosen === null || open === null || result.chosen.includes(open);
      setAvalonHomeTab(appAtomRegistry, scope, kept ? open : null);
    }
    return result;
  };

  return {
    ...layout,
    // One that changes a live Space is said on that Space, never as a second one of its name.
    drafts: state._tag === "ready" ? shown.drafts.filter((draft) => !draft.changes) : [],
    state,
    answered,
    known,
    customized: chosen !== null,
    /** The last change to the bar couldn't be kept on this phone, so it went back. */
    unsaved,
    /** The person's own bar is read, so a change builds on it. */
    editable: state._tag === "ready" && prefResult._tag !== "Initial",
    apply,
    refresh: state.refresh,
  };
}
