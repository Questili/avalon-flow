import type { Lens, Query, Statement } from "../sql.ts";
import { SHOWN } from "../sql.ts";
import type { NewestAsk } from "../types.ts";

/**
 * The newest records of a kind that this asker may open. They are walked back from the last one added
 * and the walk ends with the last one asked for, so nothing is counted or sorted. Rows are numbered as
 * they are added, which tells two of one minute apart.
 */
export const newestIn = (q: Query, { kind, linked, most }: NewestAsk): Statement | undefined => {
  const a = q.alias();
  const mine: Lens | undefined = q.who.owner ? undefined : SHOWN;
  const conditions = [q.live(kind, a, mine)];
  if (linked !== undefined) {
    const link = q.column(kind, linked.field);
    const to = q.c.kinds[kind]!.fields[linked.field]?.ty;
    if (link === undefined || to?.t !== "link" || q.c.kinds[to.to] === undefined) return undefined;
    const rid = `(SELECT rid FROM avalon_engine_ids WHERE id = ${q.bind(linked.to)} AND kind = ${q.bind(q.names.kind(to.to))})`;
    const open = q.open(link, { a, kind, ready: new Map() });
    conditions.push(q.linksTo(kind, linked.field, a, rid), ...(open === undefined ? [] : [open]));
  }
  return q.done(
    `SELECT ${a}.rid AS rid FROM ${q.names.table(kind)} ${a} WHERE ${conditions.join(" AND ")} ORDER BY ${a}.rid DESC LIMIT ${q.bind(most)}`,
  );
};
