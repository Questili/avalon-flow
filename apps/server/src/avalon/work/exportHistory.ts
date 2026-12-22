import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import { iso, parseChanges, repeatOf } from "./recordRows.ts";

const PAGE = 200;
const decodeNames = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const namesOf = (json: string | null) =>
  json === null ? [] : Option.getOrElse(decodeNames(json), () => []);

/** A principal's name in the same org, as `kind` and `id` columns of `alias` store it. */
const nameOf = (sql: SqlClient.SqlClient, kind: string, id: string) =>
  sql.literal(`CASE WHEN ${kind} = 'person' THEN (SELECT np.display_name FROM avalon_people np
      WHERE np.org_id = r.org_id AND np.person_id = ${id})
    WHEN ${kind} = 'agent' THEN (SELECT na.display_name FROM avalon_agents na
      WHERE na.org_id = r.org_id AND na.agent_id = ${id})
    WHEN ${kind} = 'system' THEN 'Avalon Flow' END`);

/** Pages of `page(after)`, each keyed on by the last row's `key`. */
const paged = <A, K>(
  start: K,
  page: (after: K) => Effect.Effect<ReadonlyArray<A>, SqlError.SqlError, SqlClient.SqlClient>,
  next: (row: A) => K,
) =>
  Stream.paginate(start, (after: K) =>
    page(after).pipe(
      Effect.map((rows) => {
        const last = rows.at(-1);
        return [
          rows,
          rows.length < PAGE || last === undefined ? Option.none() : Option.some(next(last)),
        ] as const;
      }),
    ),
  );

/** Who holds each entry, who gave it and who else is on it, by name, and how it repeats. */
export const assignmentsFor = (orgId: AvalonOrgId) =>
  paged(
    "",
    (after) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{
          recordId: string;
          key: string;
          list: string;
          title: string;
          holder: string | null;
          givenBy: string | null;
          alsoOn: string | null;
          repeatJson: string | null;
        }>`SELECT r.record_id AS "recordId", r.key, r.register_id AS list, r.title,
            ${nameOf(sql, "r.owner_kind", "r.owner_id")} AS holder,
            COALESCE(gp.display_name, ga.display_name) AS "givenBy",
            (SELECT json_group_array(COALESCE(p.display_name, a.display_name))
              FROM json_each(r.fields_json, '$.alsoOn') m
              LEFT JOIN avalon_people p ON p.org_id = r.org_id AND m.value = 'person:' || p.person_id
              LEFT JOIN avalon_agents a ON a.org_id = r.org_id AND m.value = 'agent:' || a.agent_id
              WHERE COALESCE(p.display_name, a.display_name) IS NOT NULL) AS "alsoOn",
            r.repeat_json AS "repeatJson"
          FROM avalon_records r
          LEFT JOIN avalon_people gp ON gp.org_id = r.org_id AND gp.person_id = r.assigned_by_person_id
          LEFT JOIN avalon_agents ga ON ga.org_id = r.org_id AND ga.agent_id = r.assigned_by_agent_id
          WHERE r.org_id = ${orgId} AND r.register_id NOT IN ('clients', 'projects', 'docs')
            AND r.record_id > ${after}
          ORDER BY r.record_id LIMIT ${PAGE}`;
      }),
    (row) => row.recordId,
  ).pipe(
    Stream.map(({ key, list, title, holder, givenBy, alsoOn, repeatJson }) => {
      const names = namesOf(alsoOn);
      const repeat = repeatOf(repeatJson) ?? null;
      return {
        row: { entry: key, list, title, holder, givenBy, alsoOn: names, repeat },
        text: [
          `# ${key} ${title}`,
          `Held by: ${holder ?? "no one"}`,
          givenBy && `Given by: ${givenBy}`,
          names.length > 0 && `Also on it: ${names.join(", ")}`,
          repeat && `Repeats: ${JSON.stringify(repeat)}`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }),
  );

/** Each numbering series' last number given, so a new host never gives one again. */
export const numberSeriesFor = (orgId: AvalonOrgId) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{
        list: string;
        series: string;
        lastSeq: number;
        lastNumber: string | null;
      }>`SELECT s.register_id AS list, s.series, s.last_seq AS "lastSeq",
          (SELECT n.number FROM avalon_issued_numbers n WHERE n.org_id = s.org_id
            AND n.register_id = s.register_id AND n.series = s.series AND n.seq = s.last_seq) AS "lastNumber"
        FROM avalon_number_series s WHERE s.org_id = ${orgId}
        ORDER BY s.register_id, s.series`;
      return Stream.fromIterable(rows).pipe(
        Stream.map((row) => ({
          row,
          text: `${row.list} ${row.series}: last given ${row.lastNumber ?? row.lastSeq}`,
        })),
      );
    }),
  );

/**
 * Every change to every entry, oldest first: who, when, through what, and each field's before and
 * after. Docs stay out: some are private to one person, and docs/history/ goes through History's
 * own reads.
 */
export const entryHistoryFor = (orgId: AvalonOrgId) =>
  paged(
    0,
    (after) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{
          seq: number;
          key: string;
          list: string;
          at: number;
          by: string | null;
          via: string;
          kind: string;
          fieldsJson: string;
        }>`SELECT c.seq, r.key, r.register_id AS list, c.at, ${nameOf(sql, "c.actor_kind", "c.actor_id")} AS by,
            c.via, c.kind, c.fields_json AS "fieldsJson"
          FROM avalon_record_changes c
          JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
          WHERE c.org_id = ${orgId} AND r.register_id <> 'docs' AND c.seq > ${after}
          ORDER BY c.seq LIMIT ${PAGE}`;
      }),
    (row) => row.seq,
  ).pipe(
    Stream.map(({ key, list, at, by, via, kind, fieldsJson }) => {
      // As a task's page shows it: `from` points at a message the reader may not be in.
      const fields = parseChanges(fieldsJson).filter(
        ({ field }) => field.trim() !== "" && !(list === "work" && field === "from"),
      );
      const when = iso(at);
      return {
        row: { entry: key, at: when, by: by ?? "someone", via, kind, fields },
        text: [
          `${when} ${key} ${kind} by ${by ?? "someone"} (${via})`,
          ...fields.map(
            ({ field, from, to }) => `  ${field}: ${from ?? "(none)"} → ${to ?? "(none)"}`,
          ),
        ].join("\n"),
      };
    }),
  );
