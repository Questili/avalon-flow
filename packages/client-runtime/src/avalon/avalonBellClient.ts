import type {
  AvalonBellItem,
  AvalonBellListInput,
  AvalonBellPage,
  AvalonDismissedItem,
} from "@t3tools/contracts/avalonBell";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "./avalonAccess.ts";
import { avalonGuardedRead } from "./avalonClient.ts";
import { createAvalonRefreshTriggers } from "./avalonRefresh.ts";
import type { AvalonScreenTarget } from "./avalonScreenReads.ts";

interface AvalonBellShown {
  /** Null until the first page came. */
  readonly items: ReadonlyArray<AvalonBellItem> | null;
  readonly unread: number;
  /** Its last page: all of them read, one still coming, or one that failed and can be read again. */
  readonly end: "all" | "more" | "loading" | "failed";
  /** What that last page was asked with. */
  readonly last: AvalonBellListInput | null;
  /** What they dismissed and can bring back; empty from a host that doesn't say. */
  readonly dismissed: ReadonlyArray<AvalonDismissedItem>;
}
const NONE_DISMISSED: ReadonlyArray<AvalonDismissedItem> = [];
const NOTHING: AvalonBellShown = {
  items: null,
  unread: 0,
  end: "all",
  last: null,
  dismissed: NONE_DISMISSED,
};

/** One person's bell on one app's connection. It reads again when the host moves `bell`. */
export function makeAvalonBellClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const listRead = createAvalonRpcCommand(runtime, {
    label: "avalon:bell:read",
    tag: "avalon.bell.list",
  });
  const readPage = avalonGuardedRead(listRead);
  const page = createAvalonQueryAtomFamily(runtime, {
    label: "avalon:bell",
    execute: Effect.fn("AvalonBellClient.list")(function* (input: AvalonBellListInput) {
      return yield* readPage(input);
    }),
    staleTimeMs: 30_000,
    refreshTrigger: createAvalonRefreshTriggers(runtime)("bell"),
  });
  const shown = Atom.family((key: string) => {
    const [environmentId, orgId, pages] = JSON.parse(key) as [EnvironmentId, AvalonOrgId, number];
    return Atom.make((get): AvalonBellShown => {
      const items: Array<AvalonBellItem> = [];
      let first: AvalonBellPage | undefined;
      let last: AvalonBellListInput = { orgId };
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
            dismissed: first?.dismissed ?? NONE_DISMISSED,
          };
        }
        first ??= got;
        items.push(...got.items);
        next = got.next;
        at += 1;
        if (next !== undefined && at < pages) last = { orgId, before: next };
      } while (next !== undefined && at < pages);
      return {
        items,
        unread: first.unread,
        end: next === undefined ? "all" : "more",
        last,
        dismissed: first.dismissed ?? NONE_DISMISSED,
      };
    });
  });
  const none = Atom.make(NOTHING);
  return {
    listRead,
    /** The newest `pages` pages as one list. */
    shown: (target: AvalonScreenTarget | null, pages = 1) =>
      target === null ? none : shown(JSON.stringify([target.environmentId, target.orgId, pages])),
    page,
    read: createAvalonRpcCommand(runtime, {
      label: "avalon:bell:mark-read",
      tag: "avalon.bell.read",
    }),
  };
}

export type AvalonBellClient = ReturnType<typeof makeAvalonBellClient>;
