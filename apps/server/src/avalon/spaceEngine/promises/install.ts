import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { spaceStore } from "../service/SpaceRecords.ts";
import { hasYetToMove } from "../oldLists.ts";
import { hasPromises, PROMISES, promisesBody } from "./builtIn.ts";

/**
 * Gives a company Promises and dates, once, with everyone on the team in it. A Space or kind of its
 * own that already goes by that name is left alone, and so is a company whose old lists still move.
 */
export const installPromises = Effect.fn("SpacePromises.install")(function* (
  orgId: AvalonOrgId,
  by: string,
) {
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  if (hasPromises(company)) return true;
  const taken =
    company.c.kinds[PROMISES] !== undefined ||
    (yield* store.kept(orgId)).some((one) => one.space === PROMISES);
  if (taken) {
    yield* Effect.logWarning("This company has its own Space named like Promises and dates", {
      orgId,
    });
    return false;
  }
  if (company.definition === 0 && (yield* hasYetToMove(orgId))) return false;
  const done = yield* store.publish(orgId, {
    sources: [...company.sources, { space: PROMISES, version: 1, body: promisesBody() }],
    over: company.definition,
    checkId: "built-in",
    by,
    notes: [{ did: "published", space: PROMISES, version: 1, said: ["Part of Avalon Flow."] }],
    gives: [{ space: PROMISES, person: null, roles: ["team"], by }],
  });
  if (!done.ok) yield* Effect.logWarning("Promises and dates wasn't added", { orgId, ...done });
  return done.ok;
});
