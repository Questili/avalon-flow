import { Atom } from "effect/reactivity";

import type { KinPhoneDockTab } from "../kinPhoneDock";

/** The Kin home's open tab. */
export const kinHomeTabAtom = Atom.make<{ readonly tab: KinPhoneDockTab }>({ tab: "chats" }).pipe(
  Atom.keepAlive,
);
