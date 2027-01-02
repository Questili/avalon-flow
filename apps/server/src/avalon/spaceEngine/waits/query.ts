import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineWaitItem,
  AvalonEngineWaitNext,
  AvalonEngineWaitsResult,
} from "@t3tools/contracts/avalonEngineWaits";
import type { AvalonSignedMoney } from "@t3tools/contracts/avalonMoney";
import { avalonDueElsewhere, type AvalonDueElsewhere } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { DAY_MS } from "../../durations.ts";
import { holdsFor, type Hold } from "../../pulse/holds.ts";
import { ownerLevelPeople } from "../../people/AvalonAccess.ts";
import { timeIn } from "../../work/money.ts";
import { kindOfId } from "../engine.ts";
import { ANY, asksWho, canLeaveAllOut, type C, type CKind, type Node, type Wait } from "../lang.ts";
import { hasPromises, KEPT_IN, PROMISES } from "../promises/builtIn.ts";
import { addDate } from "../reader.ts";
import { heldIn, withAlso } from "../roles.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { outlinesFor } from "../service/compose.ts";
import { rightsOf } from "../service/rights.ts";
import { heldToNothing, PRIVATE } from "../service/shapes.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { aboutFields, headedBy } from "../service/headedBy.ts";
import { kindWords } from "../service/words.ts";
import * as Sight from "../sight.ts";
import { fromSql, Query, SHOWN, type Lens, type Statement } from "../sql.ts";
import { toRow, type Row } from "../store/answers.ts";
import { namesOf, readCatalog, type Catalog } from "../store/catalog.ts";
import { holding } from "../store/held.ts";
import { onceInSession, withReadSession } from "../store/readSession.ts";
import { peopleNames } from "../store/titles.ts";
import type { Company, SpaceStore, Who } from "../types.ts";
import { mayAnswer, nextStep } from "./answers.ts";

/** The company's own truth, for deciding whether something is so. Never for words a person reads. */
export const EVERYTHING: Who = { id: "", owner: true, roles: [] };

/** One record waiting on someone, as `who` may know it. */
export interface SpaceWaitItem {
  readonly space: string;
  readonly spaceName: string;
  readonly kind: string;
  readonly kindLabel: string;
  readonly id: string;
  readonly wait: string;
  readonly title: string;
  /** What it is for or part of, when `readSpaceWaits` was asked and its reader may know. */
  readonly of?: string;
  /** Whom it is for, where its title is only its number (`headedBy`). */
  readonly for?: string;
  /** Whoever it waits on: several for a role, whom only an owner is told, and others whether they are one. */
  readonly holders: ReadonlyArray<string>;
  /** Set when it waits on a role. */
  readonly role?: string;
  /** Its day, or its moment on the company's clock. */
  readonly by: string | null;
  /** Set for a moment when its reader's own clock shows another one then. */
  readonly elsewhere?: AvalonDueElsewhere;
  readonly say: string | undefined;
  /** The day a question of its own words was first to be asked. */
  readonly asked?: string;
  /** What it waits for in money, when `readSpaceWaits` was asked and its reader may know. */
  readonly amount?: AvalonSignedMoney;
  /** `open` waits with no day of its own; `undated` could have one and doesn't yet. */
  readonly state: "late" | "today" | "coming" | "open" | "undated";
  readonly daysOverdue: number | null;
}

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeIds = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));

const decodeAbout = Schema.decodeSync(
  Schema.fromJsonString(Schema.Array(Schema.NullOr(Schema.String))),
);

const catalogs = new WeakMap<C, Catalog>();
/** What every statement here needs, read in one picture of the database. */
const readRoom = Effect.fn("SpaceWaits.room")(function* (orgId: string, store: SpaceStore) {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* store.company(orgId);
  let catalog = catalogs.get(company.c);
  if (catalog === undefined) {
    catalog = yield* readCatalog(orgId);
    catalogs.set(company.c, catalog);
  }
  const used = yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
    WHERE org_id = ${orgId} ORDER BY code`;
  const people = yield* sql<{ id: string; gone: number }>`SELECT person_id AS id,
    removed_at IS NOT NULL AS gone FROM avalon_people WHERE org_id = ${orgId}
    UNION ALL SELECT agent_id, 1 FROM avalon_agents
    WHERE org_id = ${orgId} AND retired_at IS NOT NULL`;
  const here = new Set(people.flatMap((one) => (one.gone ? [] : [one.id])));
  const roles = new Map(
    [...(yield* holding(orgId, company.c))].filter(([person]) => here.has(person)),
  );
  const owners = yield* ownerLevelPeople(AvalonOrgId.make(orgId));
  return {
    c: company.c,
    company,
    catalog,
    names: namesOf(catalog),
    currencies: used.map((one) => one.code),
    facts: yield* companyFacts(orgId),
    holding: [...roles],
    owners,
    /** Someone no record of this kind at this stage can wait on: they left or were retired, or may only look at it. */
    isShutOut: (person: string, kind: string, stage?: string | null) =>
      here.has(person)
        ? !owners.has(person) && !mayAnswer(company.c, roles.get(person) ?? [], kind, stage)
        : people.some((one) => one.id === person),
    everyone: people.map((one) => one.id),
  };
});
export const roomFor = (orgId: string, store: SpaceStore) =>
  onceInSession(`waits:${orgId}`, readRoom(orgId, store));
type Room = Effect.Success<ReturnType<typeof roomFor>>;

export const inOnePicture = <A, E, R>(effect: Effect.Effect<A, E, R>, orgId: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => withReadSession(sql, orgId, effect, true));

/** The live kinds whose records can wait on someone, leaving out paused Spaces unless told not to. */
const waitingKinds = (company: Company, catalog: Catalog, evenPaused = false) => {
  const spaces = new Map(outlinesFor(company).map((outline) => [outline.space, outline.name]));
  return Object.values(company.c.kinds).flatMap((kind) =>
    kind.waits.length === 0 ||
    kind.done === undefined ||
    (!evenPaused && company.paused.has(kind.space)) ||
    !catalog.has(kind.name)
      ? []
      : [
          {
            kind,
            done: kind.done,
            spaceName: spaces.get(kind.space) ?? kind.space,
            kindLabel: kindWords(kind.name, kind.d as never).one,
          },
        ],
  );
};

/**
 * Starts a statement over one kind's records that `who` can open, with `needs` readable on each.
 * Undefined when they may not read one of them. `may` reads what they might not be shown: null.
 */
const over = (
  room: Room,
  who: Who,
  moment: string,
  kind: CKind,
  needs: ReadonlyArray<Node | undefined>,
  may: ReadonlyArray<Node | undefined>,
  ids: ReadonlyArray<string> | undefined,
  /** What `needs` come to on every record asked for, to leave the others out early. */
  known: {
    readonly holds: ReadonlyArray<Node | undefined>;
    readonly over?: Node | undefined;
    /** Only those whose next one hasn't been made. Asked of the table: what is built on it drops the column. */
    readonly unrepeated?: boolean;
  } = { holds: [] },
) => {
  const { c, names } = room;
  if (!who.owner && Sight.grantsOf(c, who, kind.name).length === 0) return undefined;
  const mine = who.owner ? undefined : SHOWN;
  const lenses = new Map<Node, Lens | undefined>();
  const q = new Query(c, names, who, moment, room.currencies, room.facts);
  for (const node of needs) {
    const have = node && q.lensFor(node, kind.name);
    if (node && !have) return undefined;
    if (node && have) lenses.set(node, have.lens);
  }
  for (const node of may) {
    const have = node && q.lensFor(node, kind.name);
    if (node && have) lenses.set(node, have.lens);
  }
  const many = ids === undefined;
  const src = q.from(
    kind.name,
    (a) => [
      ...q.narrowed(kind.name, a, {
        holds: known.holds.flatMap((node) => (node ? [{ node, lens: lenses.get(node) }] : [])),
        ...(known.over ? { over: { node: known.over, lens: lenses.get(known.over) } } : {}),
        many,
      }),
      ...needs.map((node) => {
        const lens = node && lenses.get(node);
        return lens && lens !== mine && q.live(kind.name, a, lens, many);
      }),
      known.unrepeated === true && `${a}.repeated IS NULL`,
      ids !== undefined &&
        `${a}.rid IN (SELECT rid FROM avalon_engine_ids WHERE kind = ${q.bind(names.kind(kind.name))} AND id IN (SELECT value FROM json_each(${q.bind(encodeIds(ids))})))`,
    ],
    [...lenses].map(([node, lens]) => ({ node, lens })),
    // Sums are worked out for the records these leave, never for the whole kind.
    { filtered: true, picked: !many, baseLens: { live: true, lens: mine } },
  );
  const at = src.place;
  const shownIf = (node: Node, text: (lens: Lens | undefined) => string) => {
    const lens = lenses.get(node);
    return lens && lens !== mine
      ? `(CASE WHEN ${q.live(kind.name, at.a, lens)} THEN ${text(lens)} END)`
      : text(lens);
  };
  return {
    q,
    a: at.a,
    /** A formula every record here can answer. */
    is: (node: Node) => q.expr(node, at, { lens: lenses.get(node) }),
    /** A formula some of these records don't show them: null there. */
    maybe: (node: Node | undefined) =>
      node === undefined || !lenses.has(node)
        ? "NULL"
        : shownIf(node, (lens) => q.expr(node, at, { lens })),
    words: (node: Node | undefined) =>
      node === undefined || !lenses.has(node)
        ? "NULL"
        : shownIf(node, (lens) => q.output(node, at, { lens })),
    select: (columns: string, conditions: ReadonlyArray<string | false>): Statement =>
      q.done(
        `${src.with}SELECT ${columns} ${src.from}${conditions
          .filter((one) => one !== false)
          .map((one) => ` AND ${one}`)
          .join("")}`,
      ),
  };
};

const run = <Row extends object>(statement: Statement) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql.unsafe<Row>(statement.text, statement.values as ReadonlyArray<unknown>),
  );
/** Which stage a record is at, for a kind that has them. */
const stageNode = (kind: CKind): Node | undefined =>
  kind.stages.length === 0
    ? undefined
    : { op: "stage", kind: kind.name, ty: { t: "choice", of: kind.stages } };
const idOf = (a: string) => `(SELECT id FROM avalon_engine_ids WHERE rid = ${a}.rid)`;

/** One `waits` rule over one kind, as `visibleWaits` in `view.ts` works it out for one record. */
const waitingOver = (
  room: Room,
  who: Who,
  moment: string,
  kind: CKind,
  wait: Wait,
  told: ReadonlyArray<Node | undefined>,
  ids?: ReadonlyArray<string>,
  /** Leaves `while` to `askedOver`, which asks it of each person in turn. */
  asked = false,
  /** Only what waits on one of these. */
  on?: ReadonlyArray<string>,
) => {
  const heldBy: Node | undefined =
    on &&
    wait.who &&
    ({ op: "in", not: false, a: wait.who, of: [...on], ty: { t: "bool" } } satisfies Node);
  const src = over(
    room,
    who,
    moment,
    kind,
    [kind.done, wait.who, wait.while, heldBy],
    [wait.until, wait.asked, ...told],
    ids,
    { holds: asked ? [heldBy] : [wait.while, heldBy], over: kind.done },
  );
  if (src === undefined) return undefined;
  const holder = wait.who && src.is(wait.who);
  return {
    ...src,
    holder,
    open: [
      `COALESCE(${src.is(kind.done!)}, 0) <> 1`,
      !asked && wait.while !== undefined && `COALESCE(${src.is(wait.while)}, 0) = 1`,
      holder !== undefined && `${holder} IS NOT NULL`,
      heldBy !== undefined && src.is(heldBy),
    ],
  };
};

/**
 * Whom each record is asked of by a wait on a role: everyone whose role opens it to them and whom
 * `while` doesn't leave out, else the owners by the same test. `on` alone, when only they matter.
 */
const askedOver = Effect.fn("SpaceWaits.asked")(function* (
  room: Room,
  moment: string,
  kind: CKind,
  wait: Wait,
  input: {
    readonly on?: string | undefined;
    readonly ids?: ReadonlyArray<string> | undefined;
    /** Also only what is so in the company's own truth, not just as each of them sees it. */
    readonly truly: boolean;
  },
) {
  const { on, ids } = input;
  const asked = new Map<string, Array<string>>();
  const role = heldIn(kind.space, wait.on);
  const holders = room.holding.flatMap(([person, roles]) => (roles.includes(role) ? [person] : []));
  const roles = withAlso(room.c, [role]);
  const openAs = Effect.fnUntraced(function* (who: Who) {
    const src = waitingOver(room, who, moment, kind, wait, [], ids);
    if (src === undefined) return [];
    return (yield* run<{ id: string }>(src.select(`${idOf(src.a)} AS id`, src.open))).map(
      (row) => row.id,
    );
  });
  // The others matter to an owner only for what none of them is asked.
  const fallsTo = on === undefined || room.owners.has(on);
  for (const person of holders) {
    if (!fallsTo && person !== on) continue;
    const owner = room.owners.has(person);
    const seen = yield* openAs({ id: person, owner, roles: owner ? [] : roles });
    const so =
      owner || !input.truly || seen.length === 0
        ? undefined
        : new Set(yield* openAs({ id: person, owner: true, roles: [] }));
    for (const id of seen)
      if (so === undefined || so.has(id)) asked.set(id, [...(asked.get(id) ?? []), person]);
  }
  if (!fallsTo) return asked;
  const taken = new Set(asked.keys());
  for (const person of on === undefined ? room.owners : [on])
    for (const id of yield* openAs({ id: person, owner: true, roles: [] }))
      if (!taken.has(id)) asked.set(id, [...(asked.get(id) ?? []), person]);
  return asked;
});

/** Repeating records whose `when` is so now and whose next one hasn't been made. */
export const readRounds = Effect.fn("SpaceWaits.rounds")(function* (
  orgId: string,
  moment: string,
  kind: CKind,
) {
  const room = yield* roomFor(orgId, yield* spaceStore());
  const { when } = kind.repeat ?? {};
  if (when === undefined || !room.catalog.has(kind.name)) return [];
  const src = over(room, EVERYTHING, moment, kind, [when], [], undefined, {
    holds: [when],
    unrepeated: true,
  });
  if (src === undefined) return [];
  return yield* run<{ id: string; rev: number }>(
    src.select(`${idOf(src.a)} AS id, ${src.a}.rev AS rev`, [`COALESCE(${src.is(when)}, 0) = 1`]),
  );
}, inOnePicture);

type WaitRow = {
  readonly id: string;
  readonly holders: ReadonlyArray<string>;
  readonly due: string | null;
  readonly asked: string | null;
  readonly title: string | number | null;
  readonly about: ReadonlyArray<string | null>;
  readonly amount: AvalonSignedMoney | undefined;
};
/**
 * The amount a wait is for: the one its own `while`, else what its kind is done by, holds to
 * nothing, as in "to_pay != 0". Of two, or of "paid < amount", none is surely what is left.
 */
const amountOf = (kind: CKind, wait: Wait) => {
  const own = heldToNothing(wait.while);
  const [first, ...rest] = own.length > 0 ? own : heldToNothing(kind.done);
  return rest.every((one) => one.name === first?.name) ? first : undefined;
};
/** What waits by one rule, whom on and until when, as `who` may know it. */
export const rowsOver = Effect.fn("SpaceWaits.rows")(function* (
  room: Room,
  who: Who,
  moment: string,
  kind: CKind,
  wait: Wait,
  input: {
    readonly title?: Node | undefined;
    readonly about?: ReadonlyArray<Node | undefined>;
    readonly amount?: Node | undefined;
    readonly on?: string | undefined;
    readonly dueBy?: string | undefined;
    readonly ids?: ReadonlyArray<string> | undefined;
  },
): Effect.fn.Return<
  { readonly rows: ReadonlyArray<WaitRow>; readonly mayHaveDay: boolean },
  SqlError.SqlError,
  SqlClient.SqlClient
> {
  const { on, dueBy } = input;
  const asked =
    wait.who === undefined
      ? yield* askedOver(room, moment, kind, wait, { on, ids: input.ids, truly: who.owner })
      : undefined;
  const ids =
    asked === undefined
      ? input.ids
      : [...asked].flatMap(([id, some]) => (on === undefined || some.includes(on) ? [id] : []));
  const none = { rows: [] as ReadonlyArray<WaitRow>, mayHaveDay: false };
  if (asked !== undefined && ids!.length === 0) return none;
  const isAsked = wait.while !== undefined && asked !== undefined && asksWho(room.c, wait.while);
  const stage = stageNode(kind);
  // What someone can't answer at its stage is asked of the owners, and not of them as well.
  const fallen =
    on !== undefined && room.owners.has(on)
      ? room.everyone.filter((one) =>
          (stage === undefined ? [undefined] : kind.stages).some((at) =>
            room.isShutOut(one, kind.name, at),
          ),
        )
      : [];
  const src = waitingOver(
    room,
    who,
    moment,
    kind,
    wait,
    [input.title, stage, input.amount, ...(input.about ?? [])],
    ids,
    isAsked,
    on === undefined ? undefined : [on, ...fallen],
  );
  if (src === undefined) return none;
  const by = src.maybe(wait.until);
  const money = input.amount?.ty.t === "money" ? input.amount.ty : undefined;
  const coin = money === undefined ? "NULL" : src.q.currency(kind.name, src.a, money.cur);
  const rows = yield* run<
    Omit<WaitRow, "holders" | "about" | "amount"> & {
      readonly holder: string | null;
      readonly stage: string | null;
      readonly about: string;
      readonly amount: number | null;
      readonly coin: string | null;
    }
  >(
    src.select(
      `${idOf(src.a)} AS id, ${src.holder ?? "NULL"} AS holder, ${src.words(stage)} AS stage, ${by} AS due, ${src.maybe(wait.asked)} AS asked, ${src.words(input.title)} AS title, json_array(${(input.about ?? []).map(src.words).join(", ")}) AS about, ${src.words(input.amount)} AS amount, ${coin} AS coin`,
      [...src.open, dueBy !== undefined && `substr(${by}, 1, 10) <= ${src.q.bind(dueBy)}`],
    ),
  );
  const quiet: ReadonlySet<string> =
    kind.name === PROMISES && rows.length > 0 ? yield* keptQuiet(room, moment) : new Set();
  return {
    rows: rows.flatMap(
      ({ holder, stage: at, due, about, amount, coin, ...row }): ReadonlyArray<WaitRow> => {
        if (quiet.has(row.id)) return [];
        const all =
          holder === null
            ? (asked?.get(row.id) ?? [])
            : room.isShutOut(holder, kind.name, at)
              ? [...room.owners]
              : [holder];
        if (holder !== null && on !== undefined && !all.includes(on)) return [];
        const minor = fromSql(money, amount);
        return [
          {
            ...row,
            due: due === "" ? null : due,
            about: decodeAbout(about),
            amount:
              typeof minor === "number" && minor !== 0 && coin !== null
                ? { minor: Math.round(minor), currency: coin }
                : undefined,
            // Who holds a role is for owners to know.
            holders: asked === undefined || who.owner ? all : all.filter((one) => one === who.id),
          },
        ];
      },
    ),
    // Someone who can't read the day still has it waiting on them.
    mayHaveDay: by !== "NULL",
  };
});

/** Each open entry of Promises and dates that is about another record, with that record's id. */
const keptEntries = Effect.fn("SpaceWaits.keptEntries")(function* (room: Room, moment: string) {
  const kind = room.c.kinds[PROMISES];
  if (kind?.done === undefined || !hasPromises(room) || !room.catalog.has(PROMISES)) return [];
  const names = new Query(room.c, room.names, EVERYTHING, moment, room.currencies, room.facts);
  const [about, due] = [names.node(PROMISES, KEPT_IN), names.node(PROMISES, "due")];
  const src = over(room, EVERYTHING, moment, kind, [kind.done, about, due], [], undefined, {
    holds: [],
    over: kind.done,
  });
  if (src === undefined) return [];
  return yield* run<{ id: string; record: string; due: string | null }>(
    src.select(`${idOf(src.a)} AS id, ${src.words(about)} AS record, ${src.words(due)} AS due`, [
      `COALESCE(${src.is(kind.done)}, 0) <> 1`,
      `COALESCE(${src.is(about)}, '') <> ''`,
    ]),
  );
});
/** Those entries, for whoever keeps them in step with the records they are about. */
export const readKeptEntries = Effect.fn("SpaceWaits.readKeptEntries")(function* (
  orgId: string,
  moment: string,
) {
  const store = yield* spaceStore();
  return yield* inOnePicture(
    Effect.flatMap(roomFor(orgId, store), (room) => keptEntries(room, moment)),
    orgId,
  );
});
/**
 * Entries whose own record waits on someone now, by a day when the entry has one: that record does
 * the reminding, so there is one. Once it can't, paused or put away, the entry is asked for again.
 */
const keptQuiet = (room: Room, moment: string) =>
  onceInSession(
    `kept-quiet:${room.company.definition}:${moment}`,
    Effect.gen(function* () {
      const byKind = Map.groupBy(yield* keptEntries(room, moment), (one) => kindOfId(one.record));
      const quiet = new Set<string>();
      if (byKind.size === 0) return quiet;
      for (const { kind } of waitingKinds(room.company, room.catalog)) {
        const entries = kind.name === PROMISES ? undefined : byKind.get(kind.name);
        if (entries === undefined) continue;
        const ids = [...new Set(entries.map((one) => one.record))];
        for (const wait of kind.waits) {
          const { rows } = yield* rowsOver(room, EVERYTHING, moment, kind, wait, { ids });
          const hasDay = new Map(rows.map((row) => [row.id, row.due !== null]));
          for (const { id, record, due } of entries)
            if (hasDay.get(record) === true || (due === null && hasDay.has(record))) quiet.add(id);
        }
      }
      return quiet;
    }),
  );

/** The clocks what is due is read by: a time of day is the company's, for whoever reads it. */
export interface DueClock {
  readonly company: string;
  readonly reader: string;
  readonly at: number;
  readonly locale?: string;
}
/** What `readSpaceWaits` goes by for a person: a time by the company's clock, a day by their own. */
export const dueClock = (clock: DueClock) => ({
  moment: timeIn(clock.at, clock.company).slice(0, 16),
  today: timeIn(clock.at, clock.reader).slice(0, 10),
  clock,
});
/** The day something is due where its reader is. */
export const dueDayOf = (item: Pick<SpaceWaitItem, "by" | "elsewhere">) =>
  item.elsewhere?.day ?? item.by?.slice(0, 10);

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const standing = (
  by: string | null,
  moment: string,
  today = moment.slice(0, 10),
  elsewhere?: AvalonDueElsewhere,
): Pick<SpaceWaitItem, "state" | "daysOverdue"> => {
  if (by === null) return { state: "open", daysOverdue: null };
  const isTimed = by.length > 10;
  if (by < (isTimed ? moment : today)) {
    const days = daysBetween(by.slice(0, 10), isTimed ? moment.slice(0, 10) : today);
    return { state: "late", daysOverdue: Math.max(0, days) };
  }
  return {
    state: (elsewhere?.day ?? by.slice(0, 10)) === today ? "today" : "coming",
    daysOverdue: null,
  };
};

type Titled = { readonly raw: string | number | null; readonly holds: string | undefined };
const READ: ReadonlySet<string> = new Set(["text", "link", "links", "person", "people"]);
/** The words a kind's records are called after, when it is words alone, so they are read with the row. */
const wordsOf = (kind: CKind, nodeOf: (field: string) => Node) => {
  const [field, second] = kind.title;
  if (field === undefined || second !== undefined) return undefined;
  const node = nodeOf(field);
  return READ.has(node.ty.t) ? node : undefined;
};
/** A day, an amount, two things or a number not given yet: what a link to the record would say. */
const titledBy = (
  kind: CKind,
  words: Node | undefined,
  row: { readonly id: string; readonly title: string | number | null },
): Titled =>
  kind.title.length === 0 || (words !== undefined && row.title !== null)
    ? { raw: row.title, holds: words?.ty.t }
    : { raw: row.id, holds: "link" };
const mentions = ({ raw, holds }: Titled): ReadonlyArray<string> => {
  if (typeof raw !== "string") return [];
  if (holds === "link" || holds === "person") return [raw];
  if (holds !== "links" && holds !== "people") return [];
  const several = decodeIds(raw);
  return several._tag === "Some" ? several.value : [];
};
/** Turns titles as stored into words this viewer may read: another record's own title, or a name. */
const readTitles = Effect.fn("SpaceWaits.titles")(function* (
  store: SpaceStore,
  orgId: string,
  who: Who,
  titled: ReadonlyArray<Titled>,
) {
  const linked = titled.filter((one) => one.holds === "link" || one.holds === "links");
  const named = titled.filter((one) => one.holds === "person" || one.holds === "people");
  const records = [...new Set(linked.flatMap(mentions))];
  const titles =
    records.length === 0
      ? new Map<string, string>()
      : new Map(yield* store.titles(orgId, who, records));
  const names = yield* peopleNames(orgId, [...new Set(named.flatMap(mentions))]);
  return (one: Titled, kindLabel: string) => {
    const ids = mentions(one);
    const words =
      one.holds === "link" || one.holds === "links"
        ? ids.map((id) => titles.get(id) ?? PRIVATE).join(", ")
        : one.holds === "person" || one.holds === "people"
          ? ids.map((id) => names.get(id) ?? "Someone").join(", ")
          : one.raw === null
            ? ""
            : String(one.raw).trim();
    return words || kindLabel;
  };
});

/**
 * Every record waiting on someone that `who` may know of, in Spaces that are live and not paused.
 * The one reader of `waits`: Waiting on you, reminders, briefs and check-ins all ask it.
 */
export const readSpaceWaits = Effect.fn("SpaceWaits.read")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  /** Now, on the company's clock: `2026-12-22T10:05`. */
  readonly moment: string;
  /** The reader's own day, which a date without a time goes by; the company's without it. */
  readonly today?: string | undefined;
  /** For a reader who may be in another zone (`dueClock`). */
  readonly clock?: DueClock | undefined;
  /** Only what waits on this person. */
  readonly on?: string | undefined;
  /** Only what is due by the end of this day, so nothing without a date. */
  readonly dueBy?: string | undefined;
  /** Beside those, the questions that are asked by now. */
  readonly withAsked?: boolean | undefined;
  readonly ids?: ReadonlyArray<string> | undefined;
  readonly kinds?: ReadonlySet<string> | undefined;
  /** Also says what each is for: an invoice's client, a step's task, how much. */
  readonly withAbout?: boolean | undefined;
  /** Also what is in paused Spaces, where nobody is reminded. */
  readonly evenPaused?: boolean | undefined;
}) {
  const { orgId, who, moment, clock, dueBy } = input;
  const store = yield* spaceStore();
  // A time may fall two days later on the company's calendar than where its reader is.
  const upTo =
    dueBy === undefined || clock === undefined ? dueBy : (addDate(dueBy, 2, "days") ?? dueBy);
  const asked = input.ids && new Set(input.ids.map(kindOfId));
  return yield* inOnePicture(
    Effect.gen(function* () {
      const room = yield* roomFor(orgId, store);
      const found: Array<
        Omit<SpaceWaitItem, "title"> & {
          readonly titled: Titled;
          readonly about: ReadonlyArray<Titled>;
          /** How many of `about` may say what it is for, and where whom a numbered one is for stands. */
          readonly abouts: number;
          readonly headed: number;
        }
      > = [];
      for (const { kind, spaceName, kindLabel } of waitingKinds(
        room.company,
        room.catalog,
        input.evenPaused,
      )) {
        if (input.kinds !== undefined && !input.kinds.has(kind.name)) continue;
        if (asked !== undefined && !asked.has(kind.name)) continue;
        for (const wait of kind.waits) {
          const isDated = wait.until !== undefined;
          if (dueBy !== undefined && !isDated && !(input.withAsked && wait.asked)) continue;
          const nodeOf = (field: string) =>
            new Query(room.c, room.names, who, moment, room.currencies, room.facts).node(
              kind.name,
              field,
            );
          const title = wordsOf(kind, nodeOf);
          const abouts = input.withAbout ? aboutFields(kind) : [];
          const whom = input.withAbout ? headedBy(room.c, kind)?.for : undefined;
          // After those that say what it is for, unless it is one of them.
          const asks = whom === undefined || abouts.includes(whom) ? abouts : [...abouts, whom];
          const about = asks.map(nodeOf);
          const headed = whom === undefined ? -1 : asks.indexOf(whom);
          const { rows, mayHaveDay } = yield* rowsOver(room, who, moment, kind, wait, {
            title,
            about,
            amount: input.withAbout ? amountOf(kind, wait) : undefined,
            on: input.on,
            dueBy: isDated ? upTo : undefined,
            ids: input.ids,
          });
          for (const { due, asked: from, ...row } of rows) {
            const elsewhere =
              due === null || clock === undefined
                ? undefined
                : avalonDueElsewhere(due, clock.company, clock.reader, clock.at, clock.locale);
            if (dueBy !== undefined && isDated && (elsewhere?.day ?? due!.slice(0, 10)) > dueBy)
              continue;
            found.push({
              space: kind.space,
              spaceName,
              kind: kind.name,
              kindLabel,
              id: row.id,
              wait: wait.name,
              holders: row.holders,
              ...(wait.who === undefined ? { role: wait.on } : {}),
              by: due,
              ...(elsewhere === undefined ? {} : { elsewhere }),
              say: wait.say,
              ...(from === null ? {} : { asked: from }),
              ...(row.amount === undefined ? {} : { amount: row.amount }),
              ...(due === null && mayHaveDay
                ? { state: "undated" as const, daysOverdue: null }
                : standing(due, moment, input.today, elsewhere)),
              titled: titledBy(kind, title, row),
              about: row.about.map((raw) => ({ raw, holds: "link" })),
              abouts: abouts.length,
              headed: row.title === null ? -1 : headed,
            });
          }
        }
      }
      const words = yield* readTitles(
        store,
        orgId,
        who,
        found.flatMap((one) => [one.titled, ...one.about]),
      );
      return found.map(({ titled, about, abouts, headed, ...item }): SpaceWaitItem => {
        const named = about.map((one) => words(one, ""));
        const isSaid = (name: string | undefined) =>
          name !== undefined && name !== "" && name !== PRIVATE;
        const of = named.slice(0, abouts).find(isSaid);
        const whom = named[headed];
        return {
          ...item,
          title: words(titled, item.kindLabel),
          ...(of === undefined ? {} : { of }),
          ...(whom === undefined || !isSaid(whom) ? {} : { for: whom }),
        };
      });
    }),
    orgId,
  );
});

/**
 * What is due by `dueBy` that every one of `viewers` may know in the same way, for words they all
 * read. A date or title one of them can't see is left out for all.
 */
export const readSharedSpaceWaits = Effect.fn("SpaceWaits.readShared")(function* (input: {
  readonly orgId: string;
  readonly viewers: ReadonlyArray<Who>;
  readonly moment: string;
  readonly today?: string | undefined;
  readonly clock?: DueClock | undefined;
  readonly dueBy: string;
  readonly on?: string | undefined;
}) {
  // Every owner sees the same, so one stands for all, and goes last: the others know of less.
  const viewers = [
    ...input.viewers.filter((who) => !who.owner),
    ...input.viewers.filter((who) => who.owner).slice(0, 1),
  ];
  let shared: ReadonlyArray<SpaceWaitItem> | undefined;
  for (const who of viewers) {
    const seen: ReadonlyArray<SpaceWaitItem> = yield* readSpaceWaits({
      ...input,
      who,
      ...(shared === undefined ? {} : { ids: [...new Set(shared.map((item) => item.id))] }),
    });
    if (shared === undefined) shared = seen;
    else {
      const theirs = new Map(seen.map((item) => [`${item.id}\0${item.wait}`, item]));
      shared = shared.flatMap((item) => {
        const other = theirs.get(`${item.id}\0${item.wait}`);
        if (other === undefined || other.by !== item.by) return [];
        const holders = item.holders.filter((one) => other.holders.includes(one));
        // By name it is one person or another. By role it is the same wait, whoever each knows of.
        if (item.role === undefined && holders.length === 0) return [];
        const title = other.title === item.title ? item.title : item.kindLabel;
        return [{ ...item, title, holders }];
      });
    }
    if (shared.length === 0) return [];
  }
  return shared ?? [];
});

const orderItems = (a: AvalonEngineWaitItem, b: AvalonEngineWaitItem) =>
  Number(b.late) - Number(a.late) ||
  Number(a.by === undefined) - Number(b.by === undefined) ||
  (a.by !== undefined && b.by !== undefined && a.by !== b.by ? (a.by < b.by ? -1 : 1) : 0) ||
  (a.space < b.space ? -1 : a.space > b.space ? 1 : 0) ||
  (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0) ||
  (a.wait < b.wait ? -1 : a.wait > b.wait ? 1 : 0);

const NEEDS_THEM_NOW: ReadonlySet<SpaceWaitItem["state"]> = new Set(["late", "today", "open"]);

const recordsBySpace = (all: ReadonlyArray<readonly [space: string, id: string]>) =>
  Object.fromEntries(
    [...Map.groupBy(all, ([space]) => space)].map(([space, some]) => [
      space,
      new Set(some.map(([, id]) => id)).size,
    ]),
  );

/** What `who` may do about each of these right where it is listed, by record. */
const readNext = Effect.fn("SpaceWaits.next")(function* (
  orgId: string,
  who: Who,
  moment: string,
  items: ReadonlyArray<Pick<AvalonEngineWaitItem, "kind" | "recordId" | "wait">>,
) {
  const next = new Map<string, AvalonEngineWaitNext>();
  if (items.length === 0) return next;
  const store = yield* spaceStore();
  return yield* inOnePicture(
    Effect.gen(function* () {
      const { c, names, currencies, facts, company } = yield* roomFor(orgId, store);
      const none = new Map<string, never>();
      const asking = {
        c,
        who,
        rights: rightsOf(c, who),
        me: who.id,
        today: moment.slice(0, 10),
        now: moment,
        lookup: { titles: none, people: none, files: none, home: AVALON_NO_CURRENCY },
      };
      for (const [name, some] of Map.groupBy(items, (item) => item.kind)) {
        const kind = c.kinds[name]!;
        const steps = new Map(
          kind.waits.flatMap((wait) => {
            const money = amountOf(kind, wait) !== undefined;
            const step = nextStep(asking, kind, wait, { money, paused: company.paused });
            return step === undefined ? [] : [[wait.name, step] as const];
          }),
        );
        const waits = new Map(some.map((item) => [item.recordId, item.wait]));
        const ids = [...waits].flatMap(([id, wait]) => (steps.has(wait) ? [id] : []));
        if (ids.length === 0) continue;
        const reads = ["stage", ...[...steps.values()].flatMap((step) => step.reads)];
        const query = new Query(c, names, who, moment, currencies, facts);
        const asked = query.records(name, { ids }, reads);
        for (const found of yield* run<Row>(asked)) {
          const { row } = toRow(c, who, name, asked, found);
          const step = steps.get(waits.get(row.id)!)?.on(row);
          if (step !== undefined) next.set(row.id, step);
        }
      }
      return next;
    }),
    orgId,
  );
});

/**
 * What waits on `who` now in every live Space, for Waiting on you and the badges, but for what is
 * set aside. What is due later stays in its Space until its day comes.
 */
export const readMySpaceWaits = Effect.fn("SpaceWaits.readMine")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly moment: string;
  readonly today?: string | undefined;
  readonly clock?: DueClock | undefined;
  readonly holds: ReadonlyArray<Hold>;
}) {
  const reader = { _tag: "people" as const, people: [input.who.id] };
  const held = new Set(holdsFor(input.holds, reader).map((hold) => hold.recordId));
  const theirs = yield* readSpaceWaits({ ...input, on: input.who.id, withAbout: true });
  const mine = theirs.filter((one) => NEEDS_THEM_NOW.has(one.state) && !held.has(one.id));
  const every = mine
    .map((one): AvalonEngineWaitItem => ({
      space: one.space,
      spaceName: one.spaceName,
      kind: one.kind,
      kindLabel: one.kindLabel,
      recordId: one.id,
      wait: one.wait,
      title: one.title,
      ...(one.of === undefined ? {} : { of: one.of }),
      ...(one.for === undefined ? {} : { for: one.for }),
      ...(one.say === undefined ? {} : { say: one.say }),
      ...(one.amount === undefined ? {} : { amount: one.amount }),
      ...(one.by === null ? {} : { by: one.by }),
      ...(one.by === null || one.by.length === 10 || input.clock === undefined
        ? {}
        : { zone: input.clock.company }),
      late: one.state === "late",
      dueToday: one.state === "today",
    }))
    .toSorted(orderItems);
  // One record is one row however many things it waits for: the most pressing, then what else,
  // and an amount only where they all wait for the same one.
  const folded = [...Map.groupBy(every, (item) => item.recordId).values()].map((some) => {
    const says = [...new Set(some.flatMap((one) => one.say ?? []))];
    const { amount, ...first } = some[0]!;
    const agreed = some.every((one) => one.amount?.minor === amount?.minor);
    return {
      ...first,
      ...(says.length < 2 ? {} : { say: says.join(" · ") }),
      ...(amount === undefined || !agreed ? {} : { amount }),
    };
  });
  const steps = yield* readNext(input.orgId, input.who, input.moment, folded);
  const items = folded.map((item): AvalonEngineWaitItem => {
    const next = steps.get(item.recordId);
    return next === undefined ? item : { ...item, next };
  });
  return {
    asOf: input.moment,
    total: items.length,
    late: items.filter((item) => item.late).length,
    bySpace: recordsBySpace(items.map((item) => [item.space, item.recordId])),
    items,
    yours: recordsBySpace(theirs.map((one) => [one.space, one.id])),
  } satisfies AvalonEngineWaitsResult;
});

/** What has a date, or asks a question, and truly waits on someone. */
export type Waiting = {
  readonly kinds: Set<string>;
  readonly ids: Set<string>;
  /** Each record with the name of what it waits for: `tasks:4\0due`. */
  readonly waits: Set<string>;
};
/** What has a date, or asks a question, and waits on each person, in the company's own truth. */
export const readWaitHolders = Effect.fn("SpaceWaits.holders")(function* (
  orgId: string,
  moment: string,
) {
  const store = yield* spaceStore();
  return yield* inOnePicture(
    Effect.gen(function* () {
      const room = yield* roomFor(orgId, store);
      const holders = new Map<string, Waiting>();
      for (const { kind } of waitingKinds(room.company, room.catalog))
        for (const wait of kind.waits) {
          if (wait.until === undefined && wait.asked === undefined) continue;
          const add = (holder: string, id: string) => {
            const theirs = holders.get(holder) ?? {
              kinds: new Set(),
              ids: new Set(),
              waits: new Set(),
            };
            holders.set(holder, theirs);
            theirs.kinds.add(kind.name);
            theirs.ids.add(id);
            theirs.waits.add(`${id}\0${wait.name}`);
          };
          if (wait.who === undefined) {
            const asked = yield* askedOver(room, moment, kind, wait, { truly: true });
            for (const [id, some] of asked) for (const holder of some) add(holder, id);
            continue;
          }
          const stage = stageNode(kind);
          const src = waitingOver(room, EVERYTHING, moment, kind, wait, [stage]);
          if (src === undefined) continue;
          const rows = yield* run<{ id: string; holder: string; stage: string | null }>(
            src.select(
              `${idOf(src.a)} AS id, ${src.holder} AS holder, ${src.words(stage)} AS stage`,
              src.open,
            ),
          );
          const quiet: ReadonlySet<string> =
            kind.name === PROMISES && rows.length > 0 ? yield* keptQuiet(room, moment) : new Set();
          for (const { id, holder, stage: at } of rows.filter((row) => !quiet.has(row.id)))
            for (const one of room.isShutOut(holder, kind.name, at) ? room.owners : [holder])
              add(one, id);
        }
      return holders;
    }),
    orgId,
  );
});

/**
 * How many records wait on each person and agent, how many of those are late, and how many are
 * late or due by `soon` (a day), in the company's own truth.
 */
export const readWaitLoads = Effect.fn("SpaceWaits.loads")(function* (
  orgId: string,
  moment: string,
  soon: string,
) {
  const store = yield* spaceStore();
  return yield* inOnePicture(
    Effect.gen(function* () {
      const room = yield* roomFor(orgId, store);
      const held = new Map<
        string,
        { readonly open: Set<string>; readonly late: Set<string>; readonly soon: Set<string> }
      >();
      for (const { kind } of waitingKinds(room.company, room.catalog))
        for (const wait of kind.waits) {
          const { rows } = yield* rowsOver(room, EVERYTHING, moment, kind, wait, {});
          for (const { id, due, holders } of rows)
            for (const holder of holders) {
              const mine = held.get(holder) ?? {
                open: new Set(),
                late: new Set(),
                soon: new Set(),
              };
              held.set(holder, mine);
              mine.open.add(id);
              if (standing(due, moment).state === "late") mine.late.add(id);
              if (due !== null && due.slice(0, 10) <= soon) mine.soon.add(id);
            }
        }
      return new Map(
        [...held].map(([id, one]) => [
          id,
          { open: one.open.size, late: one.late.size, soon: one.soon.size },
        ]),
      );
    }),
    orgId,
  );
});

/**
 * The role a record waits on while nobody can be asked: each who holds it, and each owner, is left out
 * by who they are, as in a company of one. Only for whoever is shown what says that it waits.
 */
export const readUnasked = Effect.fn("SpaceWaits.unasked")(function* (
  orgId: string,
  moment: string,
  who: Who,
  id: string,
) {
  const store = yield* spaceStore();
  const { c } = yield* store.company(orgId);
  const kind = c.kinds[kindOfId(id)];
  const waits = kind?.waits.filter((one) => canLeaveAllOut(c, one)) ?? [];
  if (kind?.done === undefined || waits.length === 0) return undefined;
  return yield* inOnePicture(
    Effect.gen(function* () {
      const room = yield* roomFor(orgId, store);
      if (room.company.paused.has(kind.space)) return undefined;
      for (const wait of waits) {
        // Nobody by that name, so left out by nothing: whoever joined now would be asked.
        const open = waitingOver(room, EVERYTHING, moment, kind, wait, [], [id]);
        const shown = waitingOver(room, who, moment, kind, wait, [], [id], true);
        if (open === undefined || shown === undefined) continue;
        if ((yield* run(open.select("1", open.open))).length === 0) continue;
        if ((yield* run(shown.select("1", []))).length === 0) continue;
        const asked = yield* askedOver(room, moment, kind, wait, { ids: [id], truly: true });
        if (asked.size === 0) return wait.on;
      }
      return undefined;
    }),
    orgId,
  );
});

export interface OpenRecord {
  readonly id: string;
  readonly kind: string;
  readonly addedBy: string;
}
/**
 * Every record of a kind that waits on people and isn't done, in the company's own truth. `looked`
 * has the kinds that covers, with the names of their waits: a record of any other kind is paused
 * or gone from the definition, not finished.
 */
export const readOpenRecords = Effect.fn("SpaceWaits.open")(function* (
  orgId: string,
  moment: string,
) {
  const store = yield* spaceStore();
  return yield* inOnePicture(
    Effect.gen(function* () {
      const room = yield* roomFor(orgId, store);
      const open = new Map<string, OpenRecord>();
      const looked = new Map<string, ReadonlyArray<string>>();
      for (const { kind, done } of waitingKinds(room.company, room.catalog)) {
        const src = over(room, EVERYTHING, moment, kind, [done], [], undefined, {
          holds: [],
          over: done,
        });
        if (src === undefined) continue;
        looked.set(
          kind.name,
          kind.waits.map((wait) => wait.name),
        );
        const rows = yield* run<{ id: string; addedBy: string }>(
          src.select(`${idOf(src.a)} AS id, ${src.a}.added_by AS "addedBy"`, [
            `COALESCE(${src.is(done)}, 0) <> 1`,
          ]),
        );
        for (const row of rows) open.set(row.id, { ...row, kind: kind.name });
      }
      return { open, looked, kinds: new Set(Object.keys(room.c.kinds)) };
    }),
    orgId,
  );
});

/**
 * Of `ids`, all of one kind, those `who` can open and may know are done, with their titles. Asked
 * as `EVERYTHING` it says which are done; a removed record is in neither answer.
 */
export const readDone = Effect.fn("SpaceWaits.done")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly moment: string;
  readonly kind: string;
  readonly ids: ReadonlyArray<string>;
}) {
  const { orgId, who, moment } = input;
  const store = yield* spaceStore();
  return yield* inOnePicture(
    Effect.gen(function* () {
      const room = yield* roomFor(orgId, store);
      const asked = waitingKinds(room.company, room.catalog).find(
        (one) => one.kind.name === input.kind,
      );
      const done = new Map<string, { readonly title: string; readonly spaceName: string }>();
      if (asked === undefined || input.ids.length === 0) return done;
      const title = wordsOf(asked.kind, (field) =>
        new Query(room.c, room.names, who, moment, room.currencies, room.facts).node(
          input.kind,
          field,
        ),
      );
      const src = over(room, who, moment, asked.kind, [asked.done], [title], input.ids);
      if (src === undefined) return done;
      const rows = yield* run<{ id: string; title: string | number | null }>(
        src.select(`${idOf(src.a)} AS id, ${src.words(title)} AS title`, [
          `COALESCE(${src.is(asked.done)}, 0) = 1`,
        ]),
      );
      const titled = rows.map((row) => titledBy(asked.kind, title, row));
      const words = yield* readTitles(store, orgId, who, titled);
      for (const [at, row] of rows.entries())
        done.set(row.id, {
          title: words(titled[at]!, asked.kindLabel),
          spaceName: asked.spaceName,
        });
      return done;
    }),
    orgId,
  );
});

export interface RecordWords {
  readonly title: string;
  readonly space: string;
  readonly spaceName: string;
  /** What it is for or part of, when its reader may know. */
  readonly of?: string;
  readonly done: boolean;
}
/** What each of `ids` is called, what it is for and whether it is done, for those `who` can open. */
export const readRecordWords = Effect.fn("SpaceWaits.recordWords")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly moment: string;
  readonly ids: ReadonlyArray<string>;
}) {
  const { orgId, who, moment } = input;
  const found = new Map<string, RecordWords>();
  if (input.ids.length === 0) return found;
  const store = yield* spaceStore();
  const sql = yield* SqlClient.SqlClient;
  return yield* inOnePicture(
    Effect.gen(function* () {
      const room = yield* roomFor(orgId, store);
      const spaces = new Map(
        outlinesFor(room.company).map((outline) => [outline.space, outline.name]),
      );
      const kinds = yield* sql<{ name: string }>`SELECT DISTINCT k.name FROM avalon_engine_ids i
        JOIN avalon_engine_kinds k ON k.org_id = i.org_id AND k.kind = i.kind
        WHERE i.org_id = ${orgId}
          AND i.id IN (SELECT value FROM json_each(${encodeIds(input.ids)}))`;
      const read: Array<{
        readonly id: string;
        readonly kind: CKind;
        readonly titled: Titled;
        readonly about: ReadonlyArray<Titled>;
        readonly done: boolean;
      }> = [];
      for (const { name } of kinds) {
        const kind = room.c.kinds[name];
        if (kind === undefined || !room.catalog.has(name)) continue;
        const nodeOf = (field: string) =>
          new Query(room.c, room.names, who, moment, room.currencies, room.facts).node(name, field);
        const title = wordsOf(kind, nodeOf);
        const about = aboutFields(kind).map(nodeOf);
        const src = over(room, who, moment, kind, [], [title, kind.done, ...about], input.ids);
        if (src === undefined) continue;
        const rows = yield* run<{
          id: string;
          title: string | number | null;
          about: string;
          done: number | null;
        }>(
          src.select(
            `${idOf(src.a)} AS id, ${src.words(title)} AS title, json_array(${about.map(src.words).join(", ")}) AS about, ${src.maybe(kind.done)} AS done`,
            [],
          ),
        );
        for (const row of rows)
          read.push({
            id: row.id,
            kind,
            titled: titledBy(kind, title, row),
            about: decodeAbout(row.about).map((raw): Titled => ({ raw, holds: "link" })),
            done: row.done === 1,
          });
      }
      const words = yield* readTitles(
        store,
        orgId,
        who,
        read.flatMap((row) => [row.titled, ...row.about]),
      );
      for (const { id, kind, titled, about, done } of read) {
        const of = about
          .map((one) => words(one, ""))
          .find((said) => said !== "" && said !== PRIVATE);
        found.set(id, {
          title: words(titled, kindWords(kind.name, kind.d as never).one),
          space: kind.space,
          spaceName: spaces.get(kind.space) ?? kind.space,
          ...(of === undefined ? {} : { of }),
          done,
        });
      }
      return found;
    }),
    orgId,
  );
});

/**
 * The newest change after `after` to a record that links to `id`, such as the payment that settled
 * a bill, so a finished record can say whose change finished it.
 */
export const readLinkedChange = Effect.fn("SpaceWaits.linkedChange")(function* (
  orgId: string,
  kind: string,
  id: string,
  after: number,
) {
  const store = yield* spaceStore();
  const sql = yield* SqlClient.SqlClient;
  return yield* inOnePicture(
    Effect.gen(function* () {
      const { c, names, catalog } = yield* roomFor(orgId, store);
      const [record] = yield* sql<{ rid: number }>`SELECT rid FROM avalon_engine_ids
        WHERE org_id = ${orgId} AND id = ${id}`;
      if (record === undefined) return undefined;
      const linking = Object.values(c.kinds).flatMap((one) =>
        !catalog.has(one.name)
          ? []
          : Object.values(one.fields).flatMap(({ name, ty }) =>
              ty.t === "link" && (ty.to === kind || ty.to === ANY)
                ? [
                    `SELECT rid FROM ${names.table(one.name)} WHERE ${names.column(one.name, name)} = ?1`,
                  ]
                : [],
            ),
      );
      const [change] = yield* sql.unsafe<{ by: string; id: string }>(
        `SELECT c.by_id AS "by", i.id FROM avalon_engine_changes c JOIN avalon_engine_ids i ON i.rid = c.rid
          WHERE c.org_id = ?2 AND c.seq > ?3 AND c.rid IN (${[
            "SELECT from_rid FROM avalon_engine_links WHERE to_rid = ?1",
            ...linking,
          ].join(" UNION ALL ")}) ORDER BY c.seq DESC LIMIT 1`,
        [record.rid, orgId, after],
      );
      return change;
    }),
    orgId,
  );
});
