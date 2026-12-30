import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { kindOfId } from "../spaceEngine/engine.ts";
import type { CKind } from "../spaceEngine/lang.ts";
import {
  currentRecordId,
  extractSerialTokens,
  extractSpaceRecordIds,
  isRowDone,
  recordTitle,
  resolveRecordRef,
  systemWho,
} from "../spaceEngine/service/chatRefs.ts";
import { shortKeyOf } from "../spaceEngine/search/keys.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { kindWords } from "../spaceEngine/service/words.ts";
import { columnOf, readCatalog, tableOf } from "../spaceEngine/store/catalog.ts";
import type { Company, RawRow } from "../spaceEngine/types.ts";
import type { ArrivalContact, ArrivalRows } from "./classify.ts";

const holdsMoney = (kind: CKind) =>
  Object.values(kind.fields).some((field) => field.ty.t === "money");
const wordOf = (kind: CKind) => kindWords(kind.name, kind.d).one.toLowerCase();
const liveKinds = (company: Company) =>
  Object.values(company.c.kinds).filter((kind) => !company.paused.has(kind.space));

const openRow = Effect.fn("ArrivalSpaces.openRow")(function* (
  orgId: AvalonOrgId,
  kind: CKind,
  id: string,
) {
  const row = yield* (yield* spaceStore()).record(orgId, systemWho(), id);
  return row === undefined || isRowDone(kind, row) ? undefined : row;
});

/** Which field holds the addresses whose mail a kind takes, and the link it is about. */
const takesMail = (kind: CKind) => kind.d.takes?.received_mail;

/**
 * Whose address each of these is, on the kinds whose Space takes received mail
 * (`takes.received_mail`). An address that is a record's first one wins.
 */
export const contactsAt = Effect.fn("ArrivalSpaces.contactsAt")(function* (
  orgId: AvalonOrgId,
  addresses: ReadonlyArray<string>,
) {
  const found = new Map<string, ArrivalContact>();
  const wanted = new Set(addresses.filter((address) => address.trim() !== ""));
  if (wanted.size === 0) return found;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const catalog = yield* readCatalog(orgId);
  const held = liveKinds(company).flatMap((kind) => {
    const table = catalog.get(kind.name);
    const column = table?.live.get(takesMail(kind)?.from ?? "");
    return table === undefined || column === undefined
      ? []
      : [sql`(o.kind = ${table.kind} AND o.field = ${column.field})`];
  });
  if (held.length === 0) return found;
  // The same words in the same order, so the word index gives the few records that can hold one.
  const phrases = [...wanted].map((address) => `"${address.replaceAll('"', " ")}"`).join(" OR ");
  const rows = yield* sql<{ id: string }>`SELECT i.id FROM avalon_engine_words w
    JOIN avalon_engine_words_of o ON o.word_id = w.rowid
    JOIN avalon_engine_ids i ON i.rid = o.rid
    WHERE avalon_engine_words MATCH ${phrases} AND o.org_id = ${orgId}
      AND (${sql.join(" OR ", false)(held)})
    ORDER BY o.kind, i.rid`;
  const hits: Array<{ kind: CKind; row: RawRow; email: string; place: number }> = [];
  for (const { id } of rows) {
    const kind = company.c.kinds[kindOfId(id)];
    if (kind === undefined) continue;
    const row = yield* openRow(orgId, kind, id);
    if (row === undefined) continue;
    for (const [place, value] of [row.cells[takesMail(kind)!.from!]].flat().entries()) {
      const email = String(value).trim().toLowerCase();
      if (wanted.has(email)) hits.push({ kind, row, email, place });
    }
  }
  for (const { kind, row, email } of hits.toSorted((a, b) => a.place - b.place)) {
    if (found.has(email)) continue;
    const parentId = row.cells[takesMail(kind)?.about ?? ""];
    const parent =
      typeof parentId === "string" ? yield* store.record(orgId, systemWho(), parentId) : undefined;
    const parentKind = parent === undefined ? undefined : company.c.kinds[parent.kind];
    found.set(email, {
      said: `${wordOf(kind)} ${row.id} ${recordTitle(kind, row)}`,
      of:
        parent === undefined || parentKind === undefined
          ? null
          : `${wordOf(parentKind)} ${parent.id} ${recordTitle(parentKind, parent)}`,
    });
  }
  return found;
});

/** The open numbered papers with an amount (an invoice, a quote) that these subjects may name. */
export const papersNamed = Effect.fn("ArrivalSpaces.papersNamed")(function* (
  orgId: AvalonOrgId,
  subjects: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* (yield* spaceStore()).company(orgId);
  const catalog = yield* readCatalog(orgId);
  const papers = new Map<string, { kind: CKind; names: Set<string>; number: string | null }>();
  const shown = new Map<string, number>();
  const numbered = liveKinds(company).filter(
    (kind) =>
      holdsMoney(kind) && Object.values(kind.fields).some((field) => field.d.type === "serial"),
  );
  const said = subjects.filter((subject) => subject.trim() !== "");
  if (said.length === 0 || numbered.length === 0) return [];
  for (const kind of numbered) {
    const table = catalog.get(kind.name);
    if (table === undefined) continue;
    for (const field of Object.values(kind.fields)) {
      const column = field.d.type === "serial" ? table.live.get(field.name) : undefined;
      if (column === undefined) continue;
      const at = sql.literal(`t.${columnOf(column.field)}`);
      const rows = yield* sql<{ id: string; number: string }>`SELECT i.id, trim(${at}) AS number
        FROM ${sql.literal(tableOf(table.kind))} t JOIN avalon_engine_ids i ON i.rid = t.rid
        WHERE i.org_id = ${orgId} AND t.gone_at IS NULL AND trim(${at}) <> ''
          AND (${sql.join(" OR ", false)(said.map((subject) => sql`instr(${subject}, trim(${at})) > 0`))})
        ORDER BY t.rid`;
      for (const row of rows) {
        papers.set(row.id, { kind, names: new Set([row.id]), number: row.number });
        shown.set(row.number, (shown.get(row.number) ?? 0) + 1);
      }
    }
  }
  for (const token of new Set(
    said.flatMap((subject) => [
      ...extractSpaceRecordIds(subject.toLowerCase()),
      ...extractSerialTokens(subject),
    ]),
  )) {
    const id = yield* currentRecordId(orgId, token);
    const ref = id === undefined ? undefined : yield* resolveRecordRef(orgId, id, company);
    if (ref === undefined || !numbered.includes(ref.cKind)) continue;
    const had = papers.get(ref.id);
    if (had === undefined)
      papers.set(ref.id, { kind: ref.cKind, names: new Set([ref.id, token]), number: null });
    else had.names.add(token);
  }
  const open: Array<ArrivalRows["money"][number]> = [];
  for (const [id, paper] of papers) {
    const row = yield* openRow(orgId, paper.kind, id);
    if (row === undefined) continue;
    const short = shortKeyOf(company.c, row);
    open.push({
      names: [...paper.names],
      number: paper.number,
      unique: paper.number !== null && shown.get(paper.number) === 1,
      said: `${wordOf(paper.kind)} ${short === id ? id : `${short} (${id})`}`,
    });
  }
  return open;
});
