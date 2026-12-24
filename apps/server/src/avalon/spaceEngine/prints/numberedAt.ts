import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { kindOfId } from "../engine.ts";
import { numberFields } from "../serials.ts";
import type { SpaceStore } from "../types.ts";

/**
 * The change that last gave a record out with its number, where a step gives it (`at`), as Issue does.
 * Its pages say of the company what was so then. Undefined for one not given out, or back where it
 * wasn't, and for a kind whose number comes when it is added: that one is still being written.
 */
export const numberedAt = Effect.fn("SpacePrints.numberedAt")(function* (
  store: SpaceStore,
  org: string,
  record: string,
) {
  const kind = (yield* store.company(org)).c.kinds[kindOfId(record)];
  const field = kind && numberFields(kind).find((one) => one.d.at !== undefined);
  const step = field && kind.d.moves?.[field.d.at!];
  if (step === undefined) return undefined;
  // Asked for no one: who may print it is asked where it is printed.
  const row = yield* store.record(org, { id: "", owner: true, roles: [] }, record);
  const stage = row?.stage ?? "";
  if (row?.cells[field!.name] == null || (stage !== step.to && step.from.includes(stage)))
    return undefined;
  const sql = yield* SqlClient.SqlClient;
  // One brought over from the old app has a history that may not say when: then it is since it came.
  // A kind's number is one company's alone, so its fields are too.
  const [change] = yield* sql<{ seq: number | null }>`SELECT COALESCE(MAX(CASE WHEN
        (json_extract(c.became, '$.stage') = ${step.to} AND
          COALESCE(json_extract(c.was, '$.stage'), ${step.from[0] ?? ""}) IN ${sql.in(step.from)})
        OR EXISTS (SELECT 1 FROM avalon_engine_fields f WHERE f.kind = i.kind
          AND f.name = ${field!.name} AND json_extract(c.became, '$."' || f.field || '"') IS NOT NULL)
      THEN c.seq END), MIN(c.seq)) AS seq
    FROM avalon_engine_ids i JOIN avalon_engine_changes c ON c.rid = i.rid
    WHERE i.org_id = ${org} AND i.id = ${record}`;
  return change?.seq ?? undefined;
});
