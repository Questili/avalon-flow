import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  avalonGate,
  type AvalonGate,
  type AvalonPermission,
} from "@t3tools/client-runtime/avalon/avalonAccess";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { useEffect } from "react";

import { environmentCatalog } from "../../../connection/catalog";
import { connectionAtomRuntime } from "../../../connection/runtime";
import * as MobileSecureStorage from "../../../persistence/mobile-secure-storage";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { avalonCachedOrgsAtom, avalonClient, markAvalonHostKnown } from "./avalonClient";
import {
  avalonHostLink,
  avalonHostIdToSave,
  makeAvalonHostAtoms,
  type AvalonHost,
  type AvalonRouteHost,
} from "@t3tools/client-runtime/avalon/avalonHost";

const AVALON_HOST_STORAGE_KEY = "kin.hostEnvironmentId";

export const savedAvalonHostAtom = connectionAtomRuntime.atom(
  Effect.gen(function* () {
    const storage = yield* MobileSecureStorage.MobileSecureStorage;
    const id = yield* storage.getItem(AVALON_HOST_STORAGE_KEY);
    return id === null ? null : EnvironmentId.make(id);
  }).pipe(Effect.orElseSucceed(() => null)),
);

const saveAvalonHostAtom = connectionAtomRuntime.fn((environmentId: EnvironmentId, get) =>
  MobileSecureStorage.MobileSecureStorage.pipe(
    Effect.flatMap((storage) => storage.setItem(AVALON_HOST_STORAGE_KEY, environmentId)),
    // Re-read so `saved` matches what was written and the write isn't repeated.
    Effect.andThen(Effect.sync(() => get.refresh(savedAvalonHostAtom))),
    Effect.catch(() => Effect.logWarning("Saving the Avalon host failed")),
  ),
);

const avalonCachedOrgs = (get: Atom.AtomContext) => (environmentId: EnvironmentId) => {
  const cached = get(avalonCachedOrgsAtom(environmentId));
  return cached._tag === "Initial" ? undefined : AsyncResult.getOrElse(cached, () => null);
};

const avalonHostAtoms = makeAvalonHostAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  presentationsAtom: environmentPresentations.presentationsAtom,
  orgs: avalonClient.orgs,
  cachedOrgs: avalonCachedOrgs,
  savedHostId: (get) => {
    const saved = get(savedAvalonHostAtom);
    return saved._tag === "Initial" ? undefined : AsyncResult.getOrElse(saved, () => null);
  },
  markKnown: markAvalonHostKnown,
});
export const avalonHostAtom = avalonHostAtoms.hostAtom;
export const avalonHostAtAtom = avalonHostAtoms.hostAtAtom;

/** Whether the host a route names is reachable right now, asked at the moment of a change. */
export function avalonHostConnected(environmentId: EnvironmentId): boolean {
  const host = appAtomRegistry.get(avalonHostAtAtom(environmentId));
  return host._tag === "host" && host.connected;
}

/** Waits a while for a host that is being reached again; false when it isn't by then. */
export const avalonHostBack = (environmentId: EnvironmentId): Promise<boolean> =>
  Effect.runPromise(
    AtomRegistry.toStream(appAtomRegistry, avalonHostAtAtom(environmentId)).pipe(
      Stream.filter((host) => host._tag === "host" && host.connected),
      Stream.runHead,
      Effect.timeoutOption("15 seconds"),
      Effect.map((found) => Option.isSome(Option.flatten(found))),
    ),
  );

/** What a page gated on one permission shows before its reads; null once it may read. */
export function useAvalonGate(
  permission: Atom.Atom<AvalonPermission>,
  environmentId: EnvironmentId,
): AvalonGate {
  return avalonGate(useAtomValue(permission), avalonHostLink(useAvalonHostAt(environmentId)));
}

/** The Avalon host a route names, connected or not; `unpaired` when it left the catalog. */
export function useAvalonHostAt(environmentId: EnvironmentId): AvalonRouteHost {
  return useAtomValue(avalonHostAtAtom(environmentId));
}

/** The connected environment that hosts Avalon. `none` on plain T3 servers and with Avalon off. */
export function useAvalonHost(): AvalonHost {
  const host = useAtomValue(avalonHostAtom);
  const saved = AsyncResult.getOrElse(useAtomValue(savedAvalonHostAtom), () => null);
  const save = useAtomSet(saveAvalonHostAtom);
  const toSave = avalonHostIdToSave(host);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the discovered host to device storage so a cold start offline can show its cache
  useEffect(() => {
    if (toSave !== null && toSave !== saved) save(toSave);
  }, [toSave, saved, save]);
  return host;
}

/** Makes the computer standing in the usual one, so Avalon opens there first from now on. */
export function useAvalonHostChooser(): (environmentId: EnvironmentId) => void {
  return useAtomSet(saveAvalonHostAtom);
}
