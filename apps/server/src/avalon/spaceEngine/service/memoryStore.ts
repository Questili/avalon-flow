import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { localeOf } from "@t3tools/contracts/avalonRegion";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import {
  nextNumber,
  addsNow,
  byField,
  byMonth,
  closedFor,
  curAt,
  decide,
  empty,
  eyes,
  fieldFor,
  find,
  grantsOf,
  homeOf,
  isAsAdded,
  kindOfId,
  knows,
  listOpen,
  run,
  type Eyes,
  type Rec,
  type State,
} from "../engine.ts";
import { asleepBy, asMet, isListed } from "../asleep.ts";
import { compileSources } from "../company.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import type { C } from "../lang.ts";
import { keepPrint } from "../keepPrint.ts";
import { putBack } from "../many/putBack.ts";
import { siftFor } from "../many/sift.ts";
import { takeBack } from "../takeBack.ts";
import { atOnce } from "../turns.ts";
import { digitsOf, phoneTyped } from "../search/phones.ts";
import { requestKey } from "../store/requestKey.ts";
import { titlesOf } from "../store/titles.ts";
import { withKeyRole, writtenHidden } from "../keyRole.ts";
import { usualOrder } from "../listOrder.ts";
import { heldIn, withAlso, withHeldRoles } from "../roles.ts";
import { RepeatRefused } from "../types.ts";
import type {
  Change,
  Company,
  HeldRole,
  ListAnswer,
  ListAsk,
  Outcome,
  Raw,
  RawRow,
  RolesGiven,
  Noted,
  Source,
  SpaceNote,
  SpaceStore,
  SpaceVersion,
  Who,
  Written,
} from "../types.ts";
import { exportVersion } from "./compose.ts";
import { rowTogether } from "./together.ts";
import { unseenOf } from "./told.ts";
import { wouldSave } from "./wouldSave.ts";

type Moved = {
  readonly seq: number;
  readonly kinds: ReadonlyArray<string>;
  readonly definition: boolean;
};
type Room = {
  company: Company;
  state: State;
  seq: number;
  readonly paused: Set<string>;
  /** By person, null being everyone, then by Space. */
  readonly roles: Map<string | null, Map<string, ReadonlyArray<string>>>;
  readonly log: Array<Change>;
  /** Those of `log` its history keeps from everyone but the owners and who made them. */
  readonly hidden: Set<Change>;
  readonly answered: Map<string, Outcome>;
  readonly moved: PubSub.PubSub<Moved>;
  /** Every version of each Space, newest first. */
  readonly versions: Map<string, ReadonlyArray<SpaceVersion>>;
  readonly notes: Array<Noted>;
};
type Bag = Readonly<Record<string, number>>;

const rolesIn = (room: Room, person: string) =>
  withAlso(
    room.company.c,
    [person, null].flatMap((id) =>
      [...(room.roles.get(id) ?? [])].flatMap(([space, roles]) =>
        roles.map((role) => heldIn(space, role)),
      ),
    ),
  );

const PAGE = 50;
const isBag = (value: Raw): value is Bag =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const namesOf = (c: C, kind: string) => [
  ...(c.kinds[kind]!.stages.length > 0 ? ["stage"] : []),
  ...Object.keys(c.kinds[kind]!.fields),
  ...Object.keys(c.kinds[kind]!.values),
  ...Object.keys(c.kinds[kind]!.facts),
];
const typeOf = (c: C, kind: string, name: string) =>
  c.kinds[kind]!.values[name]?.node.ty ?? c.kinds[kind]!.fields[name]?.ty;

const opens = (at: Eyes, record: Rec) => !record.undone && (at.see === undefined || at.see(record));

const rowOf = (room: Room, at: Eyes, record: Rec): RawRow => {
  const { c } = room.company;
  const cells: Record<string, Raw> = {};
  const currencies: Record<string, string> = {};
  for (const name of namesOf(c, record.kind)) {
    const value = fieldFor(at, record, name);
    if (value === undefined) continue;
    const type = typeOf(c, record.kind, name);
    if (type?.t === "money" && type.cur.length > 1 && type.cur.startsWith("@")) {
      const code = curAt(room.state, record, type.cur);
      if (code !== null) currencies[name] = code;
      cells[name] = typeof value === "number" ? { [code ?? homeOf(room.state)]: value } : value;
    } else {
      cells[name] = value;
    }
  }
  const grants = at.through(record);
  const closed = closedFor(at, record);
  return {
    id: record.id,
    kind: record.kind,
    rev: record.rev,
    stage: "stage" in cells ? record.stage || null : null,
    currency: c.kinds[record.kind]!.cur === "home" ? null : record.cur,
    cells,
    ...(Object.keys(currencies).length > 0 ? { currencies } : {}),
    ...(closed.length > 0 ? { closed } : {}),
    ...(at.who.owner
      ? {}
      : {
          through: grants.map((grant) => grant.at),
          asAdded: isAsAdded(record, at.who),
        }),
  };
};

/** Blanks come last whichever way it goes. */
const compared = (one: Raw | undefined, other: Raw | undefined, way: 1 | -1) => {
  const [a, b] = [one, other].map((value) =>
    value !== undefined && isBag(value) ? Object.values(value)[0] : value,
  );
  if (a === b || (a == null && b == null)) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a < b ? -way : way;
};

const totalOf = (c: C, kind: string, name: string, rows: ReadonlyArray<RawRow>): Raw => {
  const type = typeOf(c, kind, name);
  const own = type?.t === "money" && type.cur !== "home";
  const bag: Record<string, number> = {};
  let sum = 0;
  for (const row of rows) {
    const value = row.cells[name];
    if (value === null || value === undefined) return null;
    if (typeof value === "number" && !own) sum += value;
    const parts = isBag(value) ? value : { [row.currency ?? ""]: Number(value) };
    for (const [currency, amount] of Object.entries(parts))
      bag[currency] = (bag[currency] ?? 0) + amount;
  }
  return own ? bag : sum;
};

const fitsFilter = (row: RawRow, filter: NonNullable<ListAsk["filters"]>[number]) => {
  const value = row.cells[filter.name];
  if (value === undefined) return false;
  if ("is" in filter)
    return filter.is.some((want) => {
      if (isBag(want)) {
        const amounts = isBag(value) ? value : { [row.currency ?? ""]: value };
        return Object.entries(want).some(([code, minor]) => amounts[code] === minor);
      }
      return Array.isArray(value) ? value.includes(want as string) : value === want;
    });
  if (typeof value !== "string") return false;
  const day = value.slice(0, 10);
  return (
    (filter.from === undefined || day >= filter.from) &&
    (filter.before === undefined || day < filter.before)
  );
};

/** Every record this list has for one person, as they read it, in the order they were added. */
const matching = (room: Room, who: Who, ask: ListAsk): ReadonlyArray<RawRow> | undefined => {
  const { c } = room.company;
  const at = eyes(c, room.state, who);
  const list = ask.list === undefined ? undefined : c.lists.find((one) => one.id === ask.list);
  if (!isListed(c, ask.kind) || (ask.list !== undefined && list === undefined)) return;
  if (list !== undefined && !listOpen(c, who, list)) return;
  if (!who.owner && grantsOf(c, who, ask.kind).length === 0) return;
  const where = list?.where;
  const mine = list && where && at.listed(list);
  const kept = (record: Rec) => {
    if (!opens(at, record)) return false;
    if (ask.linked && !linksTo(record.f[ask.linked.field] ?? null, ask.linked.to)) return false;
    if (where === undefined) return true;
    return !!mine && (!mine.see || mine.see(record)) && run(mine, where, record) === true;
  };
  const search = ask.search?.trim().toLowerCase();
  const phone = phoneTyped(search ?? "");
  const rings = (name: string, value: string) =>
    phone !== undefined &&
    c.kinds[ask.kind]!.fields[name]?.d.as === "phone" &&
    digitsOf(value).includes(phone);
  let rows = room.state.by[ask.kind]!.filter(kept).map((record) => rowOf(room, at, record));
  if (ask.linked) rows = rows.filter((row) => row.cells[ask.linked!.field] !== undefined);
  if (search)
    rows = rows.filter((row) =>
      Object.entries(row.cells).some(
        ([name, value]) =>
          (typeOf(c, ask.kind, name)?.t ?? "").startsWith("text") &&
          [value].flat().some((one) => {
            const text = String(one ?? "");
            return text.toLowerCase().includes(search) || rings(name, text);
          }),
      ),
    );
  for (const filter of ask.filters ?? []) rows = rows.filter((row) => fitsFilter(row, filter));
  return rows;
};
const listRows = (
  room: Room,
  who: Who,
  ask: ListAsk,
  others: ReadonlyArray<Who> = [],
): ListAnswer | undefined => {
  if (
    ask.exportVersion !== undefined &&
    ask.exportVersion !== exportVersion(room.company, ask.kind)
  )
    return undefined;
  const { c } = room.company;
  if (others.length > 0 && (ask.list !== undefined || ask.group !== undefined)) return;
  const mine = matching(room, who, ask);
  const theirs = others.map((one) => matching(room, one, ask));
  if (mine === undefined || theirs.includes(undefined)) return;
  const byId = theirs.map((rows) => new Map(rows?.map((row) => [row.id, row])));
  let rows = mine.flatMap((row) => {
    const seen = byId.flatMap((held) => held.get(row.id) ?? []);
    return seen.length < others.length ? [] : [others.length ? rowTogether([row, ...seen]) : row];
  });
  const list = ask.list === undefined ? undefined : c.lists.find((one) => one.id === ask.list);
  const order = ask.sort ?? (list && usualOrder(c, who, list));
  if (order === "newest step") {
    const last = new Map<string, number>();
    for (const [at, change] of room.log.entries())
      if (
        (change.op === "add" || change.op === "move") &&
        (who.owner || change.by === who.id || !room.hidden.has(change))
      )
        last.set(change.id, at);
    const by = (row: RawRow) => (row.stage === null ? undefined : last.get(row.id));
    rows = rows.toSorted((a, b) => compared(by(a), by(b), -1));
  } else if (order) {
    const way = order.down ? -1 : 1;
    rows = rows.toSorted((a, b) => compared(a.cells[order.name], b.cells[order.name], way));
  }
  const total = list?.total;
  const totals = (some: ReadonlyArray<RawRow>) =>
    total !== undefined && some.every((row) => row.cells[total] !== undefined)
      ? { total: totalOf(c, ask.kind, total, some) }
      : {};
  const start = ask.cursor === undefined ? 0 : Number(ask.cursor);
  const size = ask.size ?? PAGE;
  const groups =
    ask.group === undefined ? undefined : Map.groupBy(rows, (row) => row.cells[ask.group!] ?? null);
  return {
    rows: rows.slice(start, start + size),
    count: rows.length,
    ...totals(rows),
    ...(groups
      ? {
          groups: [...groups].map(([value, some]) => ({
            value,
            count: some.length,
            ...totals(some),
          })),
        }
      : {}),
    ...(size > 0 && rows.length > start + size ? { next: String(start + size) } : {}),
  };
};
const linksTo = (value: Raw, id: string) =>
  Array.isArray(value) ? value.includes(id) : value === id;

const opOf = (was: Rec | undefined, now: Rec): Change["op"] => {
  if (was === undefined) return "add";
  if (now.undone) return "reverse";
  return was.stage === now.stage ? "edit" : "move";
};
const diff = (c: C, was: Rec | undefined, now: Rec) => {
  const before: Record<string, Raw> = {};
  const after: Record<string, Raw> = {};
  const all = { ...was?.f, ...now.f };
  for (const name of Object.keys(all)) {
    const a = (was?.f[name] ?? null) as Raw;
    const b = (now.f[name] ?? null) as Raw;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    before[name] = a;
    after[name] = b;
  }
  if (now.stage !== "" && was?.stage !== now.stage) {
    before.stage = was?.stage ?? null;
    after.stage = now.stage;
  }
  const on = c.kinds[now.kind]?.repeat?.on;
  const keepAnchor = was && (was.anchorDay !== now.anchorDay || (on && was.f[on] !== now.f[on]));
  return {
    was: before,
    became: after,
    ...(keepAnchor ? { wasAnchorDay: was.anchorDay ?? null } : {}),
  };
};

/**
 * Formula steps one question may take where anyone's definition is tried: a few hundredths of a
 * second. The ready-made Spaces take under a twentieth of this.
 */
export const TRIED = 2_000_000;
const tooMuch = new AvalonChatError({
  reason: "limit",
  message:
    "This works through too much to try here. Use fewer records in the examples, or simpler sums.",
});

/** `SpaceStore` over the engine's own `decide` and reader. Draws drafts and stands in for tables in tests. */
export const makeMemoryStore = (options: {
  readonly sources: ReadonlyArray<Source>;
  readonly today: () => string;
  readonly now?: () => number;
  /** The currency the company keeps its books in. */
  readonly home?: string;
  readonly company?: () => CompanyDetails;
  /** The same sources, where they are compiled already. */
  readonly c?: C | undefined;
  /** Those of them nobody meets. */
  readonly asleep?: ReadonlySet<string> | undefined;
  /** The most formula steps one question may take. With it, other work gets a turn before each. */
  readonly most?: number;
}): SpaceStore => {
  const rooms = new Map<string, Room>();
  const roomOf = (org: string): Room => {
    let room = rooms.get(org);
    if (room === undefined) {
      const asleep = options.asleep ?? new Set<string>();
      const c = withKeyRole(
        asMet(
          withHeldRoles(options.c ?? compileSources(options.sources, true).c),
          asleep,
          options.company?.(),
        ),
      );
      const paused = new Set<string>();
      room = {
        company: {
          c,
          sources: options.sources,
          definition: 0,
          paused,
          asleep,
          details: options.company?.(),
        },
        state: empty(c, options.today()),
        seq: 0,
        paused,
        roles: new Map(),
        log: [],
        hidden: new Set(),
        answered: new Map(),
        moved: Effect.runSync(PubSub.unbounded<Moved>()),
        versions: new Map(
          options.sources.map(({ space, version, body }) => [
            space,
            [{ version, body, by: "", at: 0, why: null, said: [] }],
          ]),
        ),
        notes: [...asleep].map((space) => ({
          seq: 0,
          at: 0,
          by: "",
          note: { did: "asleep" as const, space },
        })),
      };
      rooms.set(org, room);
    }
    const day = options.today();
    const { now: _was, ...rest } = room.state;
    let left = options.most ?? Infinity;
    const spend = (steps: number) => {
      left -= steps;
      if (left < 0) throw tooMuch;
    };
    room.state = {
      ...rest,
      today: day.slice(0, 10),
      ...(day.length > 10 ? { now: day } : {}),
      ...(options.home === undefined ? {} : { home: options.home }),
      ...(options.company === undefined ? {} : { company: options.company() }),
      ...(options.most === undefined ? {} : { spend }),
    };
    return room;
  };
  const opened = (room: Room, who: Who, id: string) => {
    const record = find(room.state, id);
    const at = eyes(room.company.c, room.state, who);
    return record && opens(at, record) ? { record, at } : undefined;
  };
  const write = Effect.fn("MemoryStore.write")(function* (
    room: Room,
    after: { readonly state: State; readonly wrote: ReadonlyArray<Rec> },
    who: Who,
    via: string,
  ) {
    const before = room.state;
    room.state = after.state;
    room.seq += 1;
    const hidden = writtenHidden(
      room.company.c,
      { state: before, rec: (id) => find(before, id) },
      after,
      who,
    );
    for (const now of after.wrote) {
      const was = find(before, now.id);
      if (was?.rev === now.rev) continue;
      const change: Change = {
        seq: room.seq,
        id: now.id,
        at: options.now?.() ?? 0,
        by: who.by ?? who.id,
        via,
        op: opOf(was, now),
        rev: now.rev,
        ...diff(room.company.c, was, now),
      };
      room.log.push(change);
      if (hidden.has(now.id)) room.hidden.add(change);
    }
    const kinds = [...new Set(after.wrote.map((one) => one.kind))];
    yield* PubSub.publish(room.moved, { seq: room.seq, kinds, definition: false });
  });
  const definitionMoved = (
    room: Room,
    company: Partial<Company>,
    by: string,
    notes: ReadonlyArray<SpaceNote>,
  ) => {
    room.company = { ...room.company, ...company, definition: room.company.definition + 1 };
    room.seq += 1;
    const at = options.now?.() ?? 0;
    room.notes.unshift(...notes.map((note) => ({ seq: room.seq, at, by, note })));
    return PubSub.publish(room.moved, { seq: room.seq, kinds: [], definition: true });
  };

  /** Records leaving or coming back just as they were, those that can. */
  const returning = Effect.fnUntraced(function* (
    put: typeof takeBack,
    org: string,
    who: Who,
    ask: Parameters<SpaceStore["takeBack"]>[2],
  ) {
    const room = roomOf(org);
    const { c } = room.company;
    if (ask.records.some(({ id }) => room.paused.has(c.kinds[kindOfId(id)]?.space ?? "")))
      return { no: "This Space is paused." };
    const answer = put(c, room.state, who, ask.records);
    if (answer.wrote.length > 0 && ask.dry !== true) yield* write(room, answer, who, ask.via);
    return {
      gone: answer.wrote.map((rec) => rec.id),
      stayed: answer.stayed,
      hidden: answer.hidden,
    };
  });
  const store: SpaceStore = {
    details: options.company && (() => Effect.sync(options.company!)),
    company: (org) =>
      Effect.sync(() => {
        const room = roomOf(org);
        return { ...room.company, seq: room.seq };
      }),
    who: (org, person) =>
      Effect.sync(() => ({
        ...person,
        roles: person.owner ? [] : rolesIn(roomOf(org), person.id),
      })),
    setRoles: Effect.fnUntraced(function* (org, some) {
      const room = roomOf(org);
      const all = [some].flat() as ReadonlyArray<RolesGiven>;
      const isLive = ({ space, version }: RolesGiven) =>
        version === undefined ||
        room.company.sources.some((one) => one.space === space && one.version === version);
      if (!all.every(isLive)) return false;
      for (const input of all) {
        const held = room.roles.get(input.person) ?? new Map<string, ReadonlyArray<string>>();
        const had = held.get(input.space) ?? [];
        const roles = typeof input.roles === "function" ? input.roles(had) : input.roles;
        const gave = roles.filter((role) => !had.includes(role));
        const took = had.filter((role) => !roles.includes(role));
        if (gave.length + took.length === 0) continue;
        room.roles.set(input.person, held.set(input.space, roles));
        const { space, person, by } = input;
        yield* definitionMoved(room, {}, by, [{ did: "roles", space, person, gave, took }]);
      }
      return true;
    }),
    holding: (org) =>
      Effect.sync(() => {
        const room = roomOf(org);
        return new Map(
          [...room.roles.keys()].flatMap((id) => (id === null ? [] : [[id, rolesIn(room, id)]])),
        );
      }),
    record: (org, who, id) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const found = opened(room, who, id);
        return found && rowOf(room, found.at, found.record);
      }),
    list: (org, who, ask, others) => Effect.sync(() => listRows(roomOf(org), who, ask, others)),
    newest: (org, who, { kind, linked, most }) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const { c } = room.company;
        if (!isListed(c, kind) || (!who.owner && grantsOf(c, who, kind).length === 0)) return [];
        const at = eyes(c, room.state, who);
        const found: Array<RawRow> = [];
        for (const record of room.state.by[kind]!.toReversed()) {
          if (found.length === most) break;
          if (linked && !linksTo(record.f[linked.field] ?? null, linked.to)) continue;
          if (!opens(at, record)) continue;
          const row = rowOf(room, at, record);
          if (linked === undefined || row.cells[linked.field] !== undefined) found.push(row);
        }
        return found;
      }),
    figure: (org, who, ask) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const { c } = room.company;
        const figure = c.figures[ask.name];
        if (figure === undefined) return;
        const mine = eyes(c, room.state, who).mine(figure.node, "");
        if (mine === undefined) return;
        const period =
          ask.from === undefined && ask.before === undefined
            ? mine
            : { ...mine, from: ask.from ?? "0000-01-01", to: ask.before ?? "9999-12-31" };
        if (ask.by === undefined) return { value: run(period, figure.node) };
        if (ask.by === "month") {
          const months = byMonth(period, figure.node);
          return {
            value: run(period, figure.node),
            parts: Object.entries(months)
              .filter(([key]) => key !== "")
              .map(([key, held]) => ({ key, value: held })),
          };
        }
        const splitMine = eyes(c, room.state, who).mineSplit(figure.node, ask.by);
        if (splitMine === undefined) return;
        const splitPeriod =
          ask.from === undefined && ask.before === undefined
            ? splitMine
            : { ...splitMine, from: ask.from ?? "0000-01-01", to: ask.before ?? "9999-12-31" };
        const split = byField(splitPeriod, figure.node, ask.by);
        return {
          value: run(period, figure.node),
          parts: Object.entries(split)
            .filter(([key]) => key !== "")
            .map(([key, held]) => ({ key, value: held })),
        };
      }),
    files: () => Effect.succeed(new Map()),
    titles: (org, who, ids) =>
      Effect.suspend(() => {
        const room = roomOf(org);
        const { c } = room.company;
        const at = eyes(c, room.state, who);
        return titlesOf(
          {
            c,
            home: homeOf(room.state),
            locale: localeOf(options.company?.().country),
            people: () => Effect.succeed(new Map()),
            files: () => Effect.succeed(new Map()),
            rows: (_kind, some) =>
              Effect.succeed(
                some.flatMap((id) => {
                  const record = find(room.state, id);
                  return record && opens(at, record) ? [rowOf(room, at, record)] : [];
                }),
              ),
          },
          ids,
        );
      }),
    // Nobody waits for this store, so nothing is decided before it is asked.
    ahead: (_org, who, commands, numbers) =>
      Effect.succeed({ on: "", who, commands, numbers, decided: undefined }),
    act: (org, who, ask) =>
      Effect.suspend(() => {
        const room = roomOf(org);
        const key = requestKey(who.id, ask.via, ask.requestId);
        const held = ask.dry ? undefined : room.answered.get(key);
        if (held && "ok" in held) {
          const repeat: Outcome = { ...held, repeat: true };
          return Effect.succeed(repeat);
        }
        for (const [step, cmd] of ask.commands.entries()) {
          const kind = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
          const { c } = room.company;
          if (knows(c, who, kind) && room.paused.has(c.kinds[kind]!.space)) {
            const paused: Outcome = {
              no: "This Space is paused.",
              rule: "paused",
              step,
            };
            return Effect.succeed(paused);
          }
        }
        const answer = decide(room.company.c, room.state, who, ask.commands, ask.numbers);
        if (!("ok" in answer)) {
          const { at: _, ...said } = { at: undefined, ...answer };
          return Effect.succeed(said as Outcome);
        }
        const names = new Map(Object.entries(answer.names).map(([as, id]) => [id, as]));
        const changed = answer.wrote.filter((rec) => find(room.state, rec.id)?.rev !== rec.rev);
        const { c } = room.company;
        const unseen = unseenOf(c, who, ask.commands, room.state, answer.state, changed);
        const wrote: Array<Written> = changed.map(({ id, kind, rev }) => {
          const as = names.get(id);
          return {
            id,
            kind,
            rev,
            ...(as === undefined ? {} : { as }),
            ...(unseen.has(id) ? { unseen: true } : {}),
          };
        });
        const outcome: Outcome = { ok: true, seq: room.seq + 1, wrote, repeat: false };
        if (ask.dry)
          return Effect.succeed({
            ...outcome,
            would: wouldSave(room.company.c, answer.state, who, changed, ask.shown),
          });
        room.answered.set(key, outcome);
        return Effect.as(write(room, answer, who, ask.via), outcome);
      }),
    sift: (org, who, { units, reader }) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const sifted = atOnce(siftFor(room.company.c, room.state, who, units));
        return {
          ...sifted.outcome,
          unseen: reader === undefined ? 0 : atOnce(sifted.unseenBy(room.state, reader)),
        };
      }),
    adds: (org, who, id) =>
      Effect.sync(() => {
        const { company, state } = roomOf(org);
        return addsNow(company.c, state, who, id);
      }),
    serviceNoted: () => Effect.void,
    takeBack: (org, who, ask) => returning(takeBack, org, who, ask),
    putBack: (org, who, ask) => returning(putBack, org, who, ask),
    keepPrint: Effect.fn("MemoryStore.keepPrint")(function* (org, who, { via, ...ask }) {
      const room = roomOf(org);
      const { c } = room.company;
      if (room.paused.has(c.kinds[kindOfId(ask.id)]?.space ?? "")) return false;
      const answer = keepPrint(c, room.state, who, ask);
      if (answer === undefined) return false;
      if (answer.wrote.length > 0) yield* write(room, answer, who, via);
      return true;
    }),
    rounds: Effect.fn("MemoryStore.rounds")(function* (org, who, { via, ids, since }) {
      const room = roomOf(org);
      const made: Array<string> = [];
      let refused;
      for (const id of ids) {
        if (room.paused.has(room.company.c.kinds[kindOfId(id)]?.space ?? "")) continue;
        const answer = decide(room.company.c, room.state, who, [], undefined, { id, since });
        if (!("ok" in answer)) {
          refused ??= { id, rule: "no" in answer ? answer.rule : "same" };
          continue;
        }
        if (answer.wrote.length === 0) continue;
        made.push(
          ...answer.wrote.flatMap((rec) =>
            find(room.state, rec.id)?.rev === rec.rev ? [] : [rec.id],
          ),
        );
        yield* write(room, answer, who, via);
      }
      if (refused) return yield* new RepeatRefused({ ...refused, saved: made });
      return made;
    }),
    history: (org, who, id) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const found = opened(room, who, id);
        if (found === undefined) return;
        const readable = rowOf(room, found.at, found.record).cells;
        const only = (values: Readonly<Record<string, Raw>>) =>
          Object.fromEntries(Object.entries(values).filter(([name]) => name in readable));
        return room.log
          .filter((change) => change.id === id)
          .map((change) => ({ ...change, was: only(change.was), became: only(change.became) }));
      }),
    publish: Effect.fn("MemoryStore.publish")(function* (org, ask) {
      const room = roomOf(org);
      const no = (say: string) => ({ ok: false as const, say });
      if (ask.over !== room.company.definition)
        return no("Something else was published first. Check this again.");
      const { c, problems } = compileSources(ask.sources, false, room.company.sources);
      if (problems.length > 0) return no(problems[0]!.message);
      if (ask.moving?.commands.length) {
        const { who, via, commands } = ask.moving;
        const requestId = `moving:${room.company.definition}`;
        const moved = yield* store.act(org, who, { requestId, via, commands });
        if ("no" in moved) return no(moved.no);
      }
      for (const { space, version, body } of ask.sources) {
        const had = room.versions.get(space) ?? [];
        if (had.some((one) => one.version === version)) continue;
        const note = ask.notes?.find((one) => one.space === space);
        const made = {
          version,
          body,
          by: ask.by,
          at: options.now?.() ?? 0,
          why: ask.why ?? null,
          said: note?.did === "published" || note?.did === "woken" ? note.said : [],
          ...((note?.did === "published" || note?.did === "asleep") && note.ready !== undefined
            ? { ready: note.ready }
            : {}),
        };
        room.versions.set(space, [made, ...had]);
      }
      for (const space of room.paused)
        if (!ask.sources.some((one) => one.space === space)) room.paused.delete(space);
      for (const space of ask.paused ?? []) room.paused.add(space);
      const by = { ...empty(c, room.state.today).by, ...room.state.by };
      room.state = { ...room.state, by };
      const said = [...(ask.notes ?? []), ...room.notes.map((one) => one.note)];
      const asleep = asleepBy(said.toReversed());
      yield* definitionMoved(
        room,
        {
          c: withKeyRole(asMet(withHeldRoles(c), asleep, options.company?.())),
          sources: ask.sources,
          asleep,
        },
        ask.by,
        ask.notes ?? [],
      );
      if (ask.gives?.length) yield* store.setRoles(org, ask.gives);
      return { ok: true as const, definition: room.company.definition };
    }),
    // Drafts are drawn over made-up records, which nothing has to fit.
    misfits: (org, _sources, moving) =>
      Effect.sync(() => {
        if (moving === undefined) return [];
        const { company, state } = roomOf(org);
        const answer = decide(company.c, state, moving.who, moving.commands);
        return "no" in answer ? [{ place: "the records", say: answer.no }] : [];
      }),
    writtenSince: () => Effect.succeed({ seq: 0, written: [] }),
    numberUnder: (org, c, kind, field) =>
      Effect.sync(() => {
        const held = c.kinds[kind]!;
        return nextNumber(held, held.fields[field]!, roomOf(org).state).text;
      }),
    kept: (org) =>
      Effect.sync(() => {
        const room = roomOf(org);
        return [...room.versions].map(([space, [last]]) => ({
          space,
          version: last!.version,
          body: last!.body,
          live: room.company.sources.some((one) => one.space === space),
          asleep: asleepBy(room.notes.map((one) => one.note).toReversed()).has(space),
        }));
      }),
    versions: (org, space) => Effect.sync(() => roomOf(org).versions.get(space) ?? []),
    held: (org) =>
      Effect.sync(() =>
        [...roomOf(org).roles].flatMap(([person, spaces]) =>
          [...spaces].flatMap(([space, roles]) =>
            roles.map((role): HeldRole => ({ space, person, role, by: "", at: 0 })),
          ),
        ),
      ),
    notes: (org, space, before = Infinity) =>
      Effect.sync(() =>
        roomOf(org).notes.filter((one) => one.note.space === space && one.seq < before),
      ),
    pause: (org, space, paused, by, quiet) =>
      Effect.suspend(() => {
        const room = roomOf(org);
        if (paused) room.paused.add(space);
        else room.paused.delete(space);
        const did = paused ? "paused" : "resumed";
        return Effect.as(
          definitionMoved(room, {}, by, [
            { did, space, ...(quiet === undefined ? {} : { quiet }) },
          ]),
          true,
        );
      }),
    changes: (org, after) =>
      Stream.unwrap(
        Effect.sync(() => {
          const room = roomOf(org);
          const missed: ReadonlyArray<Moved> =
            room.seq > after
              ? [
                  {
                    seq: room.seq,
                    kinds: [
                      ...new Set(
                        room.log
                          .filter((change) => change.seq > after)
                          .map((change) => find(room.state, change.id)?.kind ?? "")
                          .filter((kind) => kind !== ""),
                      ),
                    ],
                    definition: true,
                  },
                ]
              : [];
          return Stream.concat(Stream.fromIterable(missed), Stream.fromPubSub(room.moved));
        }),
      ),
  };
  if (options.most === undefined) return store;
  const next =
    <A extends ReadonlyArray<unknown>, B, E>(ask: (...given: A) => Effect.Effect<B, E>) =>
    (...given: A) =>
      Effect.andThen(Effect.yieldNow, ask(...given));
  return {
    ...store,
    record: next(store.record),
    list: next(store.list),
    newest: next(store.newest),
    figure: next(store.figure),
    titles: next(store.titles),
    act: next(store.act),
  };
};
