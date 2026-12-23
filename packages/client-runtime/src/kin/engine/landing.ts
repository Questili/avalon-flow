import type { KinOrgId } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "../kinAccess.ts";
import { kinGuardedRead } from "../kinClient.ts";

/**
 * Where a link that names only a record leads: its id, its number, or the key it had before Spaces.
 * `found` is null for one that isn't here or isn't this person's to open.
 */
export function makeKinRecordLanding<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const read = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:landing:read",
      tag: "kin.engine.resolveKey",
    }),
  );
  return createKinQueryAtomFamily(runtime, {
    label: "kin:engine:landing",
    execute: (input: { readonly orgId: KinOrgId; readonly key: string }) => read(input),
    staleTimeMs: 5_000,
  });
}
