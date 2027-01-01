import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonEngineTriggerWhen } from "@t3tools/contracts/avalonEngineTriggers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { Automation } from "../automations.ts";
import { walk, type C, type CKind, type Node } from "../lang.ts";
import { readCatalog } from "../store/catalog.ts";

const isWhen = Schema.is(AvalonEngineTriggerWhen);
/** No Space can name an automation of its own this way. */
const PART = "@late:";
/** One of these is what `lateAgents` adds, not what a definition says. */
export const isLateAgent = ({ part }: { readonly part: string | null }) =>
  part?.startsWith(PART) === true;

/** The fields that say whom a wait falls on, of any kind it reads: each, or those that take an agent. */
export const whoFields = (c: C, who: Node, agents: boolean) => {
  const found: Array<{ readonly kind: string; readonly field: string }> = [];
  const look = (node: Node): void =>
    walk(node, (one) => {
      if (one.op === "value") look(c.kinds[one.kind]!.values[one.name]!.node);
      const field = one.op === "field" ? c.kinds[one.kind]?.fields[one.name] : undefined;
      if (
        one.op === "field" &&
        (field?.ty.t === "person" || field?.ty.t === "people") &&
        (!agents || field.d.agents === true)
      )
        found.push({ kind: one.kind, field: one.name });
    });
  look(who);
  return found;
};

/**
 * What every Space does unasked: wakes the agent a record waits on once it is late, as the app
 * reminds a person. It is kept beside the automations its definition names, and switched off alike.
 */
export const lateAgents = (c: C): ReadonlyArray<Automation> =>
  Object.values(c.kinds).flatMap((kind) =>
    kind.done === undefined
      ? []
      : kind.waits.flatMap((wait): ReadonlyArray<Automation> => {
          const [first] =
            wait.until === undefined || wait.who === undefined ? [] : whoFields(c, wait.who, true);
          // A wait may have any name, and a trigger keeps only plain ones.
          return first === undefined || !isWhen({ _tag: "late", kind: kind.name, wait: wait.name })
            ? []
            : [
                {
                  name: `${PART}${kind.name}:${wait.name}`,
                  space: kind.space,
                  when: { on: "late", kind: kind.name, wait: wait.name },
                  does: { tell: [first.field] },
                },
              ];
        }),
  );

/** Every agent of the company, also those paused or retired, and why one can't be woken. */
export const agentsHere = Effect.fn("SpaceTriggers.agentsHere")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; why: "paused" | "retired" | null }>`SELECT agent_id AS id,
      CASE WHEN retired_at IS NOT NULL THEN 'retired' WHEN paused_at IS NOT NULL THEN 'paused' END AS why
    FROM avalon_agents WHERE org_id = ${orgId}`;
  return new Map(rows.map((row) => [row.id, row.why]));
});

/**
 * Who put this agent on a record and when, or this person without `agents`: whoever last set the
 * field that says so, else whoever added the record. `wakes` when the Space itself asks an agent that is given one.
 */
export const givenBy = Effect.fn("SpaceTriggers.givenBy")(function* (
  orgId: AvalonOrgId,
  c: C,
  kind: CKind,
  waitName: string | undefined,
  recordId: string,
  holder: string,
  agents = true,
) {
  const sql = yield* SqlClient.SqlClient;
  const wait = kind.waits.find((one) => one.name === waitName);
  const fields = (wait?.who === undefined ? [] : whoFields(c, wait.who, agents)).flatMap((one) =>
    one.kind === kind.name ? [one.field] : [],
  );
  const live = (yield* readCatalog(orgId)).get(kind.name)?.live;
  const paths = fields.map((field) => `$."${live?.get(field)?.field ?? ""}"`);
  const put = paths.map(
    (path) => sql`(json_extract(c.became, ${path}) = ${holder}
      AND json_extract(c.was, ${path}) IS NOT ${holder})`,
  );
  const [row] = yield* sql<{ by: string; at: number; put: 0 | 1 }>`SELECT c.by_id AS "by", c.at,
      ${put.length === 0 ? sql`0` : sql.or(put)} AS put
    FROM avalon_engine_changes c JOIN avalon_engine_ids i ON i.org_id = c.org_id AND i.rid = c.rid
    WHERE c.org_id = ${orgId} AND i.id = ${recordId} AND (put OR c.op = 'add')
    ORDER BY put DESC, c.seq DESC LIMIT 1`;
  return row === undefined
    ? undefined
    : {
        by: row.by,
        at: row.at,
        wakes: c.automations.some(
          ({ when }) =>
            when.on === "given" && when.kind === kind.name && fields.includes(when.field),
        ),
      };
});
