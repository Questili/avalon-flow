import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type * as Atom from "effect/reactivity/Atom";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";

/**
 * Where a link that names only a record leads: its id, its number, or the key it had before Spaces.
 * `found` is null for one that isn't here or isn't this person's to open.
 */
export function makeAvalonRecordLanding<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const read = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:landing:read",
      tag: "avalon.engine.resolveKey",
    }),
  );
  return createAvalonQueryAtomFamily(runtime, {
    label: "avalon:engine:landing",
    execute: (input: { readonly orgId: AvalonOrgId; readonly key: string }) => read(input),
    staleTimeMs: 5_000,
  });
}
