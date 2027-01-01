import * as Effect from "effect/Effect";

import { eyes, find } from "../engine.ts";
import { loadSightRecords, stateFromLoader } from "../live/sight.ts";
import { curAt } from "../reader.ts";
import { fieldFor } from "../sight.ts";
import type { Held, Viewer } from "../store/viewer.ts";
import type { Raw, RawRow } from "../types.ts";

/** A removed record by its number and id, as the log and the links name it. */
type Removed = { readonly rid: number; readonly id: string };

/**
 * Removed records among these, as this person would see them if they still stood. Nothing opens one
 * any more, so this is only for saying what happened to it. Only its own details are read: what is
 * worked out on a record leaves removed ones out.
 */
export const removedRows = Effect.fn("SpaceHistory.removedRows")(function* (
  viewer: Viewer,
  org: string,
  some: ReadonlyArray<Removed>,
) {
  if (some.length === 0) return [];
  const { c, catalog, facts, now, who } = viewer;
  const ids = some.map((one) => one.id);
  const loader = yield* loadSightRecords(org, c, catalog, ids);
  const state = stateFromLoader(c, loader, now.slice(0, 10), now, facts);
  const at = eyes(c, state, who);
  return some.flatMap(({ rid, id }): ReadonlyArray<Held> => {
    const rec = find(state, id);
    if (rec?.undone === undefined || (at.see !== undefined && !at.see(rec))) return [];
    const kind = c.kinds[rec.kind]!;
    const cells: Record<string, Raw> = {};
    const currencies: Record<string, string> = {};
    for (const { name, ty } of Object.values(kind.fields)) {
      const value = fieldFor(at, rec, name);
      if (value === undefined) continue;
      cells[name] = value;
      const code = ty.t === "money" && ty.cur.startsWith("@") ? curAt(state, rec, ty.cur) : null;
      if (code !== null) currencies[name] = code;
    }
    const row: RawRow = {
      id,
      kind: rec.kind,
      rev: rec.rev,
      stage: fieldFor(at, rec, "stage") === undefined ? null : rec.stage || null,
      currency: kind.cur === "home" ? null : rec.cur,
      cells,
      currencies,
    };
    return [{ rid, row }];
  });
});

/**
 * What was posted to this record and removed since, such as a payment taken back. It happened, so
 * the record it was on goes on saying so. A removed draft or task is gone from there, as it was.
 */
export const removedUnder = Effect.fn("SpaceHistory.removedUnder")(function* (
  viewer: Viewer,
  org: string,
  about: Held,
) {
  const { c, names } = viewer;
  const some: Array<Removed> = [];
  for (const kind of Object.values(c.kinds)) {
    if (kind.d.posted !== true || !viewer.opens(kind.name)) continue;
    const links = Object.values(kind.fields).filter(
      ({ ty }) => ty.t === "link" && ty.to === about.row.kind,
    );
    if (links.length === 0) continue;
    const q = viewer.query();
    const a = q.alias();
    const rid = q.bind(about.rid);
    const on = links.map(({ name }) => `${a}.${names.column(kind.name, name)} = ${rid}`);
    some.push(
      ...(yield* viewer.run<Removed>(
        q.done(
          `SELECT ${a}.rid AS rid, (SELECT id FROM avalon_engine_ids WHERE rid = ${a}.rid) AS id
            FROM ${names.table(kind.name)} ${a} WHERE ${a}.gone_at IS NOT NULL AND (${on.join(" OR ")})`,
        ),
      )),
    );
  }
  const rows = yield* removedRows(viewer, org, some);
  return rows.filter(({ row }) => Object.values(row.cells).includes(about.row.id));
});
