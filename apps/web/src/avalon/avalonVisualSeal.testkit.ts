import * as Atom from "effect/reactivity/Atom";

/** Whether the test's server has visuals sealed; the mocked command sets it as the server would. */
export const sealedAtom = Atom.make(false).pipe(Atom.keepAlive);
