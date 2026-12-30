import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { everyRow, holderFields, isRowDone } from "../service/chatRefs.ts";
import { rightsOf } from "../service/rights.ts";
import type { Company, Who } from "../types.ts";
import { heldIn, type Picked } from "./units.ts";

/** Everything unfinished this person looks after, in any Space, that `who` can open. */
export const heldRecords = Effect.fn("SpaceMany.heldRecords")(function* (
  orgId: AvalonOrgId,
  who: Who,
  { c }: Company,
  person: string,
) {
  const rights = rightsOf(c, who);
  const found = new Map<string, Picked & Required<Pick<Picked, "held">>>();
  for (const kind of Object.values(c.kinds)) {
    if (kind.d.posted || !rights.opens(kind.name)) continue;
    for (const field of holderFields(kind)) {
      if (!rights.reads(kind.name, field.name)) continue;
      const rows = yield* everyRow(orgId, who, {
        kind: kind.name,
        filters: [{ name: field.name, is: [person] }],
      });
      for (const { id, rev, cells, ...row } of rows)
        if (!found.has(id) && !isRowDone(kind, { ...row, id, rev, cells }))
          found.set(id, {
            id,
            kind: kind.name,
            title: "",
            rev,
            held: heldIn(c, kind.name, cells, person),
          });
    }
  }
  return [...found.values()];
});
