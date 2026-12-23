import { Atom } from "effect/reactivity";

import type { AvalonPhoneDockTab } from "../avalonPhoneDock";

/** The Avalon home's open tab. */
export const avalonHomeTabAtom = Atom.make<{ readonly tab: AvalonPhoneDockTab }>({
  tab: "chats",
}).pipe(Atom.keepAlive);
