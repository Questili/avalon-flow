import type {
  EnvironmentId,
  KinBellItem,
  KinBellListInput,
  KinBellPage,
  KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import { kinGuardedRead } from "./kinClient.ts";
import { createKinRefreshTriggers } from "./kinRefresh.ts";
import type { KinScreenTarget } from "./kinScreenReads.ts";

interface KinBellShown {
  /** Null until the first page came. */
  readonly items: ReadonlyArray<KinBellItem> | null;
  readonly unread: number;
  /** Its last page: all of them read, one still coming, or one that failed and can be read again. */
  readonly end: "all" | "more" | "loading" | "failed";
  /** What that last page was asked with. */
  readonly last: KinBellListInput | null;
}
const NOTHING: KinBellShown = { items: null, unread: 0, end: "all", last: null };

/** One person's bell on one app's connection. It reads again when the host moves `bell`. */
export function makeKinBellClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const listRead = createKinRpcCommand(runtime, { label: "kin:bell:read", tag: "kin.bell.list" });
  const readPage = kinGuardedRead(listRead);
  const page = createKinQueryAtomFamily(runtime, {
    label: "kin:bell",
    execute: Effect.fn("KinBellClient.list")(function* (input: KinBellListInput) {
      return yield* readPage(input);
    }),
    staleTimeMs: 30_000,
    refreshTrigger: createKinRefreshTriggers(runtime)("bell"),
  });
  const shown = Atom.family((key: string) => {
    const [environmentId, orgId, pages] = JSON.parse(key) as [EnvironmentId, KinOrgId, number];
    return Atom.make((get): KinBellShown => {
      const items: Array<KinBellItem> = [];
      let first: KinBellPage | undefined;
      let last: KinBellListInput = { orgId };
      let next: number | undefined;
      let at = 0;
      do {
        const read = get(page({ environmentId, input: last }));
        const got = AsyncResult.getOrElse(read, () => null);
        if (got === null) {
          const end = read._tag === "Failure" && !read.waiting ? "failed" : "loading";
          return {
            items: first === undefined ? null : items,
            unread: first?.unread ?? 0,
            end,
            last,
          };
        }
        first ??= got;
        items.push(...got.items);
        next = got.next;
        at += 1;
        if (next !== undefined && at < pages) last = { orgId, before: next };
      } while (next !== undefined && at < pages);
      return { items, unread: first.unread, end: next === undefined ? "all" : "more", last };
    });
  });
  const none = Atom.make(NOTHING);
  return {
    listRead,
    /** The newest `pages` pages as one list. */
    shown: (target: KinScreenTarget | null, pages = 1) =>
      target === null ? none : shown(JSON.stringify([target.environmentId, target.orgId, pages])),
    page,
    read: createKinRpcCommand(runtime, { label: "kin:bell:mark-read", tag: "kin.bell.read" }),
  };
}

export type KinBellClient = ReturnType<typeof makeKinBellClient>;
