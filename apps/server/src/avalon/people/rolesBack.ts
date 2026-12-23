import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { heldIn } from "../spaceEngine/roles.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";

const decodeKept = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
);

/** Gives someone back the roles kept when their access was removed, those their Spaces still have. */
export const giveRolesBack = Effect.fn("AvalonPeople.giveRolesBack")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  by: string,
  kept: string | null,
) {
  if (kept === null) return;
  const store = yield* spaceStore();
  const { c } = yield* store.company(orgId);
  const still = (yield* decodeKept(kept)).filter(
    ([space, role]) => c.roles[heldIn(space, role)] !== undefined,
  );
  if (still.length === 0) return;
  yield* store.setRoles(
    orgId,
    [...Map.groupBy(still, ([space]) => space)].map(([space, some]) => ({
      space,
      person: personId,
      roles: some.map(([, role]) => role),
      by,
    })),
  );
});
