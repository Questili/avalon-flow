import { type AvalonChatId, type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevel } from "../../people/AvalonAccess.ts";
import { outsideIn } from "../build/outside.ts";
import { namedIn, shownRows } from "../build/records.ts";
import type { Company, Raw, SpaceStore } from "../types.ts";
import { figureNumber, stageWord, type FireContext } from "./evaluate.ts";
import type { Fact, RecordFact } from "./facts.ts";
import { readLate } from "./late.ts";
import type { ChainInfo } from "./limits.ts";

export type FireCandidate = {
  readonly fireKey: string;
  readonly fact: Fact;
  readonly chain: ChainInfo;
  /** The save it came with, when what one save brought is told together. */
  readonly save?: string;
  /** What the change it came from keeps as its `via`. */
  readonly via?: string;
};

export type Seen = {
  readonly title: string | undefined;
  readonly stage: string | undefined;
  readonly fields: Readonly<Record<string, string>>;
};

export const peopleIn = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.filter((one) => typeof one === "string")
      : [];

/** Why someone who can open a record may still not hear who has it, by its own cell. */
const givenShut = (fact: RecordFact, cell: Raw | undefined, personId: string) => {
  const inIt = peopleIn(cell);
  return fact.given?.to.includes(personId) === true
    ? inIt.includes(personId)
      ? undefined
      : "can't see that it is theirs"
    : inIt.length > 0
      ? undefined
      : "can't see who has it";
};

/** What one person can read of a fact, or why it isn't theirs to be told. */
export const seenBy = Effect.fn("SpaceTriggers.seenBy")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  company: Company,
  fact: Fact,
  now: string,
) {
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  if (fact._tag === "figure") {
    const answer = yield* store.figure(orgId, who, fact.ask);
    const value =
      answer === undefined ? undefined : figureNumber(answer.value, fact.when.currency, fact.home);
    if (value === undefined) return "can't open this number";
    if (value !== fact.value) return "sees this number differently";
    return { title: undefined, stage: undefined, fields: {} } satisfies Seen;
  }
  const row = yield* store.record(orgId, who, fact.recordId);
  if (row === undefined) return "can't open this record";
  const { when } = fact;
  if (when._tag === "stage" && row.stage === null) return "can't see its stage";
  if (when._tag === "given") {
    const shut = givenShut(fact, row.cells[when.field], personId);
    if (shut !== undefined) return shut;
  }
  if (when._tag === "late") {
    const hits = yield* readLate({
      orgId,
      who,
      kind: when.kind,
      wait: when.wait,
      days: when.days,
      now,
      recordId: row.id,
    });
    if (!hits.some((hit) => hit.due === fact.due)) return "can't see that it is late";
  }
  const titles = yield* store.titles(orgId, who, [row.id]);
  const [shown] = yield* shownRows(store, orgId, who, company.c, [row]);
  return {
    title: titles.get(row.id) || undefined,
    stage: row.stage === null ? undefined : stageWord(company.c, row.kind, row.stage),
    fields: shown?.fields ?? {},
  } satisfies Seen;
});

/** The ones among many that one person may be told of: as `seenBy`, without reading each in full. */
export const openTo = Effect.fn("SpaceTriggers.openTo")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  some: ReadonlyArray<FireCandidate>,
  now: string,
) {
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  const ids = some.flatMap(({ fact }) => (fact._tag === "record" ? [fact.recordId] : []));
  const open = new Set((yield* store.titles(orgId, who, ids)).keys());
  const when = some[0]?.fact.when;
  if (when?._tag === "late") {
    const { kind, wait, days } = when;
    const hits = yield* readLate({ orgId, who, kind, wait, days, now });
    const late = new Set(hits.map((hit) => `${hit.recordId} ${hit.due}`));
    return some.filter(
      ({ fact }) => fact._tag === "record" && late.has(`${fact.recordId} ${fact.due}`),
    );
  }
  if (when?._tag === "stage")
    for (const id of open)
      if ((yield* store.record(orgId, who, id))?.stage == null) open.delete(id);
  if (when?._tag === "given")
    for (const { fact } of some)
      if (fact._tag === "record" && open.has(fact.recordId)) {
        const row = yield* store.record(orgId, who, fact.recordId);
        if (givenShut(fact, row?.cells[when.field], personId) !== undefined)
          open.delete(fact.recordId);
      }
  return some.filter(({ fact }) => fact._tag === "record" && open.has(fact.recordId));
});

/** Where words from outside the company came from, in every record these words quote. */
export const outsideBehind = Effect.fn("SpaceTriggers.outsideBehind")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  reader: AvalonPersonId,
  company: Company,
  { record }: FireContext,
) {
  const who = yield* store.who(orgId, { id: reader, owner: yield* ownerLevel(orgId, reader) });
  const row = record === undefined ? undefined : yield* store.record(orgId, who, record.id);
  return row === undefined ? [] : yield* outsideIn(store, orgId, who, namedIn(company.c, [row]));
});

/** Only what every one of them reads, in the same words. */
const inCommon = ([first, ...others]: ReadonlyArray<Seen>): Seen => ({
  title: others.every((one) => one.title === first?.title) ? first?.title : undefined,
  stage: others.every((one) => one.stage === first?.stage) ? first?.stage : undefined,
  fields: Object.fromEntries(
    Object.entries(first?.fields ?? {}).filter(([name, value]) =>
      others.every((one) => one.fields[name] === value),
    ),
  ),
});

/** Which of these everyone in `readers` may be told of, and what they all read, or why none. */
export const readAlike = Effect.fn("SpaceTriggers.readAlike")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  company: Company,
  readers: ReadonlyArray<AvalonPersonId>,
  facts: ReadonlyArray<FireCandidate>,
  moment: string,
) {
  let open = facts;
  if (facts.length > 1)
    for (const id of readers) open = yield* openTo(store, orgId, id, open, moment);
  if (open.length === 0) return "can't open any of them";
  if (open.length > 1) return { open, seen: undefined };
  const seen: Array<Seen> = [];
  for (const id of readers) {
    const one = yield* seenBy(store, orgId, id, company, open[0]!.fact, moment);
    if (typeof one === "string") return one;
    seen.push(one);
  }
  return { open, seen: inCommon(seen) };
});

export const activePerson = Effect.fn("SpaceTriggers.activePerson")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT person_id AS id FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return row !== undefined;
});

export const chatMembers = Effect.fn("SpaceTriggers.chatMembers")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [chat] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_chats
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND archived_at IS NULL`;
  if (chat === undefined) return undefined;
  const members = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM avalon_chat_members
    WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL
    ORDER BY person_id`;
  return members.map((one) => AvalonPersonId.make(one.personId));
});
