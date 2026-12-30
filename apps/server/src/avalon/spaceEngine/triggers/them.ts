import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { heldIn } from "../roles.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import type { RawRow } from "../types.ts";
import { EVERYTHING } from "../waits/query.ts";
import { decodeAction, ensureTriggerTables } from "./schema.ts";

/** Whom one word of a `tell` means: who switched it on, people on the record, or a role's holders. */
export const whoIs = (
  name: string,
  from: {
    readonly space: string;
    readonly madeBy: string;
    readonly holding: ReadonlyMap<string, ReadonlyArray<string>>;
    readonly row: RawRow | undefined;
  },
): ReadonlyArray<string> => {
  if (name === "me") return [from.madeBy];
  const value = from.row?.cells[name];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value;
  const role = heldIn(from.space, name);
  return [...from.holding].flatMap(([person, roles]) => (roles.includes(role) ? [person] : []));
};

/** Of these records and people, those whom the Space's own automation tells of the step it is on. */
export const heardStep = Effect.fn("SpaceTriggers.heardStep")(function* (
  orgId: AvalonOrgId,
  asked: ReadonlyArray<{ readonly id: string; readonly kind: string; readonly person: string }>,
) {
  const heard = new Set<string>();
  const store = yield* spaceStore();
  const { c } = yield* store.company(orgId);
  const telling = new Set(
    c.automations.flatMap(({ when, does }) =>
      when.on === "moved" && "tell" in does ? [when.kind] : [],
    ),
  );
  const some = asked.filter((one) => telling.has(one.kind));
  if (some.length === 0) return heard;
  yield* ensureTriggerTables();
  const sql = yield* SqlClient.SqlClient;
  const triggers = yield* Effect.forEach(
    yield* sql<{
      space: string;
      madeBy: string;
      kind: string;
      stage: string;
      actionJson: string;
    }>`SELECT space, made_by AS "madeBy", json_extract(when_json, '$.kind') AS kind,
        json_extract(when_json, '$.stage') AS stage, action_json AS "actionJson"
      FROM avalon_engine_triggers WHERE org_id = ${orgId} AND state = 'active' AND asleep = 0
        AND json_extract(when_json, '$._tag') = 'stage'`,
    (one) => Effect.map(decodeAction(one.actionJson), (action) => ({ ...one, action })),
  );
  const holding = yield* store.holding(orgId);
  for (const { id, kind, person } of some) {
    const row = yield* store.record(orgId, EVERYTHING, id);
    for (const { action, space, madeBy, ...when } of triggers)
      if (
        when.kind === kind &&
        when.stage === row?.stage &&
        action._tag === "tell_them" &&
        action.who.some((name) => whoIs(name, { space, madeBy, holding, row }).includes(person))
      )
        heard.add(id);
  }
  return heard;
});
