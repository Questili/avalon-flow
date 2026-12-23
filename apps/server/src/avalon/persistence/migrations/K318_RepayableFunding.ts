import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import {
  ADDED,
  decodeDefinition,
  encodeDefinition,
  MAX_FIELDS,
  sameKind,
} from "./K210_PartnerReimbursements.ts";

/**
 * Funded by means "owed until repaid", so Expenses must be able to record the repayment. Where it
 * is in use, Reimbursement and Repaid on come back into use, or are added. With no room for them
 * it is the company's own field (K210 left it under Avalon's key): it moves to a free key with its
 * values, and each moved entry's history says so.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const [FUNDER, ...REPAYMENT] = ADDED;
  const lists = yield* sql<{ orgId: string; json: string; owed: number }>`SELECT
      g.org_id AS "orgId", g.definition_json AS json,
      EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = g.org_id
        AND r.register_id = 'expenses' AND r.state <> 'dropped'
        AND json_extract(r.fields_json, '$.fundedBy') GLOB 'person:*'
        AND COALESCE(json_extract(r.fields_json, '$.reimbursement'), 'owed') = 'owed') AS owed
    FROM avalon_registers g WHERE g.register_id = 'expenses' AND g.built_in = 0 ORDER BY g.org_id`;
  for (const list of lists) {
    const decoded = decodeDefinition(list.json);
    if (Option.isNone(decoded)) continue;
    const definition = decoded.value;
    const funder = definition.fields.find((field) => field.key === FUNDER.key);
    if (funder === undefined || !sameKind(FUNDER, funder)) continue;
    if (funder.retired === true && list.owed === 0) continue;
    const missing = REPAYMENT.filter((own) =>
      definition.fields.every((field) => field.key !== own.key),
    );
    const retired = definition.fields.some(
      (field) => field.retired === true && REPAYMENT.some((own) => own.key === field.key),
    );
    if (missing.length === 0 && !retired) continue;
    const save = (fields: typeof definition.fields) =>
      encodeDefinition({ ...definition, fields }).pipe(
        Effect.orDie,
        Effect.flatMap(
          (json) => sql`UPDATE avalon_registers SET definition_json = ${json}, rev = rev + 1
            WHERE org_id = ${list.orgId} AND register_id = 'expenses' AND built_in = 0`,
        ),
      );
    if (definition.fields.length + missing.length <= MAX_FIELDS) {
      yield* save([
        ...definition.fields.map((field) => {
          if (REPAYMENT.every((own) => own.key !== field.key)) return field;
          const { retired: _retired, ...live } = field;
          return live;
        }),
        ...missing,
      ]);
      continue;
    }
    const keys = new Set(definition.fields.map((field) => String(field.key)));
    let free = `${FUNDER.key}2`;
    for (let n = 3; keys.has(free); n += 1) free = `${FUNDER.key}${n}`;
    yield* save(
      definition.fields.map((field) => (field === funder ? { ...field, key: free } : field)),
    );
    const holding = sql`org_id = ${list.orgId} AND register_id = 'expenses'
      AND json_type(fields_json, '$.fundedBy') IS NOT NULL`;
    yield* sql`INSERT INTO avalon_record_changes (org_id, record_id, rev, at, actor_kind, via, kind,
        fields_json)
      SELECT org_id, record_id, rev + 1, ${now}, 'system', 'import', 'updated', json_array(
        json_object('field', 'fundedBy', 'from', json_extract(fields_json, '$.fundedBy'),
          'to', NULL),
        json_object('field', ${free}, 'from', NULL,
          'to', json_extract(fields_json, '$.fundedBy')))
      FROM avalon_records WHERE ${holding} ORDER BY created_at, record_id`;
    const moved = yield* sql<{ id: string }>`UPDATE avalon_records SET rev = rev + 1,
        fields_json = json_remove(
          json_set(fields_json, ${`$.${free}`}, fields_json -> '$.fundedBy'), '$.fundedBy')
      WHERE ${holding} RETURNING record_id AS id`;
    yield* Effect.logWarning(
      "Expenses had no room for Reimbursement and Repaid on, so its own Funded by no longer means a partner is owed",
      { orgId: list.orgId, expenses: moved.length },
    );
  }
});
