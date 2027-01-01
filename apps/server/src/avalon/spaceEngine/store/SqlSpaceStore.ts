import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import { localeOf } from "@t3tools/contracts/avalonRegion";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import type * as SqlError from "effect/sql/SqlError";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Stream from "effect/Stream";

import { sha256Hex } from "../../shortHash.ts";
import { archivedKind, defsOf } from "../build/whole.ts";
import { sealWords } from "../build/outside.ts";
import { asleepBy, asMet, isListed } from "../asleep.ts";
import { compileSources } from "../company.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import {
  nextNumber,
  addsNow,
  canHave,
  decide,
  decideInTurns,
  eachSteps,
  empty,
  eyes,
  fieldFor,
  kindOfId,
  knows,
  seer,
  topAggs,
  topKind,
  type Rec,
  type State,
} from "../engine.ts";
import { filesIn, peopleIn } from "../files/fileCommands.ts";
import { keepPrint as withPrint } from "../keepPrint.ts";
import { countedPast, numberFields, patternOf } from "../serials.ts";
import { hasYetToMove } from "../oldLists.ts";
import { putBack as broughtBack } from "../many/putBack.ts";
import { siftFor } from "../many/sift.ts";
import type { C } from "../lang.ts";
import { oursKey } from "../ours.ts";
import { throughKey, withKeyRole } from "../keyRole.ts";
import { withHeldRoles } from "../roles.ts";
import { exportVersion } from "../service/compose.ts";
import { rowTogether } from "../service/together.ts";
import { numbersNext, wouldSave } from "../service/wouldSave.ts";
import { ownTitle } from "../service/shapes.ts";
import { unseenOf } from "../service/told.ts";
import { fedRefusal, keptThere, unfed, unitRefusal, withFed } from "../sync/fed.ts";
import { fedsFrom, fedSql } from "../sync/fedKinds.ts";
import { comeBack, leave } from "../sync/leave.ts";
import { takeBack as takenBack } from "../takeBack.ts";
import { inTurns } from "../turns.ts";
import { GOING, fromSql, Query, type After, type Names, type Statement } from "../sql.ts";
import { RepeatRefused } from "../types.ts";
import type {
  Change,
  Cmd,
  Company,
  HeldRole,
  RolesGiven,
  KeptSpace,
  GoingBack,
  ListAnswer,
  ListAsk,
  Misfit,
  Moving,
  Numbers,
  Outcome,
  Refusal,
  Shown,
  Source,
  ReadyNote,
  SpaceNote,
  SpaceStore,
  SpaceVersion,
  Who,
  WrittenBack,
  Written,
} from "../types.ts";
import { pageAndSums, tallied, toRow, type Row } from "./answers.ts";
import {
  type Catalog,
  columnOf,
  fitTables,
  namesOf,
  readCatalog,
  notedColumns,
  STAGE,
  unposted,
  type LeftUnread,
  tableOf,
  tooLarge,
} from "./catalog.ts";
import {
  brokenRules,
  kindsAtRisk,
  leftUnread,
  lostPlaces,
  outgrown,
  rulesToAsk,
  strayPlaces,
  strayValues,
  untold,
  versionCalled,
  type Unfit,
} from "./fits.ts";
import {
  broughtOver,
  CARRIED,
  type Going,
  goingBack,
  stageBefore,
  writtenElsewhere,
  writtenSince,
} from "./goingBack.ts";
import { changeSeenSql, EVERYONE, filesNamed, holding, rolesOf } from "./held.ts";
import { linkingTo } from "./linking.ts";
import { readLogged } from "./logged.ts";
import { newestIn } from "./newest.ts";
import { saveRecords } from "./save.ts";
import { Loader } from "./load.ts";
import { requestKey } from "./requestKey.ts";
import { everyoneNamed, peopleNames, titlesOf } from "./titles.ts";
import {
  CurrentReadSession,
  onceInSession,
  passesOf,
  personKey,
  sharedPassPlans,
  type ActiveReadSession,
} from "./readSession.ts";
import { readInTurn, withinLimit } from "./readTurns.ts";

const PAGE = 50;
const MOST = 2000;
/** Settled changes are told once; a screen that was away longer simply reads again. */
const MISSED = 500;
const NOTES = 50;
const ANYONE: Who = { id: "", owner: true, roles: [] };

type Live = Company & {
  readonly catalog: Catalog;
  readonly names: Names;
  /** As its authors wrote it, and what this company's details made of its words. */
  readonly written: C;
  readonly ours: string;
};
type Moved = {
  readonly seq: number;
  readonly kinds: ReadonlyArray<string>;
  readonly definition: boolean;
};

/** Undoes a publish that some records don't fit. */
class Stale extends Schema.TaggedError<Stale>()("SpaceStore.Stale", {}) {}
class Undone extends Schema.TaggedError<Undone>()("SpaceStore.Undone", {
  misfits: Schema.Array(Schema.Struct({ place: Schema.String, say: Schema.String })),
}) {}

const kindOf = (id: string) => (id.includes(":") ? kindOfId(id) : "");

/** A clock set back never makes a record change before it was last changed. */
const inOrder = (was: Rec | undefined, now: Rec): Rec => {
  if (was === undefined || now.changed >= was.changed) return now;
  const { changed } = was;
  return {
    ...now,
    changed,
    ...(now.since === was.since ? {} : { since: changed }),
    ...(now.undone === was.undone ? {} : { undone: changed }),
  };
};
/** The same words in the same request, however its keys were ordered. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== "object" || value === null) return value;
  return Object.entries(value)
    .filter(([, held]) => held !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, held]) => [key, canonical(held)]);
};
const fingerprint = (value: unknown) => sha256Hex(JSON.stringify(canonical(value)));
const asJson = (value: object) => JSON.stringify(value);
const asNote = (note: SpaceNote) => JSON.stringify(note);
const writtenIn = (text: string) => JSON.parse(text) as ReadonlyArray<Written>;

const toCursor = (after: After, asked: string) =>
  Buffer.from(JSON.stringify([asked, after.v, after.rid])).toString("base64url");
/** A cursor only continues the list it came from. */
const fromCursor = (cursor: string, asked: string): After | undefined => {
  try {
    const [from, v, rid] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as [
      unknown,
      unknown,
      unknown,
    ];
    const plain = v === null || typeof v === "string" || typeof v === "number";
    return from === asked && plain && Number.isSafeInteger(rid)
      ? { v, rid: rid as number }
      : undefined;
  } catch {
    return undefined;
  }
};

const GONE = "You're no longer in this company.";

export type StoreOptions = {
  /** The moment it is for this company, on its own clock: `2026-12-22T10:05`. */
  readonly moment: (org: string) => Effect.Effect<string>;
  /** The currency it keeps its books in. */
  readonly home?: (org: string) => Effect.Effect<string>;
  /** Company details read by `company.<detail>` formulas and `{company_year}` serials. */
  readonly company?: (org: string) => Effect.Effect<CompanyDetails>;
  /** Which of these files this person can open now. Without it, any file may go on a record. */
  readonly filesOpen?: (
    org: string,
    who: Who,
    ids: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlySet<string>, SqlError.SqlError>;
  /** Which of these are people or agents in the company now. Without it, any id may be named. */
  readonly peopleHere?: (
    org: string,
    ids: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlySet<string>, SqlError.SqlError>;
  /** Whether this person is in the company now, and an owner. Undefined for the app itself. */
  readonly personNow?: (
    org: string,
    id: string,
  ) => Effect.Effect<
    { readonly here: boolean; readonly owner: boolean } | undefined,
    SqlError.SqlError
  >;
};

export const makeSqlSpaceStore = Effect.fn("SpaceStore.make")(function* (options: StoreOptions) {
  const sql = yield* SqlClient.SqlClient;
  const provide = Effect.provideService(SqlClient.SqlClient, sql);
  const told = yield* PubSub.unbounded<{ readonly org: string } & Moved>();
  const kept = new Map<string, Live>();

  const run = (statement: Statement) =>
    withinLimit(sql, sql.unsafe<Row>(statement.text, statement.values as ReadonlyArray<unknown>));
  /** A short look every page starts with, which never waits behind its company's long reads. */
  const glancing = <A>(effect: Effect.Effect<A, SqlError.SqlError>) =>
    Effect.flatMap(CurrentReadSession, (session) =>
      session !== undefined ? effect : NodeSqliteClient.readOnly(sql.withTransaction(effect)),
    );
  /** One unmoving picture of the database for everything a read asks. */
  const reading = <A>(org: string, effect: Effect.Effect<A, SqlError.SqlError>) =>
    Effect.flatMap(CurrentReadSession, (session) =>
      session !== undefined ? effect : readInTurn(sql, org, effect),
    );

  const asleepIn = (org: string) =>
    sql<Pick<SpaceNote, "did" | "space">>`SELECT json_extract(became, '$.did') AS did,
        json_extract(became, '$.space') AS space
      FROM avalon_engine_changes WHERE org_id = ${org} AND rid IS NULL
        AND json_extract(became, '$.did') IN ('asleep', 'woken') ORDER BY seq`.pipe(
      Effect.map(asleepBy),
    );
  /** What the company's profile says, asked once by everything in one read. */
  const detailsOf = Effect.fn("SpaceStore.details")(function* (org: string) {
    const session = yield* CurrentReadSession;
    const key = `details:${org}`;
    if (session?.cache.has(key)) return session.cache.get(key) as CompanyDetails | undefined;
    const details = options.company ? yield* options.company(org) : undefined;
    session?.cache.set(key, details);
    return details;
  });
  /** The definition as this transaction sees it, compiled once for each time it changes. */
  const liveOf = Effect.fn("SpaceStore.live")(function* (org: string) {
    const session = yield* CurrentReadSession;
    const cached = session?.cache.get(`live:${org}`) as Live | undefined;
    if (cached !== undefined) return cached;
    const [row] = yield* sql<{ definition: number; fed: string }>`SELECT definition,
        ${fedSql(sql, org)} AS fed
      FROM avalon_engine_companies WHERE org_id = ${org}`;
    const definition = row?.definition ?? 0;
    const fed = row?.fed ?? "[]";
    const had = kept.get(org);
    const details = yield* detailsOf(org);
    const oursOf = (c: C) => `${oursKey(c, details)}\n${fed}`;
    const met = (c: C, asleep: ReadonlySet<string>) =>
      withFed(withKeyRole(asMet(c, asleep, details)), fedsFrom(fed));
    if (had?.definition === definition) {
      const ours = oursOf(had.written);
      const live: Live =
        ours === had.ours ? had : { ...had, ours, details, c: met(had.written, had.asleep) };
      session?.cache.set(`live:${org}`, live);
      return live;
    }
    const spaces = yield* sql<Source & { paused: number }>`SELECT s.space, v.version, v.body,
        s.paused
      FROM avalon_engine_spaces s JOIN avalon_engine_versions v
        ON v.org_id = s.org_id AND v.space = s.space AND v.version = s.live
      WHERE s.org_id = ${org} ORDER BY s.space`;
    const sources = spaces.map(({ space, version, body }) => ({ space, version, body }));
    const asleep = yield* asleepIn(org);
    const catalog = yield* provide(readCatalog(org));
    const compiled = compileSources(sources, true);
    if (compiled.problems.length > 0)
      yield* Effect.logError("A company's Spaces have parts this version can't read", {
        org,
        problems: compiled.problems.map(({ message, place }) => `${place}: ${message}`),
      });
    const written = withHeldRoles(compiled.c);
    const live: Live = {
      c: met(written, asleep),
      written,
      ours: oursOf(written),
      details,
      sources,
      asleep,
      definition,
      paused: new Set(spaces.filter((one) => one.paused === 1).map((one) => one.space)),
      catalog,
      names: namesOf(catalog),
    };
    session?.cache.set(`live:${org}`, live);
    return live;
  });
  // A read may be part of a larger write, and its number is used again if that is undone.
  const remember = (org: string, live: Live) =>
    sql.afterCommit(
      Effect.sync(() => {
        const had = kept.get(org);
        if (
          !had ||
          had.definition < live.definition ||
          (had.definition === live.definition && had.ours !== live.ours)
        )
          kept.set(org, live);
      }),
    );
  const committed = (org: string) =>
    Effect.tap(liveOf(org), (live) => (kept.get(org) === live ? Effect.void : remember(org, live)));
  const asking = Effect.fn("SpaceStore.asking")(function* (org: string, live: Live, who: Who) {
    const session = yield* CurrentReadSession;
    const key = `asking:${org}`;
    let env = session?.cache.get(key) as
      | {
          readonly moment: string;
          readonly codes: ReadonlyArray<string>;
          readonly company?: CompanyDetails;
        }
      | undefined;
    if (env === undefined) {
      const moment = yield* options.moment(org);
      const used = yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
        WHERE org_id = ${org} ORDER BY code`;
      const home = options.home ? yield* options.home(org) : undefined;
      const given = yield* detailsOf(org);
      env = {
        moment,
        codes: used.map((one) => one.code),
        ...(home || given
          ? { company: { ...given, ...(home ? { home_currency: home } : {}) } }
          : {}),
      };
      session?.cache.set(key, env);
    }
    return () =>
      new Query(
        live.c,
        live.names,
        who,
        env.moment,
        env.codes,
        env.company,
        session && passesOf(session, who),
      );
  });
  const preparePass = Effect.fnUntraced(function* (
    session: ActiveReadSession | undefined,
    live: Live,
    who: Who,
    query: () => Query,
    kind: string,
  ) {
    if (!session?.uses) return;
    const plan = sharedPassPlans(live.c).get(kind) ?? { values: [], fields: [] };
    if (plan.values.length === 0 && who.owner) return;
    const lensId = who.owner ? "open" : "shown";
    const passKey = `${kind}:${lensId}`;
    const passes = passesOf(session, who);
    const triedKey = `pass:${passKey}:${personKey(who)}`;
    if (passes.has(passKey) || session.cache.has(triedKey)) return;
    session.cache.set(triedKey, true);
    // Working a whole kind out beforehand only pays when much of it is read more than once.
    const uses = session.uses.get(kind);
    const few = uses?.filter((where) => query().staysFew(kind, where)).length ?? 0;
    // Lists of what is unfinished read little, yet each would ask again who may see it.
    const going = uses !== undefined && uses.length - few < 2;
    if (going && (few < 2 || !query().asksSight(kind))) return;
    // Skip temp-table DDL when a kind has few rows: scanning it directly is cheaper.
    const table = live.names.table(kind);
    const big = yield* sql.unsafe(`SELECT 1 FROM ${table} LIMIT 1 OFFSET 199`);
    if (big.length === 0) return;
    const tempTable = `_avalon_pass_${session.tables.length + 1}`;
    const built = going
      ? query().materialize(kind, [], [], tempTable, true)
      : query().materialize(kind, plan.values, plan.fields, tempTable);
    if (!built) return;
    session.tables.push(tempTable);
    yield* run(built.statement);
    passes.set(going ? `${kind}:${GOING}` : passKey, built.pass);
  });
  const opens = (live: Live, who: Who, kind: string) =>
    isListed(live.c, kind) &&
    (who.owner || who.roles.some((role) => live.c.roles[role]?.[topKind(live.c, kind)]));

  const rowsOf = (kind: string, asked: ReturnType<Query["records"]>, c: C, who: Who) =>
    Effect.map(run(asked), (rows) => rows.map((row) => toRow(c, who, kind, asked, row)));

  const record: SpaceStore["record"] = (org, who, id) =>
    reading(
      org,
      Effect.gen(function* () {
        const live = yield* committed(org);
        const kind = kindOf(id);
        if (!opens(live, who, kind)) return undefined;
        const query = yield* asking(org, live, who);
        const [found] = yield* rowsOf(kind, query().records(kind, { ids: [id] }), live.c, who);
        return found?.row;
      }),
    );

  const called = Effect.fn("SpaceStore.called")(function* (
    org: string,
    live: Live,
    who: Who,
    ids: ReadonlyArray<string>,
  ) {
    const query = yield* asking(org, live, who);
    const home = options.home
      ? yield* onceInSession(`home:${org}`, options.home(org))
      : AVALON_DEFAULT_HOME_CURRENCY;
    const details = options.company
      ? yield* onceInSession(`company:${org}`, options.company(org))
      : undefined;
    return yield* titlesOf(
      {
        c: live.c,
        home,
        locale: localeOf(details?.country),
        people: (some) => provide(peopleNames(org, some)),
        files: (some) => provide(filesNamed(org, some)),
        rows: (kind, some, only) =>
          opens(live, who, kind)
            ? Effect.map(
                rowsOf(kind, query().records(kind, { ids: some }, only), live.c, who),
                (held) => held.map(({ row }) => row),
              )
            : Effect.succeed([]),
      },
      ids,
    );
  });
  const titles: SpaceStore["titles"] = (org, who, ids) =>
    reading(
      org,
      Effect.flatMap(committed(org), (live) => called(org, live, who, ids)),
    );

  const list: SpaceStore["list"] = (org, who, ask: ListAsk, others = []) =>
    reading(
      org,
      Effect.gen(function* () {
        const live = yield* committed(org);
        if (ask.exportVersion !== undefined && ask.exportVersion !== exportVersion(live, ask.kind))
          return undefined;
        if (![who, ...others].every((one) => opens(live, one, ask.kind))) return undefined;
        if (others.length > 0 && (ask.list !== undefined || ask.group !== undefined))
          return undefined;
        const query = yield* asking(org, live, who);
        const session = yield* CurrentReadSession;
        if (
          ask.linked === undefined &&
          ask.search === undefined &&
          (ask.filters === undefined || ask.filters.length === 0)
        )
          yield* preparePass(session, live, who, query, ask.kind);
        const size = Math.min(MOST, Math.max(0, Math.trunc(ask.size ?? PAGE)));
        const { cursor, size: _, exportVersion: pinned, ...same } = ask;
        // An unrelated Space can be published between two pages of a streamed export.
        const asked = fingerprint([same, pinned ?? live.definition]).slice(0, 12);
        const after = cursor === undefined ? undefined : fromCursor(cursor, asked);
        if (pinned !== undefined && cursor !== undefined && after === undefined) return undefined;
        const people = ask.search?.trim() ? yield* provide(everyoneNamed(org)) : [];
        const alike = new Map<string, Statement>();
        for (const one of others) {
          const theirs = (yield* asking(org, live, one))().list(ask, undefined, 1, people);
          if (!theirs) return undefined;
          // Two people it comes out the same for, down to every value, are asked about once.
          const matched = theirs.matched();
          alike.set(
            fingerprint([matched.text, matched.values.map((value) => `${typeof value}:${value}`)]),
            matched,
          );
        }
        const plan = query().list(ask, after, size, people, [...alike.values()]);
        if (!plan) return undefined;
        const [page, sums] = pageAndSums(yield* run(plan.asked));
        const shown = page.slice(0, size);
        const rids = shown.map((row) => row.rid as number);
        const rows =
          rids.length === 0
            ? []
            : yield* rowsOf(ask.kind, query().records(ask.kind, { rids }), live.c, who);
        const found = new Map(rows.map((one) => [one.rid, one.row]));
        for (const one of rids.length === 0 ? [] : others) {
          const asked = (yield* asking(org, live, one))().records(ask.kind, { rids });
          const theirs = new Map(
            (yield* rowsOf(ask.kind, asked, live.c, one)).map(({ rid, row }) => [rid, row]),
          );
          for (const [rid, row] of found) {
            const seen = theirs.get(rid);
            if (seen === undefined) found.delete(rid);
            else found.set(rid, rowTogether([row, seen]));
          }
        }
        const last = shown.at(-1);
        const { group } = plan;
        const answer: ListAnswer = {
          rows: rids.flatMap((rid) => found.get(rid) ?? []),
          ...tallied(sums, plan.total?.ty),
          ...(group === undefined
            ? {}
            : {
                groups: [...Map.groupBy(sums, (row) => row.g)].map(([value, some]) => ({
                  value: fromSql(group, value),
                  ...tallied(some, plan.total?.ty),
                })),
              }),
          ...(page.length > size && last
            ? { next: toCursor({ v: last.s as After["v"], rid: last.rid as number }, asked) }
            : {}),
        };
        return answer;
      }),
    );

  const latest: SpaceStore["newest"] = (org, who, ask) =>
    reading(
      org,
      Effect.gen(function* () {
        const live = yield* committed(org);
        if (!opens(live, who, ask.kind)) return [];
        const query = yield* asking(org, live, who);
        const asked = newestIn(query(), ask);
        if (asked === undefined) return [];
        const rids = (yield* run(asked)).map((row) => row.rid as number);
        if (rids.length === 0) return [];
        const rows = yield* rowsOf(ask.kind, query().records(ask.kind, { rids }), live.c, who);
        const found = new Map(rows.map((one) => [one.rid, one.row]));
        return rids.flatMap((rid) => found.get(rid) ?? []);
      }),
    );

  const figure: SpaceStore["figure"] = (org, who, ask) =>
    reading(
      org,
      Effect.gen(function* () {
        const live = yield* committed(org);
        const asked = live.c.figures[ask.name];
        if (!asked) return undefined;
        const query = yield* asking(org, live, who);
        const session = yield* CurrentReadSession;
        if (ask.from === undefined && ask.before === undefined)
          for (const agg of topAggs(asked.node))
            yield* preparePass(session, live, who, query, agg.kind);
        const period = {
          ...(ask.from === undefined ? {} : { from: ask.from }),
          ...(ask.before === undefined ? {} : { before: ask.before }),
        };
        const whole = query().figure(asked.node, period);
        if (!whole) return undefined;
        const { ty } = asked.node;
        const [answer] = yield* run(whole);
        const splitQuery =
          ask.by === undefined
            ? undefined
            : ask.by === "month"
              ? query().months(asked.node, period)
              : query().byField(asked.node, ask.by, period);
        if (ask.by !== undefined && !splitQuery) return undefined;
        const parts = splitQuery ? yield* run(splitQuery) : undefined;
        return {
          value: fromSql(ty, answer?.v),
          ...(parts
            ? {
                parts: parts
                  .filter((row) => row.m !== null)
                  .map((row) => ({ key: row.m as string, value: fromSql(ty, row.v) })),
              }
            : {}),
        };
      }),
    );

  const history: SpaceStore["history"] = (org, who, id) =>
    reading(
      org,
      Effect.gen(function* () {
        const live = yield* committed(org);
        const kind = kindOf(id);
        if (!opens(live, who, kind)) return undefined;
        const query = yield* asking(org, live, who);
        const [found] = yield* rowsOf(kind, query().records(kind, { ids: [id] }), live.c, who);
        if (!found) return undefined;
        const table = live.catalog.get(kind)!;
        const rows = yield* sql<{
          seq: number;
          at: number;
          by: string;
          via: string;
          op: Change["op"];
          rev: number;
          was: string;
          became: string;
        }>`SELECT seq, at, by_id AS "by", via, op, rev, was, became FROM avalon_engine_changes
          WHERE org_id = ${org} AND rid = ${found.rid} AND ${changeSeenSql(sql, who)} ORDER BY seq`;
        const readable = (text: string) => readLogged(table, who, found.row.cells, text);
        return rows.map(({ was, became, ...change }) => ({
          ...change,
          id,
          was: readable(was),
          became: readable(became),
        }));
      }),
    );

  const announce = (org: string, moved: Moved) =>
    sql.afterCommit(Effect.asVoid(PubSub.publish(told, { org, ...moved })));
  const logged = Effect.fn("SpaceStore.logged")(function* (
    org: string,
    op: "publish" | "pause" | "roles",
    by: string,
    definition: number,
    notes: ReadonlyArray<SpaceNote>,
  ) {
    const at = yield* Clock.currentTimeMillis;
    let seq = 0;
    for (const became of notes.length ? notes.map(asNote) : ["{}"]) {
      const [row] = yield* sql<{ seq: number }>`INSERT INTO avalon_engine_changes
          (org_id, at, by_id, via, op, definition, became)
        VALUES (${org}, ${at}, ${by}, 'app', ${op}, ${definition}, ${became}) RETURNING seq`;
      seq = row!.seq;
    }
    yield* announce(org, { seq, kinds: [], definition: true });
  });

  /** What an answer goes by beside the records: the moment, the company's currency and its details. */
  const around = Effect.fn("SpaceStore.around")(function* (org: string) {
    const now = yield* options.moment(org);
    const home = options.home ? yield* options.home(org) : undefined;
    const company = yield* detailsOf(org);
    return { now, ...(home === undefined ? {} : { home }), ...(company ? { company } : {}) };
  });
  /** What a loader found, as the engine reads it. */
  const loadedState = Effect.fn("SpaceStore.loadedState")(function* (
    org: string,
    c: C,
    loader: Loader,
  ) {
    const goesBy = yield* around(org);
    const counters = yield* sql<{ name: string; n: number }>`SELECT name, n
      FROM avalon_engine_counters WHERE org_id = ${org}`;
    const state: State = {
      ...empty(c, goesBy.now.slice(0, 10)),
      ...goesBy,
      n: Object.fromEntries(counters.map((one) => [one.name, one.n])),
    };
    for (const { rec } of [...loader.recs.values()].toSorted((a, b) => a.rid - b.rid))
      state.by[rec.kind]?.push(rec);
    return state;
  });
  /**
   * Whether this person can see that this very field of this record holds this, or held it until
   * someone took it off, and who that was. Their own history of the record says no more.
   */
  const seenThere = Effect.fn("SpaceStore.seenThere")(function* (
    live: Live,
    { loader, state }: { readonly loader: Loader; readonly state: State },
    who: Who,
    one: { record: string; kind: string; field: string; id: string },
  ) {
    const had = loader.recs.get(one.record);
    if (had === undefined || fieldFor(eyes(live.c, state, who), had.rec, one.field) === undefined)
      return undefined;
    if ([had.rec.f[one.field]].flat().includes(one.id)) return { offBy: undefined };
    const at = `$."${live.catalog.get(one.kind)!.live.get(one.field)!.field}"`;
    const [last] = yield* sql<{ offBy: string }>`SELECT c.by_id AS "offBy"
      FROM avalon_engine_changes c, json_each(c.was, ${at}) held
      WHERE c.rid = ${had.rid} AND held.value = ${one.id} ORDER BY c.seq DESC LIMIT 1`;
    return last;
  });
  type Read = Parameters<typeof seenThere>[1];
  /**
   * The first file these commands put on a record that the asker can't open. One they took off
   * themselves may go back, so undo works, and one somebody else took off stays off.
   */
  const shutFile = Effect.fn("SpaceStore.shutFile")(function* (
    org: string,
    live: Live,
    read: Read,
    who: Who,
    commands: ReadonlyArray<Cmd>,
    made: ReadonlySet<string> | undefined,
  ) {
    if (options.filesOpen === undefined) return undefined;
    const put = filesIn(live.c, commands).filter((one) => !made?.has(one.file));
    if (put.length === 0) return undefined;
    const files = put.map((one) => one.file);
    const open = yield* options.filesOpen(org, who, files);
    for (const one of put) {
      if (open.has(one.file)) continue;
      const there = yield* seenThere(live, read, who, { ...one, id: one.file });
      if (there === undefined || (there.offBy ?? who.id) !== who.id) return one;
    }
    return undefined;
  });
  /**
   * The first one named by these commands who isn't in the company. Someone who left may go back
   * where they were, so undo works.
   */
  const stranger = Effect.fn("SpaceStore.stranger")(function* (
    org: string,
    live: Live,
    read: Read,
    who: Who,
    commands: ReadonlyArray<Cmd>,
  ) {
    if (options.peopleHere === undefined) return undefined;
    const named = peopleIn(live.c, commands);
    if (named.length === 0) return undefined;
    const here = yield* options.peopleHere(org, [...new Set(named.map((one) => one.id))]);
    for (const one of named)
      if (!here.has(one.id) && (yield* seenThere(live, read, who, one)) === undefined) return one;
    return undefined;
  });
  /** The one way records are written: saved, logged and told to whoever is looking. */
  const write = Effect.fn("SpaceStore.write")(function* (
    org: string,
    live: Live,
    loader: Loader,
    before: State,
    after: { readonly state: State; readonly wrote: ReadonlyArray<Rec> },
    who: Who,
    {
      via,
      outside,
      numbered,
    }: {
      readonly via: string;
      readonly outside?: string | undefined;
      /** Those added with a number they already had. */
      readonly numbered?: ReadonlySet<string>;
    },
  ) {
    const at = yield* Clock.currentTimeMillis;
    for (const [name, n] of Object.entries(after.state.n))
      if (n !== before.n[name])
        yield* sql`INSERT INTO avalon_engine_counters (org_id, name, n) VALUES (${org}, ${name}, ${n})
          ON CONFLICT (org_id, name) DO UPDATE SET n = excluded.n`;
    for (const code of new Set(after.wrote.map((rec) => rec.cur)))
      yield* sql`INSERT INTO avalon_engine_currencies (org_id, code) VALUES (${org}, ${code})
        ON CONFLICT DO NOTHING`;
    const { c, catalog, definition } = live;
    const key = throughKey(who.id);
    const [beforeOpen, afterOpen] = [seer(c, before, key), seer(c, after.state, key)];
    const ownerOnly = new Set(
      after.wrote.flatMap((rec) => {
        const was = loader.recs.get(rec.id)?.rec;
        return (was && beforeOpen && !beforeOpen(was)) || (afterOpen && !afterOpen(rec))
          ? [rec.id]
          : [];
      }),
    );
    const wrote = yield* provide(
      saveRecords(
        {
          org,
          c,
          catalog,
          definition,
          by: who.by ?? who.id,
          via,
          numbered,
          ownerOnly,
          at,
          rids: new Map([...loader.recs].map(([id, one]) => [id, one.rid])),
        },
        after.wrote.map((rec) => {
          const was = loader.recs.get(rec.id)?.rec;
          return { was, now: inOrder(was, rec) };
        }),
      ),
    );
    const seq = wrote.at(-1)?.seq ?? 0;
    const orgId = AvalonOrgId.make(org);
    yield* provide(sealWords({ orgId, via, outside, c, catalog, read: loader.recs, wrote }));
    const kinds = [...new Set(after.wrote.map((one) => one.kind))];
    yield* announce(org, { seq, kinds, definition: false });
    return { seq, at };
  });

  /** The decimals a field keeps, or none when they may not know there is one. */
  const placesKept = ({ c, catalog }: Live, who: Who, kind: string, name: string) =>
    knows(c, who, kind) && canHave(c, who, kind, name)
      ? (catalog.get(kind)?.live.get(name)?.places ?? 0)
      : 0;
  /** What some commands come to, with every record they touch read first. Saves nothing. */
  const deciding = Effect.fn("SpaceStore.deciding")(function* (
    org: string,
    live: Live,
    who: Who,
    commands: ReadonlyArray<Cmd>,
    numbers?: Numbers,
    shown?: Shown,
  ) {
    const { c, catalog, paused } = live;
    const asKind = new Map<string, string>();
    for (const [step, cmd] of commands.entries()) {
      const kind =
        cmd.do === "add"
          ? cmd.kind
          : cmd.id.startsWith("$")
            ? (asKind.get(cmd.id) ?? "")
            : kindOf(cmd.id);
      if (cmd.do === "add" && cmd.as !== undefined) asKind.set(`$${cmd.as}`, cmd.kind);
      // One they don't know of is left for `decide`, which answers as if it weren't there.
      if (kind !== "" && !knows(c, who, kind)) continue;
      if (paused.has(c.kinds[kind]?.space ?? ""))
        return { no: "This Space is paused.", rule: "paused", step } satisfies Outcome;
      for (const [name, value] of Object.entries(("with" in cmd && cmd.with) || {}))
        if (tooLarge(value, placesKept(live, who, kind, name)))
          return {
            no: "This is too large.",
            rule: "type",
            step,
            field: name,
          } satisfies Outcome;
    }

    // Each part of a request of thousands takes its own turn, and the rest of the server goes between.
    yield* Effect.yieldNow;
    const loader = new Loader(sql, org, c, catalog, who);
    yield* Effect.gen(() => loader.load(commands, numbers));
    if (shown !== undefined) yield* Effect.gen(() => loader.shown(shown, commands));
    yield* Effect.yieldNow;
    const state = yield* loadedState(org, c, loader);

    const decided = yield* inTurns(decideInTurns(c, state, who, commands, numbers));
    if ("ask" in decided) return decided satisfies Outcome;
    let taken: Refusal | undefined;
    if ("no" in decided) {
      const { at: _, besides, ...no } = decided;
      if (besides === undefined) return no satisfies Outcome;
      taken = no;
    }
    const answer = "no" in decided ? decided.besides! : decided;
    for (const now of answer.wrote)
      for (const column of catalog.get(now.kind)?.live.values() ?? [])
        if (tooLarge(now.f[column.name], column.places))
          return {
            no: "This is too large.",
            rule: "type",
            step: 0,
            field: column.name,
          } satisfies Outcome;
    const kept = fedRefusal(c, who, (id) => loader.recs.get(id)?.rec, answer.wrote, commands);
    if (kept) return kept satisfies Outcome;
    return { loader, state, answer, taken };
  });
  type Decided = Effect.Success<ReturnType<typeof deciding>>;
  /** What a decision rests on, in one word: every change ever made, the definition and what is around it. */
  const restsOn = Effect.fn("SpaceStore.restsOn")(function* (org: string, live: Live) {
    const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
      FROM avalon_engine_changes WHERE org_id = ${org}`;
    return fingerprint([last!.seq, live.definition, live.ours, yield* around(org)]);
  });
  const ahead: SpaceStore["ahead"] = (org, who, commands, numbers) =>
    readInTurn(
      sql,
      org,
      Effect.gen(function* () {
        const live = yield* liveOf(org);
        const on = yield* restsOn(org, live);
        const decided = yield* deciding(org, live, who, commands, numbers);
        return { on, who, commands, numbers, decided };
      }),
      true,
    );
  /**
   * What is left, inside the transaction that writes, of the rights somebody asked with: a role can go
   * while a long import is worked out. Never more than they asked with. Undefined once they left.
   */
  const stillMay = Effect.fn("SpaceStore.stillMay")(function* (org: string, who: Who, c: C) {
    const now = yield* options.personNow?.(org, who.by ?? who.id) ?? Effect.undefined;
    if (now === undefined) return who;
    if (!now.here) return undefined;
    if (now.owner) return who;
    if (who.by !== undefined) return undefined;
    const held = yield* provide(rolesOf(org, who.id, c));
    if (who.owner) return { id: who.id, owner: false, roles: held };
    const roles = who.roles.filter((role) => held.includes(role));
    return roles.length === who.roles.length ? who : { ...who, roles };
  });
  /** Whether this is an owner now, or the app itself: only they change what a Space is. */
  const stillOwner = (org: string, id: string) =>
    Effect.map(
      options.personNow?.(org, id) ?? Effect.undefined,
      (now) => now === undefined || (now.here && now.owner),
    );
  // `withTransaction` takes the write lock before anything is read, so nothing moves underneath.
  const act: SpaceStore["act"] = (org, asker, ask) =>
    // A try saves nothing, so it keeps nobody else from writing.
    (ask.dry ? NodeSqliteClient.readOnly : Function.identity)(
      sql.withTransaction(
        Effect.gen(function* () {
          const now = yield* liveOf(org);
          const live = ask.feeding ? { ...now, c: asFed(now.c) } : now;
          const who = ask.dry ? asker : yield* stillMay(org, asker, live.c);
          if (who === undefined) return { no: GONE, rule: "role", step: 0 } satisfies Outcome;
          const asked = fingerprint([
            who.id,
            ask.sent ?? ask.commands,
            ...(ask.numbers ? [ask.numbers] : []),
          ]);
          const key = requestKey(who.id, ask.via, ask.requestId);
          const [before] = ask.dry
            ? []
            : yield* sql<{ asked: string; seq: number; wrote: string }>`SELECT asked, seq, wrote
              FROM avalon_engine_requests WHERE org_id = ${org} AND request_id = ${key}`;
          if (before?.asked === asked)
            return {
              ok: true,
              seq: before.seq,
              wrote: writtenIn(before.wrote),
              repeat: true,
            } satisfies Outcome;
          if (before)
            return {
              no: "This was already sent with something else in it. Send it again as a new request.",
              rule: "request",
              step: 0,
            } satisfies Outcome;

          const stands =
            ask.ahead !== undefined &&
            ask.ahead.who === who &&
            ask.ahead.commands === ask.commands &&
            ask.ahead.numbers === ask.numbers &&
            ask.ahead.on === (yield* restsOn(org, live));
          const decided = stands
            ? (ask.ahead!.decided as Decided)
            : yield* deciding(org, live, who, ask.commands, ask.numbers, ask.shown);
          if (!("answer" in decided)) return decided;
          const { loader, state, answer } = decided;
          const shut = yield* shutFile(org, live, decided, who, ask.commands, ask.newFiles);
          if (shut)
            return {
              no: "You can't open this file.",
              rule: "file",
              step: shut.step,
              field: shut.field,
            } satisfies Outcome;
          const unknown = yield* stranger(org, live, decided, who, ask.commands);
          if (unknown)
            return {
              no: "This person isn't in the company.",
              rule: "person",
              step: unknown.step,
              field: unknown.field,
            } satisfies Outcome;
          const named = new Map(Object.entries(answer.names).map(([as, id]) => [id, as]));
          // That its next one was made is kept on a record, and changed nothing somebody would ask about.
          const changed = answer.wrote.filter(
            (rec) => loader.recs.get(rec.id)?.rec.rev !== rec.rev,
          );
          const unseen = unseenOf(live.c, who, ask.commands, state, answer.state, changed);
          const wrote = changed.map((rec): Written => {
            const as = named.get(rec.id);
            return {
              id: rec.id,
              kind: rec.kind,
              rev: rec.rev,
              ...(as === undefined ? {} : { as }),
              ...(unseen.has(rec.id) ? { unseen: true } : {}),
            };
          });
          if (ask.dry) {
            const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
            FROM avalon_engine_changes WHERE org_id = ${org}`;
            const would = wouldSave(live.c, answer.state, who, changed, ask.shown);
            const next =
              ask.shown === undefined
                ? {}
                : {
                    next: numbersNext(
                      live.c,
                      answer.state,
                      who,
                      new Set(changed.map((r) => r.kind)),
                    ),
                  };
            return {
              ok: true,
              seq: last!.seq,
              wrote,
              repeat: false,
              would,
              ...next,
            } satisfies Outcome;
          }
          if (decided.taken) return decided.taken;

          const numbered = new Set(
            Object.keys(ask.numbers ?? {}).flatMap((as) => answer.names[as] ?? []),
          );
          const { seq, at } = yield* write(org, live, loader, state, answer, who, {
            ...ask,
            numbered,
          });
          yield* sql`INSERT INTO avalon_engine_requests (org_id, request_id, asked, seq, wrote, at)
          VALUES (${org}, ${key}, ${asked}, ${seq}, ${asJson(wrote)}, ${at})`;
          return { ok: true, seq, wrote, repeat: false } satisfies Outcome;
        }),
      ),
    );

  /**
   * The definition as the service a kind comes from meets it: what it fills is its own, and two rows
   * there are two records here however alike they are.
   */
  const fedOf = new WeakMap<C, C>();
  const asFed = (c: C): C => {
    const had = fedOf.get(c);
    if (had !== undefined) return had;
    const plain = unfed(c);
    const kinds = Object.fromEntries(
      Object.entries(plain.kinds).map(([name, kind]) => [name, { ...kind, same: undefined }]),
    );
    const made = { ...plain, kinds };
    fedOf.set(c, made);
    return made;
  };

  const tooLargeIn = (live: Live, who: Who, unit: ReadonlyArray<Cmd>): Refusal | undefined => {
    for (const [step, cmd] of unit.entries())
      for (const [field, value] of Object.entries(("with" in cmd && cmd.with) || {})) {
        const kind = cmd.do === "add" ? cmd.kind : kindOf(cmd.id);
        if (tooLarge(value, placesKept(live, who, kind, field)))
          return { no: "This is too large.", rule: "type", step, field };
      }
    return undefined;
  };
  const sift: SpaceStore["sift"] = (org, who, { units, reader, feeding }) =>
    readInTurn(
      sql,
      org,
      Effect.gen(function* () {
        const now = yield* liveOf(org);
        const live = feeding ? { ...now, c: asFed(now.c) } : now;
        const stateFor = Effect.fnUntraced(function* (viewer: Who, some: ReadonlyArray<Cmd>) {
          const loader = new Loader(sql, org, live.c, live.catalog, viewer);
          yield* Effect.gen(() => loader.load(some));
          return yield* loadedState(org, live.c, loader);
        });
        const state = yield* stateFor(who, units.flat());
        const sifted = yield* inTurns(
          siftFor(
            live.c,
            state,
            who,
            units,
            (unit) => unitRefusal(live.c, who, unit) ?? tooLargeIn(live, who, unit),
          ),
        );
        if (reader === undefined || reader.owner) return { ...sifted.outcome, unseen: 0 };
        const going = sifted.outcome.goes.flatMap((at) => units[at]!);
        const theirs = yield* stateFor(reader, going);
        return { ...sifted.outcome, unseen: yield* inTurns(sifted.unseenBy(theirs, reader)) };
      }),
      true,
    );

  const adds: SpaceStore["adds"] = Effect.fn("SpaceStore.adds")(function* (org, who, id) {
    const live = yield* liveOf(org);
    if (eachSteps(live.c.kinds[kindOf(id)]).length === 0) return new Map();
    const loader = new Loader(sql, org, live.c, live.catalog, who);
    yield* Effect.gen(() => loader.adds(id));
    return addsNow(live.c, yield* loadedState(org, live.c, loader), who, id);
  });

  /** Records leaving or coming back just as they were, those that can. */
  const returning = (
    put: typeof takenBack,
    org: string,
    asker: Who,
    ask: Parameters<SpaceStore["takeBack"]>[2],
  ) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const live = yield* liveOf(org);
        const who = ask.dry ? asker : yield* stillMay(org, asker, live.c);
        if (who === undefined) return { no: GONE };
        const ids = ask.records.map((one) => one.id);
        const kept = ask.feeding
          ? undefined
          : ids.map((id) => keptThere(live.c, kindOfId(id))).find((no) => no !== undefined);
        if (kept !== undefined) return { no: kept };
        for (const kind of new Set(ids.map(kindOfId))) {
          if (!isListed(live.c, kind)) {
            const why = who.owner && archivedKind(yield* keptSpaces(org), kind);
            return { no: why || "You can't open this." };
          }
          if (knows(live.c, who, kind) && live.paused.has(live.c.kinds[kind]!.space))
            return { no: "This Space is paused." };
        }
        const loader = new Loader(sql, org, live.c, live.catalog, who);
        const linking = yield* provide(linkingTo(org, live.catalog, ids));
        yield* Effect.gen(() => loader.ensure([...ids, ...linking]));
        // What goes takes all it is made of along, however many levels down.
        if (ask.feeding)
          for (let level = linking; level.size > 0;) {
            const parts = [...level].filter((id) => live.c.kinds[kindOfId(id)]?.part);
            const below = yield* provide(linkingTo(org, live.catalog, parts));
            level = new Set([...below].filter((id) => !loader.recs.has(id)));
            yield* Effect.gen(() => loader.ensure(level));
          }
        yield* Effect.gen(() => loader.load(ids.map((id) => ({ do: "reverse", id }))));
        // One that comes back may find its number taken.
        const gone = ids.flatMap((id) => {
          const rec = loader.recs.get(id)?.rec;
          return rec?.undone ? [rec] : [];
        });
        for (const [kind, recs] of Map.groupBy(gone, (rec) => rec.kind))
          for (const { name } of numberFields(live.c.kinds[kind]!))
            yield* Effect.gen(() =>
              loader.numbered(
                kind,
                name,
                recs.flatMap((rec) => (typeof rec.f[name] === "string" ? [rec.f[name]] : [])),
              ),
            );
        const state = yield* loadedState(org, live.c, loader);
        const records = ask.feeding
          ? ids.map((id) => ({ id, rev: loader.recs.get(id)?.rec.rev ?? 0 }))
          : ask.records;
        const answer = put(live.c, state, who, records);
        if (answer.wrote.length > 0 && ask.dry !== true)
          yield* write(org, live, loader, state, answer, who, ask);
        return {
          gone: answer.wrote.map((rec) => rec.id),
          stayed: answer.stayed,
          hidden: answer.hidden,
        };
      }),
    );

  const takeBack: SpaceStore["takeBack"] = (org, who, ask) =>
    returning(ask.feeding ? leave : takenBack, org, who, ask);
  const putBack: SpaceStore["putBack"] = (org, who, ask) =>
    returning(ask.feeding ? comeBack : broughtBack, org, who, ask);

  const keepPrint: SpaceStore["keepPrint"] = (org, asker, { via, ...ask }) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const live = yield* liveOf(org);
        const who = yield* stillMay(org, asker, live.c);
        if (who === undefined) return false;
        if (live.paused.has(live.c.kinds[kindOf(ask.id)]?.space ?? "")) return false;
        const loader = new Loader(sql, org, live.c, live.catalog, who);
        yield* Effect.gen(() =>
          loader.load([{ do: "edit", id: ask.id, with: { [ask.field]: ask.file } }]),
        );
        const state = yield* loadedState(org, live.c, loader);
        const answer = withPrint(live.c, state, who, ask);
        if (answer === undefined) return false;
        if (answer.wrote.length > 0) yield* write(org, live, loader, state, answer, who, { via });
        return true;
      }),
    );

  const round = Effect.fn("SpaceStore.round")(function* (
    org: string,
    who: Who,
    { via, id, since }: { readonly via: string; readonly id: string; readonly since: string },
  ) {
    const live = yield* liveOf(org);
    if (live.paused.has(live.c.kinds[kindOf(id)]?.space ?? "")) return [];
    const loader = new Loader(sql, org, live.c, live.catalog, who);
    yield* Effect.gen(() => loader.round(id));
    const state = yield* loadedState(org, live.c, loader);
    const answer = decide(live.c, state, who, [], undefined, { id, since });
    if (!("ok" in answer)) return { id, rule: "no" in answer ? answer.rule : "same" };
    if (!answer.wrote.length) return [];
    yield* write(org, live, loader, state, answer, who, { via });
    return answer.wrote.flatMap((rec) =>
      loader.recs.get(rec.id)?.rec.rev === rec.rev ? [] : [rec.id],
    );
  });
  const rounds: SpaceStore["rounds"] = Effect.fn("SpaceStore.rounds")(function* (
    org,
    who,
    { ids, ...ask },
  ) {
    const saved: string[] = [];
    let refused;
    for (const id of ids) {
      const result = yield* sql.withTransaction(round(org, who, { ...ask, id }));
      if (Array.isArray(result)) saved.push(...result);
      else refused ??= result;
    }
    // Report after the batch so one bad schedule can't starve the rest or cache a failed sweep as done.
    if (refused) return yield* new RepeatRefused({ ...refused, saved });
    return saved;
  });

  const bumped = Effect.fn("SpaceStore.bumped")(function* (org: string) {
    const [row] = yield* sql<{ definition: number }>`INSERT INTO avalon_engine_companies
        (org_id, definition) VALUES (${org}, 1)
      ON CONFLICT (org_id) DO UPDATE SET definition = definition + 1 RETURNING definition`;
    return row!.definition;
  });

  /** Every count, and where it stands once past the numbers there already are. */
  const counted = Effect.fn("SpaceStore.counted")(function* (org: string, c: C, today: string) {
    const catalog = yield* provide(readCatalog(org));
    const counters = yield* sql<{ name: string; n: number }>`SELECT name, n
      FROM avalon_engine_counters WHERE org_id = ${org}`;
    const had = Object.fromEntries(counters.map((one) => [one.name, one.n]));
    let now: Record<string, number> = had;
    for (const kind of Object.values(c.kinds))
      for (const field of numberFields(kind)) {
        const table = catalog.get(kind.name);
        const held = table?.live.get(field.name)?.field;
        if (table === undefined || held === undefined) continue;
        const at = columnOf(held);
        const rows = yield* sql.unsafe<{ text: string }>(
          `SELECT ${at} AS text FROM ${tableOf(table.kind)} WHERE ${at} IS NOT NULL`,
        );
        const own = { kind: kind.name, field: field.name, pattern: patternOf(field.d) };
        now = countedPast(
          now,
          rows.map(({ text }) => ({ ...own, text })),
          today,
        );
      }
    return { had, now };
  });
  /**
   * Moves every count past the numbers there already are. A record can have come with one that only a
   * new pattern would write, and a field that was typed can become one the app counts.
   */
  const countOn = Effect.fn("SpaceStore.countOn")(function* (org: string, c: C, today: string) {
    const { had, now } = yield* counted(org, c, today);
    for (const [name, n] of Object.entries(now))
      if (n !== had[name])
        yield* sql`INSERT INTO avalon_engine_counters (org_id, name, n) VALUES (${org}, ${name}, ${n})
          ON CONFLICT (org_id, name) DO UPDATE SET n = excluded.n`;
  });

  /** Every Space ever published, at its newest version. */
  const newest = (org: string) => sql<Source & { live: number }>`SELECT v.space, v.version, v.body,
      s.space IS NOT NULL AS live
    FROM avalon_engine_versions v LEFT JOIN avalon_engine_spaces s
      ON s.org_id = v.org_id AND s.space = v.space
    WHERE v.org_id = ${org} AND v.version = (SELECT MAX(version) FROM avalon_engine_versions
      WHERE org_id = v.org_id AND space = v.space) ORDER BY v.space`;
  const everything = Effect.fn("SpaceStore.everything")(function* (
    org: string,
    c: C,
    catalog: Catalog,
    moved: { readonly wrote: ReadonlyArray<Rec>; readonly catalog: Catalog },
    kinds: ReadonlySet<string>,
  ) {
    const loader = new Loader(sql, org, c, catalog, ANYONE);
    yield* Effect.gen(() => loader.whole(kinds));
    const moment = yield* options.moment(org);
    const company = yield* detailsOf(org);
    const state: State = {
      ...empty(c, moment.slice(0, 10)),
      now: moment,
      ...(options.home ? { home: yield* options.home(org) } : {}),
      ...(company ? { company } : {}),
    };
    const all = new Map([...loader.recs].map(([id, { rec }]) => [id, rec]));
    for (const rec of moved.wrote) {
      if (c.kinds[rec.kind] === undefined || !kinds.has(rec.kind)) continue;
      const own = catalog.get(rec.kind)?.live;
      const were = moved.catalog.get(rec.kind)?.live;
      const f = { ...all.get(rec.id)?.f };
      for (const [name, value] of Object.entries(rec.f))
        if (own?.get(name)?.field === were?.get(name)?.field) f[name] = value;
      all.set(rec.id, { ...rec, f });
    }
    for (const rec of all.values()) {
      const [first] = c.kinds[rec.kind]!.stages;
      state.by[rec.kind]!.push(rec.stage === "" && first ? { ...rec, stage: first } : rec);
    }
    return state;
  });
  // Credit notes issued before the starter stored tax allocations used independent rounding.
  // Read those values under the old definition, before the new residual formulas take over.
  const creditSnapshots = Effect.fn("SpaceStore.creditSnapshots")(function* (
    org: string,
    live: Live,
    c: C,
  ) {
    const snapshots = new Map<string, Record<string, number>>();
    const old = live.c.kinds.credit_notes;
    const next = c.kinds.credit_notes;
    const fields: Record<string, string> = {
      tax: "issued_tax",
      second_tax: "issued_second",
      half_tax: "issued_half",
    };
    if (
      old?.space !== "invoices" ||
      next?.space !== "invoices" ||
      !Object.entries(fields).every(
        ([name, field]) =>
          old.values[name]?.node.ty.t === "money" &&
          !old.fields[field] &&
          next.fields[field]?.ty.t === "money" &&
          next.fields[field]?.d.auto &&
          next.d.moves?.issue?.sets?.[field] === name,
      )
    )
      return snapshots;
    const table = tableOf(live.catalog.get("credit_notes")!.kind);
    const rows = yield* sql.unsafe<{ rid: number }>(
      `SELECT rid FROM ${table} WHERE gone_at IS NULL AND stage IN ('issued','void')`,
    );
    if (!rows.length) return snapshots;
    const query = yield* asking(org, live, ANYONE);
    const asked = query().records(
      "credit_notes",
      { rids: rows.map((row) => row.rid) },
      Object.keys(fields),
    );
    for (const row of yield* run(asked)) {
      const values: Record<string, number> = {};
      for (const { name, ty, at } of asked.columns) {
        const amount = fromSql(ty, row[`c${at}`]);
        if (typeof amount === "number") values[fields[name]!] = amount;
      }
      if (Object.keys(values).length === Object.keys(fields).length)
        snapshots.set(String(row.id), values);
    }
    if (snapshots.size !== rows.length)
      return yield* new Undone({
        misfits: [
          {
            place: "credit_notes",
            say: "An existing credit note's tax could not be read. Check it before updating Invoices.",
          },
        ],
      });
    return snapshots;
  });
  /** Saves it, with its own line in the history, once the tables fit. */
  const bringOver = Effect.fn("SpaceStore.bringOver")(function* (
    org: string,
    c: C,
    catalog: Catalog,
    { definition, by }: { readonly definition: number; readonly by: string },
    going: Going,
    moment: string,
    snapshots: ReadonlyMap<string, Record<string, number>>,
  ) {
    const loader = new Loader(sql, org, c, catalog, ANYONE);
    yield* Effect.gen(() => loader.ensure([...going.written.keys(), ...snapshots.keys()]));
    const some = [...loader.recs.values()].flatMap(({ rec }) => {
      const carried = broughtOver(c, catalog, going, rec, moment);
      const tax = snapshots.get(rec.id);
      const now = tax ? { ...carried, f: { ...carried.f, ...tax } } : carried;
      return now === rec ? [] : [{ was: rec, now: { ...now, rev: rec.rev + 1 } }];
    });
    if (some.length === 0) return;
    const linked = some.flatMap(({ now }) =>
      Object.values(c.kinds[now.kind]!.fields).flatMap(({ name, ty }) =>
        ty.t === "link" || ty.t === "links" ? [now.f[name] ?? []].flat().map(String) : [],
      ),
    );
    yield* Effect.gen(() => loader.ensure(linked));
    const posted = [...new Set(some.map(({ now }) => now.kind))].filter(
      (kind) => c.kinds[kind]!.d.posted,
    );
    const rids = new Map([...loader.recs].map(([id, one]) => [id, one.rid]));
    const at = yield* Clock.currentTimeMillis;
    const about = { org, c, catalog, definition, by, via: CARRIED, at, rids };
    const wrote = yield* provide(
      unposted(
        posted.map((kind) => catalog.get(kind)!),
        saveRecords(about, some),
      ),
    );
    const orgId = AvalonOrgId.make(org);
    yield* provide(sealWords({ orgId, via: CARRIED, c, catalog, read: loader.recs, wrote }));
  });
  /**
   * Which records this version would leave wrong, once those that move are as they would be by then. Only
   * reads: the tables are looked at through a definition they don't fit yet.
   */
  const unfit = Effect.fn("SpaceStore.unfit")(function* (
    org: string,
    live: Live,
    sources: ReadonlyArray<Source>,
    c: C,
    going: Going,
    back: ReadonlyArray<GoingBack> = [],
    wrote: ReadonlyArray<Rec> = [],
  ) {
    const moved = { wrote, catalog: live.catalog };
    // An archived Space's records were last kept under its newest version, which isn't live.
    const away = (yield* newest(org)).filter(
      (one) => one.live === 0 && sources.some((source) => source.space === one.space),
    );
    const before = away.length ? compileSources([...live.sources, ...away], true) : undefined;
    const wasC = before?.problems.length === 0 ? before.c : live.c;
    const { through, unread, isBack } = going;
    const isMoved = (kind: string, name: string) => {
      if (!isBack(kind, name)) return false;
      const now = live.catalog.get(kind)?.live.get(name);
      const then = going.had.get(kind)?.get(name);
      return now !== undefined && then !== undefined && now.field !== then;
    };
    const apart = new Set([
      ...[...going.had].flatMap(([kind, names]) =>
        [...names.keys()].some((name) => isMoved(kind, name)) ? [kind] : [],
      ),
      ...[...going.written.keys()].map(kindOf),
    ]);
    const hides = back.find((one) => one.atOnce)?.version;
    const asked = rulesToAsk(live.c, c, apart);
    const kinds = new Set([...kindsAtRisk(wasC, c, hides), ...asked.kinds, ...apart]);
    if (kinds.size === 0 && unread.length + going.unknown.length === 0) return [];
    const was = { c: wasC, state: yield* everything(org, wasC, live.catalog, moved, kinds) };
    const liveBefore = away.length
      ? { c: live.c, state: yield* everything(org, live.c, live.catalog, moved, kinds) }
      : was;
    const records = Object.values(was.state.by).flat();
    const here = records.filter((rec) => !rec.undone);
    const over = new Map(
      here.map((rec) => [rec.id, writtenElsewhere(c, through, going, rec)] as const),
    );
    const isOver = (id: string, name: string) =>
      over.get(id)?.some((one) => one.name === name) === true;
    // Forward, a detail of that name is a new one. Going back it is the same one, and people filled it in.
    const unreadNow = [
      ...unread.flatMap((one) =>
        isBack(one.kind, one.field)
          ? [{ ...one, rows: one.rows.filter(({ id }) => !isOver(id, one.field)) }]
          : [],
      ),
      ...here.flatMap(({ id, kind }) =>
        over.get(id)!.flatMap(({ name, column, value, read }): ReadonlyArray<LeftUnread> => {
          if (read !== undefined) return [];
          const isLive = live.catalog.get(kind)?.live.get(name)?.field === column.field;
          return [{ kind, field: name, type: column.type, live: isLive, rows: [{ id, value }] }];
        }),
      ),
    ];
    const lost = [
      ...lostPlaces(was.c, c, here, {
        hides,
        isUnmoved: ({ id, kind, stage }) =>
          isBack(kind, STAGE) && (!going.stepped.has(id) || stage === was.c.kinds[kind]?.stages[0]),
        isWrittenSince: ({ id, kind }, name) => {
          const one = going.written.get(id)?.get(name);
          return !isBack(kind, name) || (one !== undefined && one.isBefore !== true);
        },
        isApart: (rec, name) =>
          name === STAGE
            ? stageBefore(c, going, rec) !== undefined
            : isMoved(rec.kind, name) || (isBack(rec.kind, name) && isOver(rec.id, name)),
      }),
      ...outgrown(was.c, c, records, isMoved),
      ...leftUnread(c, unreadNow, back),
      ...going.unknown.map((one) => untold(c, one, back)),
    ];
    // Only an owner publishes, so every record has its name here.
    const named = Effect.fnUntraced(function* (
      found: ReadonlyArray<Unfit>,
      held: ReadonlyArray<Rec>,
    ) {
      if (found.length === 0) return [];
      const ids = found.flatMap((one) => one.ids);
      const names = new Map(yield* called(org, live, { id: "", owner: true, roles: [] }, ids));
      // An archived Space's records are in no live one, so only its own versions name them.
      for (const { id, kind, f } of held) {
        const title = ownTitle((was.c.kinds[kind] ?? c.kinds[kind])!, f);
        if (!names.has(id) && title !== "") names.set(id, title);
      }
      return found.map(({ place, say }): Misfit => ({ place, say: say(names) }));
    });
    if (lost.length > 0) return yield* named(lost, records);
    const then = yield* everything(org, c, through, moved, kinds);
    const now = {
      c,
      state: {
        ...then,
        by: Object.fromEntries(
          Object.entries(then.by).map(([kind, all]) => [
            kind,
            all.map((rec) => broughtOver(c, through, going, rec, then.now ?? then.today)),
          ]),
        ),
      },
    };
    const held = Object.values(now.state.by).flat();
    const that = versionCalled(back.length === 1 ? back[0]!.version : undefined);
    const strays = [...strayPlaces(was.c, c, held, that), ...strayValues(was.c, c, held, that)];
    return yield* named(
      strays.length > 0 ? strays : brokenRules(liveBefore, now, asked.rules, apart, that),
      held,
    );
  });
  /** Why a record that has to change with a new version can't. */
  const stuck = Effect.fn("SpaceStore.stuck")(function* (
    org: string,
    live: Live,
    commands: ReadonlyArray<Cmd>,
    outcome: Exclude<Outcome, { readonly ok: true }>,
  ) {
    const cmd = commands[outcome.step]!;
    const id = cmd.do === "add" ? cmd.kind : cmd.id;
    const loader = new Loader(sql, org, live.c, live.catalog, ANYONE);
    yield* Effect.gen(() => loader.ensure([id]));
    const kind = live.c.kinds[kindOf(id)];
    const name = kind && ownTitle(kind, loader.recs.get(id)?.rec.f ?? {});
    const why = "no" in outcome ? outcome.no : "It looks the same as another one.";
    return {
      place: `kinds.${kindOf(id)}`,
      say: `“${name || id}” can't be changed with it. ${why}`,
    } satisfies Misfit;
  });
  /** Changes the records a new version needs changed, inside the caller's transaction. */
  const settled = Effect.fn("SpaceStore.settled")(function* (
    org: string,
    live: Live,
    { who, via, commands }: Moving,
  ) {
    const outcome = yield* act(org, who, {
      requestId: `moving:${live.definition}`,
      via,
      commands,
    });
    if ("ok" in outcome) return;
    return yield* new Undone({ misfits: [yield* stuck(org, live, commands, outcome)] });
  });
  const numberUnder: SpaceStore["numberUnder"] = Effect.fn("SpaceStore.numberUnder")(
    function* (org, c, kind, field) {
      const today = (yield* options.moment(org)).slice(0, 10);
      const company = yield* detailsOf(org);
      const { now } = yield* counted(org, c, today);
      const state = { ...empty(c, today), n: now, ...(company ? { company } : {}) };
      const held = c.kinds[kind]!;
      return nextNumber(held, held.fields[field]!, state).text;
    },
  );
  /** What stands in the way of some sources, and what each record would hold by then. */
  const fitting = Effect.fn("SpaceStore.fitting")(function* (
    org: string,
    sources: ReadonlyArray<Source>,
    moving?: Moving,
    back?: ReadonlyArray<GoingBack>,
  ) {
    const live = yield* committed(org);
    const { c } = compileSources(sources, false, live.sources);
    const going = yield* provide(goingBack(org, live, c, back ?? []));
    if (!moving?.commands.length)
      return { going, found: yield* unfit(org, live, sources, c, going, back) };
    const decided = yield* deciding(org, live, moving.who, moving.commands);
    if (!("answer" in decided))
      return { going, found: [yield* stuck(org, live, moving.commands, decided)] };
    const { wrote } = decided.answer;
    return { going, found: yield* unfit(org, live, sources, c, going, back, wrote) };
  });
  const misfits: SpaceStore["misfits"] = (org, ...ask) =>
    reading(
      org,
      Effect.map(fitting(org, ...ask), ({ found }) => found),
    );

  const writtenSinceBack: SpaceStore["writtenSince"] = (org, back) =>
    reading(
      org,
      Effect.gen(function* () {
        const { catalog } = yield* committed(org);
        return yield* provide(writtenSince(org, catalog, back));
      }),
    );

  /** Whether going back would show something nobody has asked an owner about, or show it to someone new. */
  const isNewsSince = Effect.fn("SpaceStore.isNewsSince")(function* (
    org: string,
    { catalog }: Live,
    { seq, written, ...back }: GoingBack & WrittenBack,
  ) {
    const given = yield* sql`SELECT 1 FROM avalon_engine_changes
      WHERE org_id = ${org} AND seq > ${seq} AND rid IS NULL AND op = 'roles' LIMIT 1`;
    if (given.length > 0) return true;
    const more = yield* provide(writtenSince(org, catalog, back, seq));
    return more.written.some(
      (one) =>
        !written.some(
          (had) => had.kind === one.kind && had.name === one.name && had.version === one.version,
        ),
    );
  });

  /** Whether every record fits, before the lock that keeps others from writing is taken for it. */
  const fitsAhead = Effect.fn("SpaceStore.fitsAhead")(function* (
    org: string,
    sources: ReadonlyArray<Source>,
    moving: Moving | undefined,
    back: ReadonlyArray<GoingBack> | undefined,
  ) {
    return yield* reading(
      org,
      Effect.gen(function* () {
        const on = yield* restsOn(org, yield* liveOf(org));
        return { on, ...(yield* fitting(org, sources, moving, back)) };
      }),
    );
  });
  const publish: SpaceStore["publish"] = Effect.fn("SpaceStore.publish")(function* (org, ask) {
    const compiles = compileSources(ask.sources).problems.length === 0;
    const before =
      ask.holds === true && compiles
        ? yield* fitsAhead(org, ask.sources, ask.moving, ask.back)
        : undefined;
    return yield* publishNow(org, ask, before);
  });
  const publishNow = (
    org: string,
    ask: Parameters<SpaceStore["publish"]>[1],
    before: Effect.Success<ReturnType<typeof fitsAhead>> | undefined,
  ) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const no = (say: string) => ({ ok: false as const, say });
          if (!(yield* stillOwner(org, ask.by)))
            return no("Only an owner can change Spaces, so nothing was published.");
          const live = yield* liveOf(org);
          if (live.definition !== ask.over)
            return no("Something else was published first. Check this again.");
          // A saved draft does not advance the live definition. Check it inside the publish lock.
          for (const note of ask.notes ?? []) {
            if (note.did !== "published" || !note.ready?.automatic) continue;
            const [pending] = yield* sql`SELECT 1 FROM avalon_engine_drafts d
              JOIN avalon_engine_spaces s ON s.org_id = d.org_id AND s.space = d.space
              JOIN avalon_engine_versions v ON v.org_id = s.org_id AND v.space = s.space AND v.version = s.live
              WHERE d.org_id = ${org} AND d.space = ${note.space} AND json_extract(d.json, '$.body') <> v.body`;
            if (pending) return no("A change to this Space is waiting.");
          }
          if (live.definition === 0 && (yield* provide(hasYetToMove(org))))
            return no(
              "Your lists haven't moved to Spaces yet, so nothing was published. Finish the move first.",
            );
          const versions =
            yield* sql<Source>`SELECT space, version, body FROM avalon_engine_versions
            WHERE org_id = ${org}`;
          const { c, problems } = compileSources(ask.sources, false, versions);
          if (problems.length > 0) return no(problems[0]!.message);
          const at = yield* Clock.currentTimeMillis;
          const isKept = (source: Source) =>
            versions.find((one) => one.space === source.space && one.version === source.version);
          for (const source of ask.sources) {
            const had = isKept(source);
            if (had && had.body !== source.body)
              return no(`Version ${source.version} of ${source.space} is already published.`);
          }
          // Tables follow the kind name. Even a removed record still belongs to its original Space.
          for (const { name, space } of Object.values(c.kinds)) {
            const table = live.catalog.get(name);
            if (!table || isListed(live.c, name) || live.c.kinds[name]?.space === space) continue;
            if (isKept(ask.sources.find((source) => source.space === space)!)) continue;
            const [held] = yield* sql.unsafe(`SELECT 1 FROM ${tableOf(table.kind)} LIMIT 1`);
            if (!held) continue;
            const kept = defsOf(yield* newest(org));
            if (kept.get(space)?.kinds[name]) continue;
            const home = [...kept.values()].find((def) => def.kinds[name]);
            if (home) return no(`${home.name} still owns these records. Use another name here.`);
          }
          for (const { did, space } of ask.notes ?? [])
            for (const one of did === "asleep" ? Object.values(live.c.kinds) : []) {
              if (one.space !== space) continue;
              const table = tableOf(live.catalog.get(one.name)!.kind);
              const held = yield* sql.unsafe(
                `SELECT 1 FROM ${table} WHERE gone_at IS NULL LIMIT 1`,
              );
              if (held.length > 0) return no("Something was just added to it, so it stays.");
            }
          if (ask.looked !== undefined && (yield* isNewsSince(org, live, ask.looked)))
            return {
              ...no("Something was just written that this would show. Try again."),
              isNews: true as const,
            };
          const stands = before !== undefined && before.on === (yield* restsOn(org, live));
          if (ask.moving?.commands.length) yield* settled(org, live, ask.moving);
          const definition = yield* bumped(org);
          // As it was worked out ahead, unless something was written since or moves with it.
          const going =
            stands && !ask.moving?.commands.length
              ? before.going
              : yield* provide(goingBack(org, live, c, ask.back ?? []));
          if (ask.holds === true) {
            const found = stands
              ? before.found
              : yield* unfit(org, live, ask.sources, c, going, ask.back);
            if (found.length > 0) return yield* new Undone({ misfits: found });
          }
          const snapshots = yield* creditSnapshots(org, live, c);
          const moment = yield* options.moment(org);
          const catalog = yield* provide(
            fitTables(org, c, { by: ask.by, moment, definition, had: going.had }),
          );
          for (const { space, version, body } of ask.sources) {
            yield* sql`INSERT INTO avalon_engine_versions
                (org_id, space, version, body, check_id, by_id, why, at, columns)
              VALUES (${org}, ${space}, ${version}, ${body}, ${ask.checkId}, ${ask.by},
                ${ask.why ?? null}, ${at}, ${asJson(notedColumns(c, catalog, space))})
              ON CONFLICT (org_id, space, version) DO NOTHING`;
            const paused = ask.paused?.includes(space) ? 1 : 0;
            yield* sql`INSERT INTO avalon_engine_spaces (org_id, space, live, paused)
              VALUES (${org}, ${space}, ${version}, ${paused})
              ON CONFLICT (org_id, space) DO UPDATE SET live = excluded.live`;
          }
          yield* sql`DELETE FROM avalon_engine_spaces WHERE org_id = ${org}
            AND space NOT IN (SELECT value FROM json_each(${asJson(ask.sources.map((one) => one.space))}))`;
          const said = ask.notes ?? [];
          const unsaid = ask.sources
            .filter((source) => !isKept(source) && !said.some((one) => one.space === source.space))
            .map(({ space, version }) => ({ did: "published" as const, space, version, said: [] }));
          yield* logged(org, "publish", ask.by, definition, [...unsaid, ...said]);
          // After that line, so the version before it isn't taken to have held what is brought over.
          yield* bringOver(org, c, catalog, { definition, by: ask.by }, going, moment, snapshots);
          yield* countOn(org, c, moment.slice(0, 10));
          for (const one of ask.gives ?? [])
            if (!(yield* setOne(org, one))) return yield* new Stale();
          return { ok: true as const, definition };
        }),
      )
      .pipe(
        Effect.catchTags({
          "SpaceStore.Undone": ({ misfits }) =>
            Effect.succeed({ ok: false as const, say: misfits.map((one) => one.say).join(" ") }),
          "SpaceStore.Stale": () =>
            Effect.succeed({
              ok: false as const,
              say: "Someone it gives a role to has left, so nothing was published. Ask again.",
            }),
        }),
      );

  const pause: SpaceStore["pause"] = (org, space, paused, by, quiet) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if (!(yield* stillOwner(org, by))) return false;
        const moved = yield* sql`UPDATE avalon_engine_spaces SET paused = ${paused ? 1 : 0}
          WHERE org_id = ${org} AND space = ${space} AND paused <> ${paused ? 1 : 0}
          RETURNING space`;
        if (moved.length === 0) return true;
        const did = paused ? ("paused" as const) : ("resumed" as const);
        yield* logged(org, "pause", by, yield* bumped(org), [
          { did, space, ...(quiet === undefined ? {} : { quiet }) },
        ]);
        return true;
      }),
    );

  const serviceNoted: SpaceStore["serviceNoted"] = (org, by, note) =>
    sql.withTransaction(
      Effect.flatMap(bumped(org), (definition) => logged(org, "pause", by, definition, [note])),
    );

  const setOne = Effect.fn("SpaceStore.setRoles")(function* (
    org: string,
    { space, person: to, roles: wanted, by, version, asOwner }: RolesGiven,
  ) {
    if (asOwner && !(yield* stillOwner(org, by))) return false;
    const at = yield* Clock.currentTimeMillis;
    const live = yield* liveOf(org);
    const person = to ?? EVERYONE;
    // An id that reads as everyone would open a Space to the whole team.
    if (to === EVERYONE) return false;
    if (
      version !== undefined &&
      !live.sources.some((one) => one.space === space && one.version === version)
    )
      return false;
    yield* sql`INSERT INTO avalon_engine_companies (org_id) VALUES (${org})
          ON CONFLICT (org_id) DO NOTHING`;
    const held = yield* sql<{ role: string }>`SELECT role FROM avalon_engine_roles
          WHERE org_id = ${org} AND person = ${person} AND space = ${space}`;
    const had = new Set(held.map((one) => one.role));
    const roles = typeof wanted === "function" ? wanted([...had]) : wanted;
    const gave = [...new Set(roles)].filter((role) => !had.has(role));
    const took = [...had].filter((role) => !roles.includes(role));
    if (gave.length + took.length === 0) return true;
    const left = yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${org}
          AND person_id = ${person} AND removed_at IS NOT NULL`;
    if (gave.length > 0 && left.length > 0) return false;
    for (const role of took)
      yield* sql`DELETE FROM avalon_engine_roles WHERE org_id = ${org}
            AND person = ${person} AND space = ${space} AND role = ${role}`;
    for (const role of gave)
      yield* sql`INSERT INTO avalon_engine_roles (org_id, space, person, role, by_id, at)
            VALUES (${org}, ${space}, ${person}, ${role}, ${by}, ${at})`;
    yield* logged(org, "roles", by, live.definition, [
      { did: "roles", space, person: to, gave, took },
    ]);
    return true;
  });
  const setRoles: SpaceStore["setRoles"] = (org, input) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          for (const one of [input].flat() as ReadonlyArray<RolesGiven>)
            if (!(yield* setOne(org, one))) return yield* new Stale();
          return true;
        }),
      )
      .pipe(Effect.catchTags({ "SpaceStore.Stale": () => Effect.succeed(false) }));
  const held: SpaceStore["held"] = (org) =>
    NodeSqliteClient.readOnly(sql<HeldRole>`SELECT space, NULLIF(person, ${EVERYONE}) AS person,
        role, by_id AS "by", at
      FROM avalon_engine_roles WHERE org_id = ${org} ORDER BY at, person, role`);
  const keptSpaces: SpaceStore["kept"] = (org) =>
    NodeSqliteClient.readOnly(
      Effect.zipWith(newest(org), asleepIn(org), (rows, asleep) =>
        rows.map((row): KeptSpace => ({
          ...row,
          live: row.live === 1,
          asleep: asleep.has(row.space),
        })),
      ),
    );
  const versionsOf: SpaceStore["versions"] = (org, space) =>
    NodeSqliteClient.readOnly(sql<
      Omit<SpaceVersion, "said" | "backTo" | "ready"> & {
        note: string | null;
        ready: string | null;
      }
    >`SELECT v.version, v.body, v.by_id AS "by", v.at, v.why, (SELECT became FROM avalon_engine_changes
          WHERE +org_id = v.org_id AND rid IS NULL AND op = 'publish'
            AND json_extract(became, '$.did') IN ('published', 'woken')
            AND json_extract(became, '$.space') = v.space
            AND json_extract(became, '$.version') = v.version ORDER BY seq DESC LIMIT 1) AS note,
        (SELECT json_extract(became, '$.ready') FROM avalon_engine_changes
          WHERE +org_id = v.org_id AND rid IS NULL AND op = 'publish'
            AND json_extract(became, '$.ready') IS NOT NULL
            AND json_extract(became, '$.space') = v.space
            AND json_extract(became, '$.version') = v.version ORDER BY seq DESC LIMIT 1) AS ready
      FROM avalon_engine_versions v WHERE v.org_id = ${org} AND v.space = ${space}
      ORDER BY v.version DESC`).pipe(
      Effect.map((rows) =>
        rows.map(({ note, ready, ...bare }): SpaceVersion => {
          const row = ready === null ? bare : { ...bare, ready: JSON.parse(ready) as ReadyNote };
          const read = note === null ? undefined : (JSON.parse(note) as SpaceNote);
          if (read?.did === "woken") return { ...row, said: read.said };
          if (read?.did !== "published") return { ...row, said: [] };
          const { said, backTo, stood } = read;
          return {
            ...row,
            said,
            ...(backTo === undefined ? {} : { backTo }),
            ...(stood === undefined ? {} : { stood }),
          };
        }),
      ),
    );
  const notes: SpaceStore["notes"] = (org, space, before) =>
    NodeSqliteClient.readOnly(sql<{ seq: number; at: number; by: string; note: string }>`SELECT seq,
        at, by_id AS "by", became AS note FROM avalon_engine_changes
      WHERE org_id = ${org} AND rid IS NULL AND json_extract(became, '$.space') = ${space}
        AND seq < ${before ?? Number.MAX_SAFE_INTEGER} ORDER BY seq DESC LIMIT ${NOTES}`).pipe(
      Effect.map((rows) =>
        rows.map(({ note, ...row }) => ({ ...row, note: JSON.parse(note) as SpaceNote })),
      ),
    );

  const missed = Effect.fn("SpaceStore.missed")(function* (org: string, after: number) {
    const rows = yield* sql<{ seq: number; kind: string | null }>`SELECT c.seq, k.name AS kind
      FROM avalon_engine_changes c LEFT JOIN avalon_engine_kinds k ON k.kind = c.kind
      WHERE c.org_id = ${org} AND c.seq > ${after} ORDER BY c.seq DESC LIMIT ${MISSED}`;
    if (rows.length === 0) return [];
    const all = rows.length === MISSED;
    const kinds = all
      ? Object.keys((yield* committed(org)).c.kinds)
      : [...new Set(rows.flatMap((row) => row.kind ?? []))];
    return [
      { seq: rows[0]!.seq, kinds, definition: all || rows.some((row) => row.kind === null) },
    ] satisfies ReadonlyArray<Moved>;
  });
  // Listening starts before the look back, so nothing falls between; what both saw is told once.
  const changes: SpaceStore["changes"] = (org, after) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const heard = yield* PubSub.subscribe(told);
        const back = yield* glancing(missed(org, after));
        const upTo = back[0]?.seq ?? after;
        return Stream.concat(
          Stream.fromIterable(back),
          Stream.fromSubscription(heard).pipe(
            Stream.filter((one) => one.org === org && one.seq > upTo),
            Stream.map(({ seq, kinds, definition }): Moved => ({ seq, kinds, definition })),
          ),
        );
      }),
    );

  return {
    company: (org) => glancing(committed(org)),
    details: options.company,
    who: (org, person) =>
      glancing(Effect.flatMap(committed(org), ({ c }) => provide(rolesOf(org, person.id, c)))).pipe(
        Effect.map((roles) => ({ ...person, roles })),
      ),
    holding: (org) => glancing(Effect.flatMap(committed(org), ({ c }) => provide(holding(org, c)))),
    setRoles,
    record,
    list,
    newest: latest,
    figure,
    titles,
    files: (org, ids) => NodeSqliteClient.readOnly(provide(filesNamed(org, ids))),
    ahead,
    adds,
    act,
    takeBack,
    putBack,
    sift,
    serviceNoted,
    keepPrint,
    rounds,
    history,
    publish,
    misfits,
    writtenSince: writtenSinceBack,
    numberUnder,
    kept: keptSpaces,
    versions: versionsOf,
    held,
    notes,
    pause,
    changes,
  } satisfies SpaceStore;
});
