import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { sweepDone } from "../waits/done.ts";
import { quietLate } from "../waits/quiet.ts";
import { reachable } from "../waits/tell.ts";

/**
 * The first look for what is due must not tell people about years of finished work, nor remind them
 * of what was already late: the old app did. What becomes due from now on reminds as usual.
 */
export const startQuietly = Effect.fn("SpaceMovein.startQuietly")(function* (input: {
  readonly orgId: KinOrgId;
  readonly now: number;
  readonly zone: string;
  readonly moment: string;
}) {
  const { orgId, now: at, zone } = input;
  const people = yield* reachable(orgId, zone);
  // The first look only takes note of what is open.
  yield* sweepDone({ orgId, at, companyMoment: input.moment, people }, false);
  return yield* quietLate({ ...input, by: "movein" });
});
