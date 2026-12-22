import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { persistQuery } from "@t3tools/client-runtime/state/query-persistence";
import { EnvironmentId, KinOrgId, type KinEngineCard } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { kinBarOrderAtom, kinEngineShownAtom, useKinEngineSpaces } from "../engine/useKinEngine";
import {
  buildKinPhoneCachedDock,
  kinPhoneDockLayout,
  kinPhoneDockMutate,
  KinPhoneCachedDockSchema,
  KinPhoneDockPrefSchema,
  normalizeKinPhoneCachedDock,
  type KinPhoneCachedDock,
  type KinPhoneDockAction,
  type KinPhoneDockMutation,
} from "../kinPhoneDock";
import { withKinCache } from "./kinCache";
import type { KinWorkTarget } from "./useKinWork";

const prefCache = persistQuery(KinPhoneDockPrefSchema);
const dockCache = persistQuery(KinPhoneCachedDockSchema);
const DOCK_CACHE_KEY = "phone-dock-v1";
const prefKey = (orgId: KinOrgId) => `phone-dock-pref:${orgId}`;
const prefAtomKey = (environmentId: EnvironmentId, orgId: KinOrgId) =>
  `${environmentId}\u0000${orgId}`;

/** The Spaces this person chose to pin on the phone dock for one company. Null uses defaults. */
export const kinPhoneChosenSpacesAtom = Atom.family((key: string) => {
  const split = key.indexOf("\u0000");
  const environmentId = EnvironmentId.make(key.slice(0, split));
  const orgId = KinOrgId.make(key.slice(split + 1));
  return connectionAtomRuntime
    .atom(
      Effect.gen(function* () {
        const stored = yield* withKinCache(prefCache.load(environmentId, prefKey(orgId)));
        return Option.match(stored, {
          onNone: () => null,
          onSome: (pref) => pref.chosen,
        });
      }),
    )
    .pipe(Atom.withLabel(`kin:phone-dock-pref:${environmentId}:${orgId}`));
});

export const saveKinPhoneChosenSpacesAtom = connectionAtomRuntime.fn(
  (input: {
    readonly environmentId: EnvironmentId;
    readonly orgId: KinOrgId;
    readonly chosen: readonly string[] | null;
  }) =>
    withKinCache(
      prefCache.save(input.environmentId, prefKey(input.orgId), {
        v: 1,
        chosen: input.chosen === null ? null : [...input.chosen],
      }),
    ).pipe(
      Effect.andThen(
        Effect.sync(() =>
          appAtomRegistry.refresh(
            kinPhoneChosenSpacesAtom(prefAtomKey(input.environmentId, input.orgId)),
          ),
        ),
      ),
    ),
);

/** The dynamic phone dock last drawn from a live answer, for a cold start before the host answers. */
export const kinPhoneCachedDockAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom(
      Effect.gen(function* () {
        const stored = yield* withKinCache(dockCache.load(environmentId, DOCK_CACHE_KEY));
        return Option.getOrNull(Option.map(stored, normalizeKinPhoneCachedDock));
      }),
    )
    .pipe(Atom.withLabel(`kin:phone-dock-cache:${environmentId}`)),
);

export const saveKinPhoneCachedDockAtom = connectionAtomRuntime.fn(
  (input: { readonly environmentId: EnvironmentId; readonly snapshot: KinPhoneCachedDock }) =>
    withKinCache(
      dockCache.save(input.environmentId, DOCK_CACHE_KEY, buildKinPhoneCachedDock(input.snapshot)),
    ).pipe(
      Effect.andThen(
        Effect.sync(() => appAtomRegistry.refresh(kinPhoneCachedDockAtom(input.environmentId))),
      ),
    ),
);

/** Live Spaces, drafts, and this person's chosen Spaces on the phone dock. */
export function useKinPhoneDock(target: KinWorkTarget) {
  const state = useKinEngineSpaces(target);
  const shown = useAtomValue(kinEngineShownAtom(target));
  const prefResult = useAtomValue(
    kinPhoneChosenSpacesAtom(prefAtomKey(target.environmentId, target.orgId)),
  );
  const saveChosen = useAtomSet(saveKinPhoneChosenSpacesAtom);

  const chosen = AsyncResult.getOrElse(prefResult, () => null);
  const spaces: readonly KinEngineCard[] = state._tag === "ready" ? state.value.spaces : [];
  const start = useAtomValue(kinBarOrderAtom(target));
  const layout = kinPhoneDockLayout({ spaces, chosen, start: start ?? [] });
  const decided = chosen !== null || start !== null || state._tag !== "ready";
  const answered = state._tag !== "loading" && prefResult._tag !== "Initial" && decided;
  const known = state._tag === "ready" && prefResult._tag === "Success" && decided;

  const apply = (action: KinPhoneDockAction): KinPhoneDockMutation => {
    const result = kinPhoneDockMutate({
      spaces: layout.places,
      currentPinned: layout.pinnedSpaces,
      action,
    });
    if (result.kind === "save") {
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
    drafts: shown.drafts,
    state,
    loading: state._tag === "loading",
    answered,
    known,
    customized: chosen !== null,
    apply,
    refresh: state.refresh,
  };
}
