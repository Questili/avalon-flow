import { useAtomValue } from "@effect/atom-react";
import {
  kinDeveloperSection,
  kinDeveloperServer,
  type KinDeveloperSection,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import * as MobileSecureStorage from "../../../persistence/mobile-secure-storage";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { kinHostAtAtom } from "./useKinHost";

const STORAGE_KEY = "kin.developer";
const Saved = Schema.fromJsonString(
  Schema.Struct({ on: Schema.Boolean, section: Schema.NullOr(Schema.String) }),
);
const decode = Schema.decodeUnknownOption(Saved);
const encode = Schema.encodeSync(Saved);
const OFF = { on: false, section: null } as const;

const read = MobileSecureStorage.MobileSecureStorage.pipe(
  Effect.flatMap((storage) => storage.getItem(STORAGE_KEY)),
  Effect.map((saved) => (saved === null ? OFF : Option.getOrElse(decode(saved), () => OFF))),
);

/** Developer mode on this phone, and the section its screen showed last; off until turned on here. */
export const kinDeveloperSavedAtom = connectionAtomRuntime.atom(
  read.pipe(Effect.orElseSucceed(() => OFF)),
);

const saveAtom = connectionAtomRuntime.fn(
  (change: { readonly on?: boolean; readonly section?: KinDeveloperSection }, get) =>
    read.pipe(
      Effect.orElseSucceed(() => OFF),
      Effect.flatMap((saved) =>
        MobileSecureStorage.MobileSecureStorage.pipe(
          Effect.flatMap((storage) =>
            storage.setItem(
              STORAGE_KEY,
              encode({ on: change.on ?? saved.on, section: change.section ?? saved.section }),
            ),
          ),
        ),
      ),
      Effect.andThen(Effect.sync(() => get.refresh(kinDeveloperSavedAtom))),
      Effect.catch(() => Effect.logWarning("Saving developer mode failed")),
    ),
);

export const setKinDeveloperOn = (on: boolean) => appAtomRegistry.set(saveAtom, { on });
export const saveKinDeveloperSection = (section: KinDeveloperSection) =>
  appAtomRegistry.set(saveAtom, { section });

/** Whether developer mode is on here; a local read, so a chat pays nothing for it while off. */
export function useKinDeveloperOn(): boolean {
  return AsyncResult.getOrElse(useAtomValue(kinDeveloperSavedAtom), () => OFF).on;
}

export function useKinDeveloperLastSection(): KinDeveloperSection | null {
  return kinDeveloperSection(
    AsyncResult.getOrElse(useAtomValue(kinDeveloperSavedAtom), () => OFF).section,
  );
}

/** Every paired server that answered as Avalon Flow; read only while the screen is open. */
export const kinDeveloperServersAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([id, presentation]) =>
    kinDeveloperServer(get(kinHostAtAtom(id)))
      ? [{ id, label: presentation.entry.target.label }]
      : [],
  ),
).pipe(Atom.withLabel("kin:developer:servers"));
