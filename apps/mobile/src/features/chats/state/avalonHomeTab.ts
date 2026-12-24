import { Atom } from "effect/reactivity";

import type { AvalonPhoneDockTab } from "../avalonPhoneDock";

/** The Avalon home's open tab; null is the first on the bar, where the app opens. */
export const avalonHomeTabAtom = Atom.make<{ readonly tab: AvalonPhoneDockTab | null }>({
  tab: null,
}).pipe(Atom.keepAlive);
