import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { persistQuery } from "@t3tools/client-runtime/state/query-persistence";
import { EnvironmentId, AvalonOrgId, type AvalonEngineCard } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import {
  avalonBarOrderAtom,
  avalonEngineShownAtom,
  useAvalonEngineSpaces,
} from "../engine/useAvalonEngine";
import {
  buildAvalonPhoneCachedDock,
  avalonPhoneDockChosen,
  avalonPhoneDockLayout,
  avalonPhoneDockMutate,
  AvalonPhoneCachedDockSchema,
  AvalonPhoneDockPrefSchema,
  normalizeAvalonPhoneCachedDock,
  type AvalonPhoneCachedDock,
  type AvalonPhoneDockAction,
  type AvalonPhoneDockMutation,
} from "../avalonPhoneDock";
import { withAvalonCache } from "./avalonCache";
import { avalonOwnerLevelAtom } from "./avalonChatOnly";
import {
  avalonHomeTabAtom,
  avalonTargetScope,
  selectAvalonHomeTab,
  setAvalonHomeTab,
} from "./avalonHomeTab";
import { useAvalonHostAt } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

const prefCache = persistQuery(AvalonPhoneDockPrefSchema);
const dockCache = persistQuery(AvalonPhoneCachedDockSchema);
const DOCK_CACHE_KEY = "phone-dock-v1";
const prefKey = (orgId: AvalonOrgId) => `phone-dock-pref:${orgId}`;
const prefAtomKey = (environmentId: EnvironmentId, orgId: AvalonOrgId) =>
  `${environmentId}\u0000${orgId}`;

/** The tabs this person put on the phone dock for one company, in order. Null uses defaults. */
export const avalonPhoneChosenSpacesAtom = Atom.family((key: string) => {
  const split = key.indexOf("\u0000");
  const environmentId = EnvironmentId.make(key.slice(0, split));
  const orgId = AvalonOrgId.make(key.slice(split + 1));
  return connectionAtomRuntime
    .atom(
      Effect.gen(function* () {
        const stored = yield* withAvalonCache(prefCache.load(environmentId, prefKey(orgId)));
        return Option.match(stored, {
          onNone: () => null,
          onSome: avalonPhoneDockChosen,
        });
      }),
    )
    .pipe(Atom.withLabel(`avalon:phone-dock-pref:${environmentId}:${orgId}`));
});

export const saveAvalonPhoneChosenSpacesAtom = connectionAtomRuntime.fn(
  (input: {
    readonly environmentId: EnvironmentId;
    readonly orgId: AvalonOrgId;
    readonly chosen: readonly string[] | null;
  }) =>
    withAvalonCache(
      prefCache.save(input.environmentId, prefKey(input.orgId), {
        v: 2,
        tabs: input.chosen === null ? null : [...input.chosen],
      }),
    ).pipe(
      Effect.andThen(
        Effect.sync(() =>
          appAtomRegistry.refresh(
            avalonPhoneChosenSpacesAtom(prefAtomKey(input.environmentId, input.orgId)),
          ),
        ),
      ),
    ),
);

/** The dynamic phone dock last drawn from a live answer, for a cold start before the host answers. */
export const avalonPhoneCachedDockAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom(
      Effect.gen(function* () {
        const stored = yield* withAvalonCache(dockCache.load(environmentId, DOCK_CACHE_KEY));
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
        DOCK_CACHE_KEY,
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
  const prefResult = useAtomValue(
    avalonPhoneChosenSpacesAtom(prefAtomKey(target.environmentId, target.orgId)),
  );
  const saveChosen = useAtomSet(saveAvalonPhoneChosenSpacesAtom);

  const owner = useAtomValue(avalonOwnerLevelAtom(target.environmentId));
  const chosen = AsyncResult.getOrElse(prefResult, () => null);
  const spaces: readonly AvalonEngineCard[] = state._tag === "ready" ? state.value.spaces : [];
  const start = useAtomValue(avalonBarOrderAtom(target));
  const layout = avalonPhoneDockLayout({
    spaces,
    chosen,
    start: start ?? [],
    none: owner && state._tag === "ready" && spaces.length === 0,
  });
  const decided = chosen !== null || start !== null || state._tag !== "ready";
  const answered = state._tag !== "loading" && prefResult._tag !== "Initial" && decided;
  const known = state._tag === "ready" && prefResult._tag === "Success" && decided;

  const apply = (action: AvalonPhoneDockAction): AvalonPhoneDockMutation => {
    const result = avalonPhoneDockMutate({
      spaces: layout.places,
      tabs: layout.tabs,
      action,
    });
    if (result.kind === "save") {
      // Whoever is still where the app opened stays there when another tab becomes the first,
      // scoped to this company and viewer so reordering company B never overwrites company A.
      const scope = host._tag === "host" ? avalonTargetScope(host, target.orgId) : null;
      if (scope !== null) {
        const open =
          selectAvalonHomeTab(appAtomRegistry.get(avalonHomeTabAtom), scope) ??
          layout.tabs[0] ??
          null;
        setAvalonHomeTab(appAtomRegistry, scope, open);
      }
      saveChosen({
        environmentId: target.environmentId,
        orgId: target.orgId,
        chosen: result.chosen,
      });
    }
    return result;
  };

  return {
    ...layout,
    // One that changes a live Space is said on that Space, never as a second one of its name.
    drafts: shown.drafts.filter((draft) => !draft.changes),
    state,
    loading: state._tag === "loading",
    answered,
    known,
    customized: chosen !== null,
    apply,
    refresh: state.refresh,
  };
}
