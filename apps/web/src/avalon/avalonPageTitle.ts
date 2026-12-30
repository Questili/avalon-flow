import { useEffect } from "react";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../rpc/atomRegistry";

/** What the open Avalon page is called, for the browser tab; null while it has no name yet. */
export const avalonPageTitleAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);

/** Names the browser tab after the open page. A page inside another passes null. */
export function useAvalonPageTitle(title: string | null) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the browser tab's title lives outside React.
  useEffect(() => {
    if (title === null) return;
    appAtomRegistry.set(avalonPageTitleAtom, title);
    return () => appAtomRegistry.set(avalonPageTitleAtom, null);
  }, [title]);
}
