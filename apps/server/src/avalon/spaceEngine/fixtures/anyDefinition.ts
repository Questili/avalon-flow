// anyDefinition.ts: definitions nobody would write, to hold the reader and the database to one answer.
// Each formula is put together at random from every word there is and kept when it compiles.
import { compile, type C, type Def } from "../lang.ts";
import { randomly, type Random } from "../parity.ts";

type Sort = "num" | "money" | "bag" | "home" | "day" | "test" | "text";
type Names = Readonly<Record<Sort, ReadonlyArray<string>>>;

const base = (own: string): Def => ({
  space: "any",
  name: "Any",
  kinds: {
    clients: {
      title: "name",
      fields: {
        name: { type: "text" },
        region: { type: "choice", of: ["n", "s"] },
        tags: { type: "text", many: true },
        boss: { type: "person" },
        score: { type: "number", places: 0, signed: true },
        share: { type: "number", places: 6, signed: true },
        since: { type: "date" },
        limit: { type: "money", currency: "home", signed: true },
      },
      values: {},
    },
    bills: {
      title: "what",
      currency: own,
      fields: {
        what: { type: "text" },
        client: { type: "link", to: "clients" },
        also: { type: "link", to: "clients", many: true },
        after: { type: "link", to: "bills" },
        amount: { type: "money", signed: true },
        cost: { type: "money", currency: "home", signed: true },
        rate: { type: "number", places: 4, signed: true },
        due: { type: "date" },
        at: { type: "date", time: true },
        mins: { type: "number", unit: "min", signed: true },
        holder: { type: "person" },
        team: { type: "person", many: true },
      },
      stages: { open: {}, sent: {}, closed: {} },
      moves: {
        send: { from: ["open"], to: "sent" },
        close: { from: ["sent"], to: "closed" },
      },
      done: "stage = 'closed'",
      values: {},
    },
    lines: {
      title: "item",
      currency: "bill",
      fields: {
        item: { type: "text" },
        bill: { type: "link", to: "bills", need: true, part: true },
        qty: { type: "number", places: 3, signed: true },
        price: { type: "money", signed: true },
        tax: { type: "choice", of: ["a", "b", "c"] },
      },
      values: {},
    },
    pays: {
      title: "ref",
      posted: true,
      currency: "bill",
      fields: {
        ref: { type: "text" },
        bill: { type: "link", to: "bills" },
        paid: { type: "money", signed: true },
        banked: { type: "money", currency: "home", signed: true },
        day: { type: "date" },
        how: { type: "choice", of: ["cash", "card"] },
      },
      values: {},
    },
  },
  figures: {},
  roles: {},
  screens: {},
});
const START: Readonly<Record<string, Names>> = {
  clients: {
    num: ["score", "share"],
    money: [],
    bag: [],
    home: ["limit"],
    day: ["since", "added_at"],
    test: ["tags has 'red'", "boss = me", "region = 'n'"],
    text: ["name", "region"],
  },
  bills: {
    num: ["rate", "client.score", "after.rate", "client.share"],
    money: ["amount", "after.amount"],
    bag: [],
    home: ["cost", "client.limit"],
    day: ["due", "at", "client.since", "changed_at"],
    test: ["holder = me", "team has me", "stage = 'sent'", "client.region = 's'"],
    text: ["what", "currency", "client.name", "stage"],
  },
  lines: {
    num: ["qty", "bill.rate"],
    money: ["price", "bill.amount"],
    bag: [],
    home: ["bill.cost"],
    day: ["bill.due", "added_at"],
    test: ["tax = 'a'", "bill.stage != 'closed'"],
    text: ["item", "tax", "bill.what"],
  },
  pays: {
    num: ["bill.rate"],
    money: ["paid", "bill.amount"],
    bag: [],
    home: ["banked"],
    day: ["day", "bill.at"],
    test: ["how = 'card'", "added_by = me", "bill.stage = 'sent'"],
    text: ["ref", "how", "currency", "bill.what"],
  },
};
/** What a kind's records are added up through, from the record they link to. */
const CHILDREN: Readonly<Record<string, ReadonlyArray<string>>> = {
  clients: ["bills"],
  bills: ["lines", "pays"],
  lines: [],
  pays: [],
};
/** What a formula ends in where its kind has nothing of that sort. */
const LAST: Readonly<Record<Sort, string>> = {
  num: "2",
  money: "0",
  home: "sum(pays.banked on day)",
  bag: "sum(pays.paid on day)",
  day: "today",
  test: "count(lines) > 2",
  text: "'n'",
};
const SORTS: ReadonlyArray<Sort> = ["num", "money", "bag", "home", "day", "test", "text"];

export function anyDefinition(seed: number): C {
  const { one, chance, below } = randomly(seed);
  const def = base(one(["own", "own", "client"]));
  if (def.kinds.bills!.currency === "client") def.kinds.clients!.currency = "own";
  const known = structuredClone(START) as Record<string, Record<Sort, string[]>>;
  const write = formulas({ one, chance, below }, known);
  const attempt = (change: () => () => void) => {
    const undo = change();
    if (compile(def).problems.length > 0) undo();
  };
  const kinds = Object.keys(START);
  for (let i = 0; i < 26; i++) {
    const kind = one(kinds);
    const sort = one(SORTS);
    const name = `v${i}`;
    attempt(() => {
      const values = def.kinds[kind]!.values!;
      values[name] =
        sort === "test" ? `if(${write(kind, sort, 3)}, 'yes', 'no')` : write(kind, sort, 3);
      const as = sort === "test" ? `${name} = 'yes'` : name;
      known[kind]![sort].push(as);
      return () => {
        delete values[name];
        known[kind]![sort].pop();
      };
    });
  }
  const shown: string[] = [];
  for (let i = 0; i < 14; i++) {
    const name = `f${i}`;
    attempt(() => {
      def.figures![name] = write("", one(["num", "bag", "home", "day"]), 2);
      return () => delete def.figures![name];
    });
    for (const by of ["month", "how", "stage", "client", "region", "currency", "holder"])
      if (def.figures![name] && chance(0.5))
        attempt(() => {
          shown.push(name, `${name} by ${by}`);
          def.screens = { home: { now: { figures: [...new Set(shown)] } } };
          return () => {
            shown.length -= 2;
            def.screens = shown.length ? { home: { now: { figures: [...new Set(shown)] } } } : {};
          };
        });
  }
  for (const [i, kind] of [...kinds, ...kinds].entries()) {
    const fields = Object.keys(def.kinds[kind]!.fields);
    const names = [...fields, ...Object.keys(def.kinds[kind]!.values!)];
    const totals = [...known[kind]!.num, ...known[kind]!.money, ...known[kind]!.bag].filter(
      (n) => !n.includes(".") && names.includes(n),
    );
    attempt(() => {
      const before = def.screens!;
      def.screens = {
        ...before,
        [`s${i}`]: {
          rows: {
            list: kind,
            show: [one(names)],
            ...(chance(0.6) ? { where: write(kind, "test", 2) } : {}),
            ...(chance(0.7) ? { sort: one(names) } : {}),
            ...(totals.length && chance(0.8) ? { total: one(totals) } : {}),
          },
        },
      };
      return () => (def.screens = before);
    });
  }
  for (const role of ["staff", "guest"])
    for (const kind of kinds.filter((k) => k !== "lines"))
      attempt(() => {
        const names = Object.keys({ ...def.kinds[kind]!.fields, ...def.kinds[kind]!.values });
        const values = Object.keys(def.kinds[kind]!.values!);
        const before = def.roles![role];
        const grant = () => ({
          see: chance(0.4) ? "all" : write(kind, "test", 1),
          ...(chance(0.6) ? { show: names.filter(() => chance(0.7)) } : {}),
          ...(values.length && chance(0.4) ? { in_full: [one(values)] } : {}),
        });
        def.roles![role] = { ...before, [kind]: chance(0.3) ? [grant(), grant()] : grant() };
        return () => {
          if (before) def.roles![role] = before;
          else delete def.roles![role];
        };
      });
  if (chance(0.4))
    attempt(() => {
      def.kinds.pays!.follows = "bill";
      return () => delete def.kinds.pays!.follows;
    });
  const { c, problems } = compile(def);
  if (problems.length > 0) throw new Error(problems[0]!.message);
  return c;
}

function formulas(
  { one, chance }: Random,
  known: Readonly<Record<string, Readonly<Record<Sort, ReadonlyArray<string>>>>>,
) {
  const maybe = (text: () => string, odds = 0.5) => (chance(odds) ? text() : "");
  const write = (kind: string, sort: Sort, deep: number): string => {
    const names = known[kind]?.[sort] ?? [];
    if (names.length > 0 && (deep <= 0 || chance(0.3))) return one(names);
    if (deep <= 0) return LAST[sort];
    const next = (s: Sort) => write(kind, s, deep - 1);
    /** A moment, never a plain day. */
    const moment = () => (known[kind]?.day.includes("at") && chance(0.7) ? "at" : "now");
    /** Records read by a sum: those linked here, or every record with `this.` and a span to choose. */
    const over = (tail: (child: string) => { item: string; on?: boolean; by?: string }) => {
      const child =
        kind && CHILDREN[kind]!.length && chance(0.7)
          ? one(CHILDREN[kind]!)
          : one(Object.keys(START));
      const { item, on, by } = tail(child);
      const dated = on || chance(0.3);
      const span = kind && dated && chance(0.4) ? ` from ${next("day")} to ${next("day")}` : "";
      const theirs = () => {
        const test = write(child, "test", Math.min(1, deep - 1));
        if (!kind || chance(0.6)) return test;
        return `${test} and ${one(known[child]!.num.concat(known[child]!.home, known[child]!.day))} ${one(["=", "<", ">="])} this.${one(known[kind]!.num.concat(known[kind]!.home, known[kind]!.day))}`;
      };
      return `${item}${by ?? ""}${dated ? ` on ${write(child, "day", 0)}` : ""}${span}${maybe(() => ` where ${theirs()}`)}`;
    };
    const of = (child: string, s: Sort) => {
      const names = known[child]![s].filter((n) => /^\w+$/.test(n));
      return `${child}.${names.length ? one(names) : "none"}`;
    };
    const both = (s: Sort) => `(${next(s)} ${one(["+", "-"])} ${next(s)})`;
    const either = (s: Sort) =>
      `if(${next("test")}, ${next(s)}, ${chance(0.2) && s !== "day" && s !== "text" ? "0" : next(s)})`;
    const summed = (s: Sort) => `sum(${over((child) => ({ item: of(child, s) }))})`;
    const picked = (s: Sort) =>
      `${one(["first", "last"])}(${over((child) => ({ item: of(child, s), on: true }))})`;
    switch (sort) {
      case "num":
        return one<() => string>([
          () => one(["0", "1", "0.5", "3", "100", "0.0001", "1000000"]),
          () => both("num"),
          () => `(${next("num")} * ${next("num")})`,
          () => `(${next("num")} / ${next("num")})`,
          () => `(${next(one(["money", "home"]))} / ${next(one(["money", "home"]))})`,
          () => either("num"),
          () => `round(${next("num")})`,
          () => `days(${next("day")}, ${next("day")})`,
          () => `workdays(${next("day")}, ${next("day")})`,
          () => `workhours(${moment()}, ${moment()})`,
          () => `days_in(${next("text")})`,
          () => `count(${over((child) => ({ item: child }))})`,
          () => `${one(["min", "max"])}(${over((child) => ({ item: of(child, "num") }))})`,
          () => summed("num"),
          () => picked("num"),
        ])();
      case "money":
      case "home":
        return one<() => string>([
          () => both(sort),
          () => `(${next(sort)} * ${next("num")})`,
          () => `(${next(sort)} / ${next("num")})`,
          () => either(sort),
          () => `round(${next(sort)} * ${next("num")} / 100)`,
          () => `round(${next(sort)})`,
          () => summed(sort),
          () => picked(sort),
          () =>
            `sum(${over((child) => ({ item: of(child, sort), by: ` by ${one(known[child]!.text.concat(known[child]!.num))} as round(${known[child]![sort].find((n) => /^\w+$/.test(n)) ?? "none"} * ${one(["2", "0.18", "1.5"])})` }))})`,
        ])();
      case "bag":
        return one<() => string>([
          () => both("bag"),
          () => either("bag"),
          () => summed("money"),
          () => summed("money"),
          () => summed("bag"),
          () => picked("money"),
        ])();
      case "day":
        return one<() => string>([
          () => one(["today", "now"]),
          () => `(${next("day")} ${one(["+", "-"])} ${next("num")})`,
          () =>
            `(${known[kind]?.day.includes("at") ? "at" : next("day")} + ${known[kind]?.num.includes("rate") ? "mins" : next("num")})`,
          () => `add_workdays(${next("day")}, round(${next("num")}))`,
          () => `add_workhours(${moment()}, ${next("num")})`,
          () => either("day"),
          () => `${one(["earliest", "latest"])}(${over((child) => ({ item: of(child, "day") }))})`,
          () => picked("day"),
          () => one(["company.year_start", "company.last_month_end"]),
        ])();
      case "test":
        return one<() => string>([
          () => {
            const s = one<Sort>(["num", "money", "home", "day"]);
            return `${next(s)} ${one(["=", "!=", "<", "<=", ">", ">="])} ${next(s)}`;
          },
          () => `(${next("test")} ${one(["and", "or"])} ${next("test")})`,
          () => `not (${next("test")})`,
          () => `blank(${next(one(["num", "money", "bag", "day", "text", "home"]))})`,
          () => `${next("text")} ${one(["=", "!="])} ${next("text")}`,
        ])();
      case "text":
        return one<() => string>([
          () => one(["'n'", "'a'", "'USD'"]),
          () => either("text"),
          () => picked("text"),
          () => one(["company.state", "company.home_currency"]),
          () => `state_of(${next("text")})`,
        ])();
    }
  };
  return write;
}
