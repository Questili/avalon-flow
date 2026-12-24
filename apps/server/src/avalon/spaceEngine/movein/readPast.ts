import { formatAvalonMoney, avalonBankDirection, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { momentIn } from "../compare/bringOver.ts";
import type { C } from "../lang.ts";
import type { Catalog } from "../store/catalog.ts";
import type { Back, Checked } from "./readBack.ts";
import { isRef, type OldWorld, type Want } from "./readOld.ts";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const parsed = (text: string) => Option.getOrUndefined(decode(text));

type Diff = { readonly field: string; readonly from: string | null; readonly to: string | null };
type Said = Readonly<Record<string, unknown>>;

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const words = (value: unknown) => encode(value ?? null);
const digits = (text: string) => text.replace(/\D/g, "").replace(/^0+/, "");
const bare = (text: string) => text.replaceAll("person:", "");
/** Old words for a choice whose new word is another. */
const ANOTHER: Readonly<Record<string, ReadonlyArray<string>>> = {
  yes: ["true", "campaign"],
  no: ["false"],
  "payment app": ["upi", "UPI"],
  "sales tax": ["gst", "GST"],
  "tax withheld": ["tds", "TDS"],
  promise: ["obligation"],
  client: ["prospect"],
  week: ["every week", "every 7 days"],
  "2 weeks": ["every 14 days"],
  month: ["every month"],
  quarter: ["every quarter"],
  year: ["every year"],
};

/**
 * The old log has a contact's main email or phone and, once there are two, the list of all of
 * them. What someone saw was the list if there was one, so that is what each change is read as.
 * A field no change names has always been what it is today.
 */
const joinList = (log: Array<ReadonlyArray<Diff>>, name: string, held: unknown) => {
  const today = Array.isArray(held) ? held : [];
  const saw = (told: { one: string | null; all: string | null }) => told.all ?? told.one;
  const start = (field: string, unnamed: string | null) =>
    (log.flat().find((diff) => diff.field === field) ?? { from: unnamed }).from;
  const told = {
    one: start(name, today[0] ?? null),
    all: start(`${name}s`, today.length > 1 ? today.join(", ") : null),
  };
  for (const [n, diffs] of log.entries()) {
    const one = diffs.find((diff) => diff.field === name);
    const all = diffs.find((diff) => diff.field === `${name}s`);
    if (one === undefined && all === undefined) continue;
    const from = saw(told);
    if (one !== undefined) told.one = one.to;
    if (all !== undefined) told.all = all.to;
    log[n] = diffs.filter((diff) => diff !== one && diff !== all);
    if (from !== saw(told)) log[n] = [...log[n]!, { field: name, from, to: saw(told) }];
  }
};

/**
 * The history in the new tables against the old log, change by change: who, when, through what, in
 * what order, and each value put back into words against the words the old log has. What the new
 * line has no value for is in `lost`, and has to be told to the owner.
 */
export const readPast = Effect.fn("SpaceMovein.readPast")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly c: C;
  readonly catalog: Catalog;
  readonly old: OldWorld;
  readonly back: Back;
  /** Records holding words from outside: their first line says all of it. */
  readonly marked: ReadonlySet<string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, c, catalog, old, back } = input;
  const moment = momentIn(old.zone);
  const wrong: Array<string> = [];
  const lost = new Set<string>();
  let checked = 0;

  const logs = Map.groupBy(
    yield* sql<{
      record: string;
      at: number;
      kind: string;
      who: string | null;
      via: string;
      fields: string;
    }>`SELECT record_id AS record, at, actor_kind AS kind, actor_id AS who, via,
        fields_json AS fields
      FROM avalon_record_changes WHERE org_id = ${orgId} ORDER BY seq`,
    (one) => one.record,
  );
  const lines = yield* sql<{
    id: string;
    rev: number;
    at: number;
    by: string;
    via: string;
    op: string;
    was: string | null;
    became: string | null;
  }>`SELECT i.id, c.rev, c.at, c.by_id AS "by", c.via, c.op, c.was, c.became
    FROM avalon_engine_changes c JOIN avalon_engine_ids i ON i.rid = c.rid
    WHERE c.org_id = ${orgId} ORDER BY c.seq`;
  const linesOf = Map.groupBy(lines, (one) => one.id);
  const keyOf = new Map(
    old.wants.flatMap((want) =>
      want.key === null ? [] : [[back.idOf(want) ?? "", want.key] as const],
    ),
  );
  const someone = (kind: string, id: string | null) =>
    id === null || kind === "system" ? "" : kind === "agent" ? `agent:${id}` : id;

  const cardLine = (line: Want) => {
    const account = line.parent?.cells.get("account")?.value;
    return isRef(account) && (account.ref as Want).cells.get("type")?.value === "card";
  };
  for (const want of old.wants) {
    const id = back.idOf(want);
    const row = id === undefined ? undefined : back.there.get(id);
    if (id === undefined || row === undefined) continue;
    const there = linesOf.get(id) ?? [];
    const names = new Map(
      [...catalog.get(want.kind)!.live].map(([name, column]) => [String(column.field), name]),
    );
    const fields = c.kinds[want.kind]!.fields;
    const log = want.key === null || want.old === null ? [] : (logs.get(want.old) ?? []);
    const many = Math.max(log.length, 1) + (want.gone === null ? 0 : 1);
    const bad = (rev: number, what: string) => wrong.push(`${want.name}, change ${rev}: ${what}`);
    if (there.length !== many || row.rev !== many)
      wrong.push(
        `${want.name}: ${many} changes, ${there.length} are there, and its version is ${row.rev}`,
      );
    const line = (n: number, said: { at: number; by: string; via: string; op: string }) => {
      const one = there[n];
      checked += 1;
      if (one === undefined) return undefined;
      for (const [what, has, wanted] of [
        ["its number", one.rev, n + 1],
        ["when", one.at, said.at],
        ["who", one.by, said.by],
        ["through what", one.via, said.via],
        ["what was done", one.op, said.op],
      ] as const)
        if (has !== wanted) bad(n + 1, `${what} is ${has}, not ${wanted}`);
      return {
        was: (parsed(one.was ?? "{}") ?? {}) as Said,
        became: (parsed(one.became ?? "{}") ?? {}) as Said,
      };
    };
    /** A line that says a whole record says exactly what the record holds. */
    const whole = (n: number, said: Said, skip: ReadonlySet<string>) => {
      for (const [field, name] of names) {
        checked += 1;
        if (skip.has(field)) continue;
        const [has, wanted] = [said[field] ?? null, row.held[name] ?? null];
        const none = Array.isArray(wanted) && wanted.length === 0 && has === null;
        if (!none && words(has) !== words(wanted))
          bad(n + 1, `"${name}" is ${words(has)}, not ${words(wanted)}`);
      }
      for (const field of Object.keys(said))
        if (field !== "stage" && !names.has(field)) bad(n + 1, `it names a field nobody has`);
    };

    if (log.length === 0) {
      const said = line(0, { at: want.at, by: want.by, via: "movein", op: "add" });
      if (said !== undefined) {
        whole(0, said.became, new Set());
        if ((said.became.stage ?? null) !== want.stage) bad(1, "another step");
        if (Object.keys(said.was).length > 0) bad(1, "it says what there was before");
      }
    }
    /** The field an old name in the log is now, by what the record's own values were made from. */
    const placed = (name: string) =>
      [...want.cells].flatMap(([field, { from }]) =>
        from.some(
          (fact) => fact.row === want.row && (fact.at === name || fact.at === `fields.${name}`),
        )
          ? [field]
          : [],
      );
    // A card's file says what is owed on it, and a Space what is left: the same number, turned.
    const turned = want.kind === "bank_lines" && cardLine(want);
    const same = (name: string, held: unknown, text: string): boolean => {
      const field = fields[name]!;
      const value = turned && name === "balance" ? 0 - Number(held) : held;
      if (want.kind === "bank_lines" && name === "direction")
        return avalonBankDirection(text) === (value === "in" ? "credit" : "debit");
      switch (field.ty.t) {
        case "num":
          return Number(text) === value;
        case "money": {
          // The old log wrote ₹47,200 and ₹47,200.00 for the same amount.
          const [full, said] = [
            digits(formatAvalonMoney(BigInt(Number(value)), want.cur, { cents: "always" })),
            digits(text),
          ];
          return full === said || full === `${said}00`;
        }
        case "date": {
          const ms = Date.parse(text);
          return (
            value === text ||
            (!Number.isNaN(ms) && moment(ms).startsWith(String(value)) && String(value).length > 9)
          );
        }
        case "link":
          return keyOf.get(String(value)) === text;
        case "person":
          return value === bare(text);
        case "people":
          return (value as ReadonlyArray<string>).join(", ") === bare(text);
        case "texts":
          return (value as ReadonlyArray<string>).join(", ") === text;
        case "choice":
          return value === text || ANOTHER[String(value)]?.includes(text) === true;
        default:
          return value === text;
      }
    };
    const diffsOf = log.map((change) => (parsed(change.fields) ?? []) as ReadonlyArray<Diff>);
    if (want.kind === "contacts")
      for (const name of ["email", "phone"])
        joinList(diffsOf, name, want.cells.get(`${name}s`)?.value);
    let state = "open";
    let deal = old.dealAt(
      diffsOf.flat().find((diff) => diff.field === "stage" && diff.from !== null)?.from ?? null,
    );
    for (const [n, change] of log.entries()) {
      const steps: { was?: string; became?: string } = {};
      const rest: Array<Diff> = [];
      for (const diff of diffsOf[n]!) {
        if (diff.field !== "state" && !(diff.field === "stage" && want.kind === "deals")) {
          rest.push(diff);
          continue;
        }
        const step = (text: string | null) => {
          if (text === null) return undefined;
          if (diff.field === "state") state = text;
          else deal = old.dealAt(text);
          return old.stageFor(want.kind, state, deal) ?? undefined;
        };
        const [from, to] = [step(diff.from), step(diff.to)];
        if (from === to) continue;
        if (from !== undefined) steps.was = from;
        if (to !== undefined) steps.became = to;
      }
      const said = line(n, {
        at: change.at,
        by: someone(change.kind, change.who),
        via: change.via,
        op: n === 0 ? "add" : steps.became === undefined ? "edit" : "move",
      });
      if (said === undefined) continue;
      if (said.was.stage !== steps.was || said.became.stage !== steps.became)
        bad(n + 1, "it went from or to another step");
      const answered = { was: new Set(["stage"]), became: new Set(["stage"]) };
      for (const diff of rest) {
        // A payment is a record of its own now, with a history of its own.
        if (diff.field === "payment" || diff.field === "payments") continue;
        const flip = (text: string | null) =>
          diff.field === "confirmed" && text !== null ? (text === "true" ? "false" : "true") : text;
        for (const [side, text] of [
          ["was", flip(diff.from)],
          ["became", flip(diff.to)],
        ] as const) {
          checked += 1;
          // One old field may have made several: the one that says these words answers for it.
          const could = placed(diff.field)
            .map((name) => [name, String(catalog.get(want.kind)!.live.get(name)?.field)] as const)
            .filter(([, field]) => field in said[side] && !answered[side].has(field));
          const at =
            could.find(([name, field]) => {
              const value = said[side][field] ?? null;
              return text === null ? value === null : value !== null && same(name, value, text);
            }) ?? could[0];
          if (at === undefined) {
            lost.add(`${want.kind}|${diff.field}`);
            continue;
          }
          answered[side].add(at[1]);
          const value = said[side][at[1]] ?? null;
          if (text === null ? value !== null : value === null || !same(at[0], value, text))
            bad(n + 1, `"${at[0]}" ${side} ${words(value)}, and the old log says "${text}"`);
        }
      }
      for (const side of ["was", "became"] as const)
        for (const field of Object.keys(said[side])) {
          if (answered[side].has(field)) continue;
          const name = names.get(field) ?? "";
          const all = n === 0 && side === "became" && input.marked.has(id);
          if (!all || words(said[side][field]) !== words(row.held[name]))
            bad(n + 1, `it says "${name}" changed, and the old log doesn't`);
        }
    }
    if (want.gone !== null) {
      const by = (logs.get(want.row) ?? []).findLast((one) => one.at === want.gone);
      line(many - 1, {
        at: want.gone,
        by: want.old === null || by === undefined ? "" : someone(by.kind, by.who),
        via: "movein",
        op: "reverse",
      });
    }
  }
  const latest = new Map<string, number>();
  let last = 0;
  for (const one of lines) {
    const at = Math.max(one.at, latest.get(one.id) ?? 0);
    latest.set(one.id, at);
    if (at < last) wrong.push(`${one.id}, change ${one.rev}: it comes after later ones`);
    last = Math.max(last, at);
  }
  const known = new Set(old.wants.map((want) => back.idOf(want)));
  for (const id of linesOf.keys())
    if (!known.has(id)) wrong.push(`${id} has a history, and no old row says so`);
  return { checked, wrong, lost } satisfies Checked & { readonly lost: ReadonlySet<string> };
});
