import type { KinBlocksRecentInput, KinBlocksTopInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import type { kinGuardedRead } from "./kinClient.ts";

/** The developer panel's reads, for the owner and co-owners alone (the host checks too). */
export function makeKinBlocks<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof kinGuardedRead,
) {
  const top = createKinRpcCommand(runtime, { label: "kin:blocks:top", tag: "kin.blocks.top" });
  const readTop = guardedRead(top);
  const recent = createKinRpcCommand(runtime, {
    label: "kin:blocks:recent",
    tag: "kin.blocks.recent",
  });
  const readRecent = guardedRead(recent);
  return {
    /** Its `permissionAtom` is whether this person may turn developer mode on at all. */
    blocksTopRead: top,
    blocksTop: createKinQueryAtomFamily(runtime, {
      label: "kin:blocks:top",
      execute: Effect.fn("KinClient.blocksTop")(function* (input: KinBlocksTopInput) {
        return yield* readTop(input);
      }),
      staleTimeMs: 60_000,
    }),
    /** The first page; `blocksRecentRead` reads each page after it. */
    blocksRecent: createKinQueryAtomFamily(runtime, {
      label: "kin:blocks:recent",
      execute: Effect.fn("KinClient.blocksRecent")(function* (input: KinBlocksRecentInput) {
        return yield* readRecent(input);
      }),
      staleTimeMs: 60_000,
    }),
    blocksRecentRead: recent,
  };
}
