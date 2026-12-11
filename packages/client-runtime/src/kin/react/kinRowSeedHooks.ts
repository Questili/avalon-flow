import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { environmentSessionGenerationAtom } from "../../state/runtime.ts";
import { kinAccessMeAtom } from "../kinAccess.ts";
import { kinRowSeedsFor, type KinRowSeedKind, type KinRowSeedMap } from "../kinRowSeeds.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";

const nullAtom = Atom.make<null>(null).pipe(Atom.keepAlive);
const zeroAtom = Atom.make(0).pipe(Atom.keepAlive);

/** Read a viewer-scoped row seed for an entity detail view while its detail RPC loads. */
export function useKinRowSeed<K extends KinRowSeedKind, R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER> | null | undefined,
  { environmentId, orgId }: KinScreenTarget,
  kind: K,
  id: string,
  enabled = true,
): KinRowSeedMap[K] | null {
  const active = enabled && runtime != null;
  const viewer =
    useAtomValue(active ? kinAccessMeAtom(runtime, environmentId) : nullAtom)?.personId ?? null;
  const sessionGen =
    useAtomValue(active ? environmentSessionGenerationAtom(runtime, environmentId) : zeroAtom) ?? 0;
  if (!active) return null;
  return kinRowSeedsFor(runtime).get({ environmentId, orgId, viewer, sessionGen }, kind, id);
}
