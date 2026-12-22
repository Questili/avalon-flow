import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import {
  byMonth,
  curAt,
  cx,
  decide,
  empty,
  fieldFor,
  find,
  HOME,
  listOpen,
  mayRead,
  allReads,
  run,
  seer,
  type Person,
  type Rec,
  type State,
} from "../engine.ts";
import type { C, Node } from "../lang.ts";
import type {
  Change,
  Cmd,
  Company,
  ListAnswer,
  ListAsk,
  Outcome,
  Raw,
  RawRow,
  Source,
  SpaceStore,
  Who,
  Written,
} from "../types.ts";
import { composeCompany } from "./compose.ts";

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
  readonly roles: Map<string, Map<string, ReadonlyArray<string>>>;
  readonly revs: Map<string, number>;
  readonly log: Array<Change>;
  readonly answered: Map<string, Outcome>;
  readonly moved: PubSub.PubSub<Moved>;
};
type Bag = Readonly<Record<string, number>>;

const PAGE = 50;
const isBag = (value: Raw): value is Bag =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Each of this person's roles as the engine takes them; an owner is one role that has everything. */
const personsOf = (who: Who): ReadonlyArray<Person> =>
  who.owner
    ? [{ name: who.id, role: "owner" }]
    : who.roles.map((role) => ({ name: who.id, role }));

const namesOf = (c: C, kind: string) => [
  ...(c.kinds[kind]!.stages.length > 0 ? ["stage"] : []),
  ...Object.keys(c.kinds[kind]!.fields),
  ...Object.keys(c.kinds[kind]!.values),
];
const typeOf = (c: C, kind: string, name: string) =>
  c.kinds[kind]!.values[name]?.node.ty ?? c.kinds[kind]!.fields[name]?.ty;

/** Everything one person can read, worked out once for one request. */
const reader = (c: C, state: State, who: Who) => {
  const persons = personsOf(who).filter((one) => one.role === "owner" || c.roles[one.role]);
  const open = cx(c, state, who.id);
  const seen = persons.map((person) => {
    const see = seer(c, state, person);
    return { person, see, mine: see ? cx(c, state, who.id, see) : open };
  });
  const through = (record: Rec) => seen.filter((one) => one.see === undefined || one.see(record));
  const cell = (record: Rec, name: string): Raw | undefined => {
    for (const { person, mine } of through(record)) {
      const value = fieldFor(c, open, mine, person, record.kind, name, record) as Raw | undefined;
      if (value === undefined) continue;
      const type = typeOf(c, record.kind, name);
      if (type?.t !== "money" || typeof value !== "number") return value;
      if (type.cur === "home" || type.cur === "@") return value;
      return { [curAt(state, record, type.cur) ?? HOME]: value };
    }
    return undefined;
  };
  return { open, seen, through, cell };
};
type Reader = ReturnType<typeof reader>;

const rowOf = (room: Room, read: Reader, who: Who, record: Rec): RawRow => {
  const { c } = room.company;
  const cells: Record<string, Raw> = {};
  for (const name of namesOf(c, record.kind)) {
    const value = read.cell(record, name);
    if (value !== undefined) cells[name] = value;
  }
  return {
    id: record.id,
    kind: record.kind,
    rev: room.revs.get(record.id) ?? 0,
    stage: "stage" in cells ? record.stage || null : null,
    currency: c.kinds[record.kind]!.cur === "home" ? null : record.cur,
    cells,
    ...(who.owner ? {} : { through: read.through(record).map((one) => one.person.role) }),
  };
};

const compared = (a: Raw | undefined, b: Raw | undefined) => {
  if (a === b) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  return a < b ? -1 : 1;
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
    const parts = isBag(value) ? value : { [row.currency ?? HOME]: Number(value) };
    for (const [currency, amount] of Object.entries(parts))
      bag[currency] = (bag[currency] ?? 0) + amount;
  }
  return own ? bag : sum;
};

const fitsFilter = (row: RawRow, filter: NonNullable<ListAsk["filters"]>[number]) => {
  const value = row.cells[filter.name];
  if (value === undefined) return false;
  if ("is" in filter)
    return filter.is.some((want) =>
      Array.isArray(value) ? value.includes(want as string) : value === want,
    );
  if (typeof value !== "string") return false;
  const day = value.slice(0, 10);
  return (
    (filter.from === undefined || day >= filter.from) &&
    (filter.before === undefined || day < filter.before)
  );
};

const listRows = (room: Room, who: Who, ask: ListAsk): ListAnswer | undefined => {
  const { c } = room.company;
  const read = reader(c, room.state, who);
  const list = ask.list === undefined ? undefined : c.lists.find((one) => one.id === ask.list);
  if (c.kinds[ask.kind] === undefined || (ask.list !== undefined && list === undefined)) return;
  if (list !== undefined && !read.seen.some((one) => listOpen(c, one.person.role, list))) return;
  if (!who.owner && read.seen.every((one) => !grants(c, one.person.role, ask.kind))) return;
  const kept = (record: Rec) => {
    if (record.undone || read.through(record).length === 0) return false;
    if (ask.linked && record.f[ask.linked.field] !== ask.linked.to) return false;
    const where = list?.where;
    if (where === undefined) return true;
    return read.through(record).some(({ person, mine }) => {
      if (!listOpen(c, person.role, list!)) return false;
      const plain = person.role === "owner" || mayRead(c, person.role, allReads(c, where, ask.kind));
      return run(plain ? mine : read.open, where, record) === true;
    });
  };
  const search = ask.search?.trim().toLowerCase();
  let rows = room.state.by[ask.kind]!.filter(kept).map((record) => rowOf(room, read, who, record));
  if (ask.linked)
    rows = rows.filter((row) => row.cells[ask.linked!.field] !== undefined);
  if (search)
    rows = rows.filter((row) =>
      Object.entries(row.cells).some(
        ([name, value]) =>
          typeOf(c, ask.kind, name)?.t === "text" &&
          typeof value === "string" &&
          value.toLowerCase().includes(search),
      ),
    );
  for (const filter of ask.filters ?? []) rows = rows.filter((row) => fitsFilter(row, filter));
  const sort = ask.sort ?? (list?.sort === undefined ? undefined : { name: list.sort });
  if (sort) {
    const way = "down" in sort && sort.down ? -1 : 1;
    rows = rows.toSorted((a, b) => way * compared(a.cells[sort.name], b.cells[sort.name]));
  }
  const total = list?.total;
  const totals = (some: ReadonlyArray<RawRow>) =>
    total !== undefined && some.every((row) => row.cells[total] !== undefined)
      ? { total: totalOf(c, ask.kind, total, some) }
      : {};
  const start = ask.cursor === undefined ? 0 : Number(ask.cursor);
  const size = ask.size ?? PAGE;
  const groups = ask.group === undefined ? undefined : Map.groupBy(rows, (row) => row.cells[ask.group!] ?? null);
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
    ...(rows.length > start + size ? { next: String(start + size) } : {}),
  };
};
const grants = (c: C, role: string, kind: string): boolean => {
  const part = c.kinds[kind]?.part;
  return part ? grants(c, role, part.to) : c.roles[role]?.[kind] !== undefined;
};

const named = (value: unknown, ids: ReadonlyMap<string, string>): unknown =>
  typeof value === "string" && value.startsWith("$") ? (ids.get(value.slice(1)) ?? value) : value;

/** Runs the commands one after another over a copy; the first refusal leaves nothing behind. */
const tryAll = (room: Room, who: Who, requestId: string, commands: ReadonlyArray<Cmd>) => {
  const { c } = room.company;
  const ids = new Map<string, string>();
  const wrote: Array<{ was: Rec | undefined; now: Rec; as?: string; op: Cmd["do"] }> = [];
  let state = room.state;
  for (const [step, asked] of commands.entries()) {
    const cmd = {
      ...asked,
      ...("id" in asked ? { id: named(asked.id, ids) as string } : {}),
      ...("with" in asked && asked.with
        ? {
            with: Object.fromEntries(
              Object.entries(asked.with).map(([name, value]) => [name, named(value, ids)]),
            ),
          }
        : {}),
      req: `${requestId}/${step}`,
    };
    const was = "id" in cmd ? find(state, cmd.id) : undefined;
    if (was && "rev" in cmd && cmd.rev !== undefined && cmd.rev !== (room.revs.get(was.id) ?? 0))
      return {
        no: { no: "Someone changed this just now. Look again, then try.", rule: "rev", step },
      };
    const answers = personsOf(who).map((person) => decide(c, state, person, cmd as never));
    const answer =
      answers.find((one) => "ok" in one) ??
      answers.find((one) => "ask" in one) ??
      answers.find((one) => "no" in one && !["role", "not found"].includes(one.rule)) ??
      answers.find((one) => "no" in one && one.rule === "role") ??
      answers[0] ?? { no: "Not found.", rule: "not found" };
    if ("ask" in answer) return { no: { ask: answer.ask, step } };
    if ("no" in answer) return { no: { no: answer.no, rule: answer.rule, step } };
    state = answer.state;
    for (const now of answer.wrote) {
      const as = "as" in asked ? asked.as : undefined;
      if (as !== undefined) ids.set(as, now.id);
      wrote.push({ was, now, op: asked.do, ...(as === undefined ? {} : { as }) });
    }
  }
  return { state, wrote };
};

const diff = (was: Rec | undefined, now: Rec) => {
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
  return { was: before, became: after };
};

/** `SpaceStore` over the engine's own `decide` and reader. Draws drafts and stands in for tables in tests. */
export const makeMemoryStore = (options: {
  readonly sources: ReadonlyArray<Source>;
  readonly today: () => string;
  readonly now?: () => number;
}): SpaceStore => {
  const rooms = new Map<string, Room>();
  const roomOf = (org: string): Room => {
    let room = rooms.get(org);
    if (room === undefined) {
      const { c } = composeCompany(options.sources);
      const paused = new Set<string>();
      room = {
        company: { c, sources: options.sources, definition: 0, paused },
        state: empty(c, options.today()),
        seq: 0,
        paused,
        roles: new Map(),
        revs: new Map(),
        log: [],
        answered: new Map(),
        moved: Effect.runSync(PubSub.unbounded<Moved>()),
      };
      rooms.set(org, room);
    }
    room.state = { ...room.state, today: options.today() };
    return room;
  };
  const opened = (room: Room, who: Who, id: string) => {
    const record = find(room.state, id);
    if (record === undefined || record.undone) return;
    const read = reader(room.company.c, room.state, who);
    return read.through(record).length === 0 ? undefined : { record, read };
  };
  const definitionMoved = (room: Room, company: Partial<Company>) => {
    room.company = { ...room.company, ...company, definition: room.company.definition + 1 };
    room.seq += 1;
    return PubSub.publish(room.moved, { seq: room.seq, kinds: [], definition: true });
  };

  return {
    company: (org) =>
      Effect.sync(() => {
        const room = roomOf(org);
        return { ...room.company, seq: room.seq };
      }),
    who: (org, person) =>
      Effect.sync(() => ({
        ...person,
        roles: [...new Set([...(roomOf(org).roles.get(person.id)?.values() ?? [])].flat())],
      })),
    setRoles: (org, input) =>
      Effect.suspend(() => {
        const room = roomOf(org);
        const held = room.roles.get(input.person) ?? new Map();
        room.roles.set(input.person, held.set(input.space, input.roles));
        return definitionMoved(room, {});
      }),
    record: (org, who, id) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const found = opened(room, who, id);
        return found && rowOf(room, found.read, who, found.record);
      }),
    list: (org, who, ask) => Effect.sync(() => listRows(roomOf(org), who, ask)),
    figure: (org, who, ask) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const { c } = room.company;
        const figure = c.figures[ask.name];
        if (figure === undefined) return;
        const reads = allReads(c, figure.node, "");
        const role = reader(c, room.state, who).seen.find((one) =>
          mayRead(c, one.person.role, reads),
        );
        if (role === undefined) return;
        const period =
          ask.from === undefined && ask.before === undefined
            ? role.mine
            : { ...role.mine, from: ask.from ?? "0000-01-01", to: ask.before ?? "9999-12-31" };
        const value = (at: typeof role.mine, node: Node) => run(at, node) as Raw;
        if (ask.by === undefined) return { value: value(period, figure.node) };
        const months = byMonth(period, figure.node) as Record<string, Raw>;
        return {
          value: value(period, figure.node),
          parts: Object.entries(months)
            .filter(([key]) => key !== "")
            .map(([key, held]) => ({ key, value: held })),
        };
      }),
    titles: (org, who, ids) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const { c } = room.company;
        const read = reader(c, room.state, who);
        const titles = new Map<string, string>();
        for (const id of new Set(ids)) {
          const record = find(room.state, id);
          if (!record || record.undone || read.through(record).length === 0) continue;
          const title = c.kinds[record.kind]!.d.title;
          const words = title === undefined ? undefined : read.cell(record, title);
          titles.set(id, typeof words === "string" ? words : "");
        }
        return titles;
      }),
    act: (org, who, ask) =>
      Effect.suspend(() => {
        const room = roomOf(org);
        const key = `${who.id}/${ask.requestId}`;
        const before = room.answered.get(key);
        if (before && "ok" in before) return Effect.succeed({ ...before, repeat: true });
        const tried = tryAll(room, who, ask.requestId, ask.commands);
        if ("no" in tried) return Effect.succeed(tried.no as Outcome);
        const revs = new Map(room.revs);
        const wrote: Array<Written> = tried.wrote.map(({ was, now, as }) => {
          const rev = was === undefined ? 0 : (revs.get(now.id) ?? 0) + 1;
          revs.set(now.id, rev);
          return { id: now.id, kind: now.kind, rev, ...(as === undefined ? {} : { as }) };
        });
        const outcome: Outcome = { ok: true, seq: room.seq + 1, wrote, repeat: false };
        if (ask.dry) return Effect.succeed(outcome);
        room.state = tried.state;
        room.seq += 1;
        for (const [id, rev] of revs) room.revs.set(id, rev);
        for (const { was, now, op } of tried.wrote)
          room.log.push({
            seq: room.seq,
            id: now.id,
            at: options.now?.() ?? 0,
            by: who.id,
            via: ask.via,
            op,
            ...diff(was, now),
          });
        room.answered.set(key, outcome);
        const kinds = [...new Set(wrote.map((one) => one.kind))];
        return Effect.as(
          PubSub.publish(room.moved, { seq: room.seq, kinds, definition: false }),
          outcome,
        );
      }),
    history: (org, who, id) =>
      Effect.sync(() => {
        const room = roomOf(org);
        const found = opened(room, who, id);
        if (found === undefined) return;
        const readable = rowOf(room, found.read, who, found.record).cells;
        const only = (values: Readonly<Record<string, Raw>>) =>
          Object.fromEntries(Object.entries(values).filter(([name]) => name in readable));
        return room.log
          .filter((change) => change.id === id)
          .map((change) => ({ ...change, was: only(change.was), became: only(change.became) }));
      }),
    publish: (org, ask) =>
      Effect.suspend(() => {
        const room = roomOf(org);
        if (ask.over !== room.company.definition)
          return Effect.succeed({
            ok: false as const,
            say: "Something else was published first. Check this again.",
          });
        const { c, problems } = composeCompany(ask.sources);
        if (problems.length > 0)
          return Effect.succeed({ ok: false as const, say: problems[0]!.message });
        room.state = {
          ...room.state,
          by: { ...empty(c, room.state.today).by, ...room.state.by },
        };
        return Effect.map(definitionMoved(room, { c, sources: ask.sources }), () => ({
          ok: true as const,
          definition: room.company.definition,
        }));
      }),
    pause: (org, space, paused) =>
      Effect.suspend(() => {
        const room = roomOf(org);
        if (paused) room.paused.add(space);
        else room.paused.delete(space);
        return Effect.asVoid(definitionMoved(room, {}));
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
};
