import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../../state/atom-registry";

/** Computers this phone is signing out of or forgetting: nothing about one shows meanwhile. */
export const avalonLeavingAtom = Atom.make<ReadonlyArray<EnvironmentId>>([]).pipe(Atom.keepAlive);

/**
 * Lets computers go, all hidden at once and removed in order. Done or failed, each then leaves the
 * list: a failed removal shows it again, and the same computer joined again later (it keeps its
 * id) shows as it is. One failing doesn't stop the rest; the first failure is rethrown at the end.
 */
export async function avalonLetGo(
  environmentIds: ReadonlyArray<EnvironmentId>,
  remove: (environmentId: EnvironmentId) => Promise<unknown>,
): Promise<void> {
  appAtomRegistry.set(avalonLeavingAtom, [
    ...appAtomRegistry.get(avalonLeavingAtom),
    ...environmentIds,
  ]);
  const failures: Array<unknown> = [];
  for (const environmentId of environmentIds) {
    try {
      await remove(environmentId);
    } catch (cause) {
      failures.push(cause);
    } finally {
      appAtomRegistry.set(
        avalonLeavingAtom,
        appAtomRegistry.get(avalonLeavingAtom).filter((one) => one !== environmentId),
      );
    }
  }
  if (failures.length > 0) throw failures[0];
}

/**
 * Leaves one computer's session: ends it on the host first, so it can't keep the phone listed or
 * notified, then drops what the phone holds of it whether or not the host answered. True when the
 * host signed it out.
 */
export async function avalonSignOutThenEnd(
  signOut: () => Promise<boolean>,
  end: () => Promise<void>,
): Promise<boolean> {
  const signedOut = await signOut().catch(() => false);
  await end();
  return signedOut;
}
