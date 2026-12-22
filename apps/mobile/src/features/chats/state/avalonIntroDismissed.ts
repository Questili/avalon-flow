import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import * as MobileSecureStorage from "../../../persistence/mobile-secure-storage";

const STORAGE_KEY = "avalon.chatsIntroDismissed";
const Dismissed = Schema.fromJsonString(Schema.Array(Schema.String));
const decode = Schema.decodeUnknownOption(Dismissed);
const encode = Schema.encodeSync(Dismissed);

/** One person on one Avalon, as this phone remembers them. */
export const avalonIntroPersonKey = (environmentId: string, personId: string) =>
  `${environmentId}:${personId}`;

const read = MobileSecureStorage.MobileSecureStorage.pipe(
  Effect.flatMap((storage) => storage.getItem(STORAGE_KEY)),
  Effect.map((saved) => (saved === null ? [] : Option.getOrElse(decode(saved), () => []))),
);

/** Who on this phone dismissed the line that says what Avalon is. */
export const avalonIntroDismissedAtom = connectionAtomRuntime
  .atom(
    read.pipe(
      Effect.map((keys) => new Set(keys)),
      Effect.orElseSucceed(() => new Set<string>()),
    ),
  )
  // Read once at start (`installAvalon`) and kept: read on Chats' first draw, the line popped in a
  // moment after the rows and pushed them down.
  .pipe(Atom.keepAlive);

export const dismissAvalonIntroAtom = connectionAtomRuntime.fn((person: string, get) =>
  read.pipe(
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
    Effect.flatMap((keys) =>
      keys.includes(person)
        ? Effect.void
        : MobileSecureStorage.MobileSecureStorage.pipe(
            Effect.flatMap((storage) => storage.setItem(STORAGE_KEY, encode([...keys, person]))),
          ),
    ),
    Effect.andThen(Effect.sync(() => get.refresh(avalonIntroDismissedAtom))),
    Effect.catch(() => Effect.logWarning("Saving that the Avalon intro was dismissed failed")),
  ),
);
