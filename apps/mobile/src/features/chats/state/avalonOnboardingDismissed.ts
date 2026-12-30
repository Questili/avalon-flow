import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../../../connection/runtime";
import * as MobileSecureStorage from "../../../persistence/mobile-secure-storage";

const STORAGE_KEY = "kin.onboardingDismissed";
const Dismissed = Schema.fromJsonString(Schema.Array(Schema.String));
const decode = Schema.decodeUnknownOption(Dismissed);
const encode = Schema.encodeSync(Dismissed);

const read = MobileSecureStorage.MobileSecureStorage.pipe(
  Effect.flatMap((storage) => storage.getItem(STORAGE_KEY)),
  Effect.map((saved) => (saved === null ? [] : Option.getOrElse(decode(saved), () => []))),
);

/** Which `(environmentId:orgId:personId)` keys dismissed the home onboarding card on this phone. */
export const avalonOnboardingDismissedAtom = connectionAtomRuntime
  .atom(
    read.pipe(
      Effect.map((keys) => new Set(keys)),
      Effect.orElseSucceed(() => new Set<string>()),
    ),
  )
  .pipe(Atom.keepAlive);

export const dismissAvalonOnboardingAtom = connectionAtomRuntime.fn((key: string, get) =>
  read.pipe(
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
    Effect.flatMap((keys) =>
      keys.includes(key)
        ? Effect.void
        : MobileSecureStorage.MobileSecureStorage.pipe(
            Effect.flatMap((storage) => storage.setItem(STORAGE_KEY, encode([...keys, key]))),
          ),
    ),
    Effect.andThen(Effect.sync(() => get.refresh(avalonOnboardingDismissedAtom))),
    Effect.catch(() => Effect.logWarning("Saving Avalon onboarding dismissal failed")),
  ),
);
